// Run after compiling the SDK. Keep the real proxy configuration and use the packaged WASM.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PsyProvider, SignType, Wallet } from "../dist/index.mjs";

test("built-in keys derive and import without contacting the configured proxy", async t => {
    const config = JSON.parse(readFileSync(new URL("../../../../psy-genesis/config.json", import.meta.url))).networks.localhost;
    const original = structuredClone(config);
    const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network request"));
    const provider = new PsyProvider(config);
    t.after(() => provider.destroy());
    const key = "01".repeat(32);
    const identities = new Set();
    for (const type of [SignType.ZKSign, SignType.SECP256K1Sign, SignType.EthPersonalSECP256K1Sign]) {
        const detached = await Wallet.fromPrivateKey(key, undefined, type);
        const publicKey = await detached.getPublicKey();
        assert.match(publicKey, /^[a-f0-9]{64}$/i);
        assert.equal((await detached.connect(provider)).publicKey, publicKey);
        assert.equal((await Wallet.fromPrivateKey(key, provider, type)).publicKey, publicKey);
        identities.add(publicKey);
    }
    assert.equal(identities.size, 3);
    assert.equal((await provider.listAccounts()).length, 3);
    assert.equal(fetch.mock.callCount(), 0);
    assert.deepEqual(config, original);
});
