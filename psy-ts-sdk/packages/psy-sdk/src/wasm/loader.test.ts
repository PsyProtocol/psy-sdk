import { gzipSync } from "node:zlib";
import { wasmInitializer, fileWasm, readBinary } from "./loader";
import { embeddedWasm } from "./embedded";

const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);

test("preload passes a streaming response to async bindgen once, never initSync", async () => {
    const response = new Response(bytes, { headers: { "Content-Type": "application/wasm" } });
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(response);
    try {
        const asyncInit = jest.fn(async ({ module_or_path }: { module_or_path: Response | Uint8Array }) =>
            WebAssembly.instantiateStreaming(module_or_path as Response));
        const sync = jest.fn(() => { throw new RangeError("sync instantiation forbidden"); });
        const source = fileWasm(() => new URL("https://example.invalid/default.wasm"));
        const loader = wasmInitializer(source, asyncInit, sync);
        const url = new URL("https://example.invalid/prover.wasm");
        const pending = loader.preload(url);
        expect(loader.preload()).toBe(pending);
        expect(loader.initialize).toThrow("in progress");
        await pending;
        loader.initialize();
        expect(fetch).toHaveBeenCalledWith(url);
        expect(asyncInit).toHaveBeenCalledTimes(1);
        expect(sync).not.toHaveBeenCalled();
        expect(source.getWasmBinary()).toBeUndefined();
        expect(fetch).toHaveBeenCalledTimes(1);
        fetch.mockResolvedValueOnce(new Response(bytes));
        await expect(readBinary(source, url)).resolves.toEqual(bytes);
        expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
        fetch.mockRestore();
    }
});

test("failed initialization can retry and embedded data round trips", async () => {
    const source = embeddedWasm([gzipSync(bytes).toString("base64")]);
    const init = jest.fn(async () => {}).mockRejectedValueOnce(new Error("bad module"));
    const loader = wasmInitializer(source, init, jest.fn());
    await expect(loader.preload()).rejects.toThrow("bad module");
    await loader.preload();
    expect(init).toHaveBeenCalledTimes(2);
    expect(Array.from(source.getWasmBinary())).toEqual(Array.from(bytes));
});

test("preload transparently decompresses .wasm.gz responses for streaming instantiation", async () => {
    const compressed = gzipSync(bytes);
    const response = new Response(compressed, { headers: { "Content-Type": "application/gzip" } });
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(response);
    try {
        let received: Uint8Array | undefined;
        const asyncInit = jest.fn(async ({ module_or_path }: { module_or_path: Response | Uint8Array }) => {
            received = module_or_path instanceof Uint8Array
                ? module_or_path
                : new Uint8Array(await module_or_path.arrayBuffer());
        });
        const source = fileWasm(() => new URL("https://example.invalid/psy_prover.testnet.wasm.gz"));
        const loader = wasmInitializer(source, asyncInit, jest.fn());
        await loader.preload();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(asyncInit).toHaveBeenCalledTimes(1);
        expect(Array.from(received!)).toEqual(Array.from(bytes));
    } finally {
        fetch.mockRestore();
    }
});
