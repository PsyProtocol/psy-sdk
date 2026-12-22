import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { JsonRpcProvider, contractCall } from "@psy-protocol/psy-sdk/rpc";

const write = process.env.PSY_LOCAL_TX_TEST === "1";
const read = process.env.PSY_LOCAL_READ_TEST === "1";
const config = process.env.PSY_LOCAL_CONFIG ?? new URL("../../../../psy-genesis/config.json", import.meta.url);

function localhost() {
    const network = JSON.parse(readFileSync(config)).networks.localhost;
    assert.ok(network.prove_proxy_url?.length, "Keep prove proxy enabled");
    for (const urls of [
        network.prove_proxy_url, network.system_prove_proxy_url, network.api_services_url,
        ...[...network.coordinator_configs, ...network.realm_configs].map(c => c.rpc_url),
    ]) {
        for (const endpoint of urls ?? []) {
            const url = new URL(endpoint);
            assert.ok(url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname), "Expected loopback HTTP");
        }
    }
    return network;
}

// Wait for a common snapshot before inspecting cross-Realm state.
async function snapshot(provider, ids, minimum = 0n) {
    const realms = [...new Set(ids.map(id => provider.getRealmForUser(id)))];
    const deadline = Date.now() + 120_000;
    do {
        const tips = await Promise.all([provider.getLatestCheckpointId(),
            ...realms.map(async realm => (await realm.getLatestBlockState()).checkpoint_id)]);
        const cp = tips.map(BigInt).reduce((a, b) => a < b ? a : b);
        if (cp >= minimum) return cp;
        await sleep(1000);
    } while (Date.now() < deadline);
    throw new Error("Coordinator and Realms did not reach the receipt checkpoint");
}

test("localhost reads agree with the Coordinator user tree", { skip: !read }, async t => {
    const network = localhost();
    const provider = new JsonRpcProvider(network);
    t.after(() => provider.destroy());
    const ids = network.realm_configs.map(r => Number(r.id) * Number(network.users_per_realm));
    const cp = await snapshot(provider, ids);
    const root = await provider.coordinatorEdgeRpcProvider.getUserTreeRoot(cp);
    for (const id of ids) {
        const realm = provider.getRealmForUser(id);
        const proof = await realm.getUserTreeMerkleProof(cp, id);
        assert.equal(BigInt(proof.index), BigInt(id));
        assert.equal(proof.root, root);
        assert.equal(proof.value, await realm.getUserTreeLeafHash(cp, id));
    }
    t.diagnostic(`Checked ${ids.length} Realms at checkpoint ${cp}`);
});

test("localhost transfers one unit and claims it with registered test wallets", { skip: !write }, async t => {
    const { PsyProvider, Wallet } = await import("@psy-protocol/psy-sdk");
    const provider = new PsyProvider(localhost());
    t.after(() => provider.destroy());
    const ids = [];
    const wallets = [];
    for (const role of ["SENDER", "RECIPIENT"]) {
        const key = process.env[`PSY_LOCAL_${role}_KEY`];
        const id = process.env[`PSY_LOCAL_${role}_ID`];
        assert.ok(key && /^\d+$/.test(id), `Missing local ${role} key or expected user ID`);
        const wallet = await Wallet.fromPrivateKey(key, provider);
        assert.equal(BigInt(await wallet.getUserId()), BigInt(id));
        ids.push(BigInt(id));
        wallets.push(wallet);
    }
    const [sender, recipient] = ids;
    assert.notEqual(sender, recipient);
    const pending = async cp => BigInt(await provider.getClaimAmount(cp, recipient, sender));
    let cp = await snapshot(provider, ids);
    assert.equal(await pending(cp), 0n, "Existing pending transfer");
    assert.ok(await wallets[0].getBalance(cp) >= 1n, "Insufficient transfer balance");

    async function submit(wallet, id, method, args) {
        const nonce = BigInt((await wallet.getUserInfo(cp)).nonce);
        const prepared = await wallet.prepareTransaction(contractCall(0, method, args));
        assert.equal(prepared.userId, id);
        const signed = await wallet.signTransaction(prepared);
        assert.equal(await pending(await snapshot(provider, ids, cp)), method === "transfer" ? 0n : 1n);
        console.info(`${method} user=${id} leaf=${signed.hash} trace=${signed.traceHash} checkpoint=${cp}`);
        const tx = await provider.broadcastTransaction(await wallet.proveTransaction(signed));
        const receipt = await tx.wait({ timeoutMs: 180_000 });
        assert.equal(receipt.hash, signed.hash);
        cp = await snapshot(provider, ids, receipt.checkpointId);
        const inclusion = await provider.getRealmForUser(id).getUserTreeMerkleProof(receipt.checkpointId, id);
        assert.equal(inclusion.value, receipt.observedLeafHash ?? receipt.hash);
        assert.equal(inclusion.root, await provider.coordinatorEdgeRpcProvider.getUserTreeRoot(receipt.checkpointId));
        assert.equal(BigInt((await wallet.getUserInfo(cp)).nonce), nonce + 1n);
        console.info(`${method} included at ${receipt.checkpointId}`);
    }

    await submit(wallets[0], sender, "transfer", [recipient, 1n]);
    assert.equal(await pending(cp), 1n);
    await submit(wallets[1], recipient, "claim", [sender]);
    assert.equal(await pending(cp), 0n);
});
