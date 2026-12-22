import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JsonRpcProvider } from "@psy-protocol/psy-sdk/rpc";

// Public testnet history, no key, registration or submission.
test("compare an indexed UserEndcap with both RPC trees and its events", { timeout: 60000 }, async t => {
    const { networks } = JSON.parse(readFileSync(new URL("../../../../psy-genesis/config.json", import.meta.url)));
    const provider = new JsonRpcProvider(networks.testnet);
    t.after(() => provider.destroy());
    const hash = "42114b91636ac0d35b93563b773e69122a89282365613dd48884c5dfc1319225";
    const deployment = "1662d41c5ab1201426a680f8d73c18cabb56bd1141d8dfad90d4978288aab770";
    const target = await provider.waitForDeployment(deployment, { timeoutMs: 15000 });
    assert.equal(target, 1578n);
    const coordinator = provider.coordinatorEdgeRpcProvider;
    const [previous, contract, contractRoot] = await Promise.all([
        coordinator.getContractTreeLeafHash(411001, target),
        coordinator.getContractTreeMerkleProof(411002, target),
        coordinator.getContractTreeRoot(411002),
    ]);
    assert.equal(previous, "00".repeat(32));
    assert.equal(BigInt(contract.index), target);
    assert.notEqual(contract.value, previous);
    assert.equal(contract.root, contractRoot);
    const tx = await provider.indexerProvider.getTransaction(hash);
    assert.equal(tx.tx_type, "UserEndcap");
    assert.equal(tx.status, "included");
    const { included_checkpoint_id: cp, owner_user_id: user } = tx;
    assert.equal(cp, 411168);
    assert.equal(user, 221472);
    const realm = provider.getRealmForUser(user);
    const filter = { contractId: 0, userId: user };
    const [proof, root, before, after, events] = await Promise.all([
        realm.getUserTreeMerkleProof(cp, user),
        provider.coordinatorEdgeRpcProvider.getUserTreeRoot(cp),
        realm.getUserTreeLeafHash(cp - 1, user),
        realm.getUserTreeLeafHash(cp, user),
        provider.queryFilter(filter, cp, cp),
    ]);
    assert.notEqual(before, after);
    assert.equal(proof.index, user);
    assert.equal(proof.value, after);
    assert.equal(proof.root, root);
    assert.equal(proof.siblings.length, networks.testnet.global_user_tree_height);
    const receipt = await provider.waitForTransaction(user, after, cp - 1, { timeoutMs: 15000 });
    assert.equal(receipt.checkpointId, BigInt(cp));
    assert.equal(events.length, 3);
    const observed = [];
    for await (const event of provider.watchEvents(filter, cp, AbortSignal.timeout(15000))) {
        observed.push(event);
        if (observed.length === events.length) break;
    }
    assert.deepEqual(observed, events);
});
