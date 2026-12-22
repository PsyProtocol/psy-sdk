import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";

test("ESM and CommonJS RPC entry points load no wallet or WASM implementation", async () => {
    const loaded = new Set();
    const hooks = registerHooks({
        load(url, context, next) {
            loaded.add(url);
            return next(url, context);
        },
    });
    try {
        const entry = "@psy-protocol/psy-sdk/rpc";
        for (const sdk of [await import(entry), createRequire(import.meta.url)(entry)]) {
            assert.equal(typeof sdk.JsonRpcProvider, "function");
            assert.equal(sdk.Wallet, undefined);
        }
        for (const ext of ["mjs", "cjs"]) {
            assert.ok([...loaded].some(url => url.endsWith("/dist/rpc/index." + ext)));
        }
        for (const url of loaded) {
            assert.doesNotMatch(url, /\/dist\/(wallet|local-web-prover|local-web-compiler|wasm|zksigner|rpc-provider)\//);
        }
    } finally {
        hooks.deregister();
    }
});
