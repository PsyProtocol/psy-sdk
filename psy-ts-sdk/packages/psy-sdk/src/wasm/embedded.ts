import { gunzipSync } from "fflate";

function decode(chunks: string[]): Uint8Array {
    const native = Uint8Array as typeof Uint8Array & { fromBase64?(data: string): Uint8Array };
    if (native.fromBase64) return native.fromBase64(chunks.join(""));
    if (typeof Buffer !== "undefined") return Buffer.from(chunks.join(""), "base64");
    // Chunks end at base64 quartet boundaries. Avoid a second full binary string.
    const data = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0) * 3 / 4);
    let offset = 0;
    for (const chunk of chunks) {
        const part = atob(chunk);
        for (let i = 0; i < part.length; ++i) data[offset++] = part.charCodeAt(i);
    }
    return data.subarray(0, offset);
}

export function embeddedWasm(chunks: string[]) {
    let binary: Uint8Array | undefined;
    let pending: Promise<Uint8Array> | undefined;

    function getWasmBinary(): Uint8Array {
        if (!binary) {
            const bytes = decode(chunks);
            const zlib = typeof process !== "undefined" && process.getBuiltinModule?.("node:zlib");
            binary = zlib ? zlib.gunzipSync(bytes) : gunzipSync(bytes);
            chunks = [];
        }
        return binary;
    }

    function preload(): Promise<Uint8Array> {
        if (binary) return Promise.resolve(binary);
        if (pending) return pending;
        if (typeof DecompressionStream === "undefined" || typeof Response === "undefined") {
            return Promise.resolve().then(getWasmBinary);
        }
        const stream = new Response(decode(chunks)).body!.pipeThrough(new DecompressionStream("gzip"));
        pending = new Response(stream).arrayBuffer().then(buffer => {
            chunks = [];
            return binary ??= new Uint8Array(buffer);
        }).finally(() => { pending = undefined; });
        return pending;
    }

    return { getWasmBinary, preload };
}
