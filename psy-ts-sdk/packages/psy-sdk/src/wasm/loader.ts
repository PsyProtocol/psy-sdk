import { PsyError } from "../core/errors";
export function fileWasm(asset: () => URL) {
    let bytes: Uint8Array | undefined;

    function getWasmBinary(): Uint8Array | undefined {
        if (bytes) return bytes;
        const url = asset();
        if (url.protocol === "file:" && typeof process !== "undefined" && process.getBuiltinModule) {
            return bytes = process.getBuiltinModule("fs").readFileSync(url);
        }
        return undefined;
    }

    async function preload(override?: URL): Promise<Response | Uint8Array> {
        const url = override ?? asset();
        if (bytes && !override) return bytes;
        if (url.protocol === "file:" && typeof process !== "undefined" && process.versions?.node) {
            const moduleName = "node:fs/promises";
            const fs: typeof import("node:fs/promises") = await import(/* @vite-ignore */ moduleName);
            return fs.readFile(url);
        }
        const response = await fetch(url);
        if (!response.ok) throw new PsyError("NETWORK_ERROR", `WASM download failed (${response.status}) at ${url.pathname}`);
        // wasm-bindgen calls instantiateStreaming and handles incorrect MIME types.
        return response;
    }

    return { getWasmBinary, preload };
}

type WasmSource = ReturnType<typeof fileWasm>;

// The streaming path never clones the response. Raw bytes are requested separately.
export async function readBinary(source: WasmSource, url?: URL): Promise<Uint8Array> {
    const data = await source.preload(url);
    return data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
}

export function wasmInitializer(
    source: WasmSource,
    init: (input: { module_or_path: Response | Uint8Array }) => Promise<unknown>,
    initSync: (input: { module: Uint8Array }) => unknown
) {
    let ready = false;
    let pending: Promise<void> | undefined;

    function initialize() {
        if (ready) return;
        if (pending) throw new PsyError("UNSUPPORTED_OPERATION", "WASM initialization in progress. Await preload before synchronous use.");
        const module = source.getWasmBinary();
        if (!module) throw new PsyError("UNSUPPORTED_OPERATION", "Await loadProver() or loadCompiler() before synchronous use.");
        initSync({ module });
        ready = true;
    }

    function preload(url?: URL): Promise<void> {
        if (ready) return Promise.resolve();
        return pending ??= source.preload(url)
            .then(module_or_path => init({ module_or_path }))
            .then(() => { ready = true; })
            .finally(() => { pending = undefined; });
    }

    return { initialize, preload };
}
