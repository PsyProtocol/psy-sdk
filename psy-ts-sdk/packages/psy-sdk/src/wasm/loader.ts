import { gunzipSync } from "fflate";
import { PsyError } from "../core/errors";

function isGzipped(data: Uint8Array): boolean {
    return data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b;
}

function maybeGunzipSync(data: Uint8Array): Uint8Array {
    if (!isGzipped(data)) return data;
    const zlib = typeof process !== "undefined" && process.getBuiltinModule?.("node:zlib");
    return zlib ? new Uint8Array(zlib.gunzipSync(data)) : gunzipSync(data);
}

async function decodeWasmResponse(response: Response, url: URL): Promise<Response | Uint8Array> {
    if (!url.pathname.endsWith(".gz")) {
        // wasm-bindgen calls instantiateStreaming and handles incorrect MIME types.
        return response;
    }
    // If the server/CDN already sent Content-Encoding: gzip, fetch transparently decompressed the stream.
    const encoding = response.headers?.get?.("content-encoding")?.toLowerCase() ?? "";
    if (encoding.includes("gzip")) {
        return response;
    }
    if (typeof DecompressionStream !== "undefined" && response.body) {
        const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
        return new Response(stream, { headers: { "Content-Type": "application/wasm" } });
    }
    return maybeGunzipSync(new Uint8Array(await response.arrayBuffer()));
}

export function fileWasm(asset: () => URL) {
    let bytes: Uint8Array | undefined;

    function getWasmBinary(): Uint8Array | undefined {
        if (bytes) return bytes;
        const url = asset();
        if (url.protocol === "file:" && typeof process !== "undefined" && process.getBuiltinModule) {
            return bytes = maybeGunzipSync(process.getBuiltinModule("fs").readFileSync(url));
        }
        return undefined;
    }

    async function preload(override?: URL): Promise<Response | Uint8Array> {
        const url = override ?? asset();
        if (bytes && !override) return bytes;
        if (url.protocol === "file:" && typeof process !== "undefined" && process.versions?.node) {
            const moduleName = "node:fs/promises";
            const fs: typeof import("node:fs/promises") = await import(/* @vite-ignore */ moduleName);
            return maybeGunzipSync(await fs.readFile(url));
        }
        const response = await fetch(url);
        if (!response.ok) throw new PsyError("NETWORK_ERROR", `WASM download failed (${response.status}) at ${url.pathname}`);
        return decodeWasmResponse(response, url);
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
