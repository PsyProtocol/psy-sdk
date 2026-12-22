import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";

export function writeWasmBinary(dir: string, wasm: Buffer): void {
    const generated = join(dir, "generated");
    mkdirSync(generated, { recursive: true });
    const name = "psy_" + basename(dir).replace("local-web-", "") + "_bg.wasm";
    const bytes = process.env.PSY_WASM_DEBUG === "1" ? wasm :
        execFileSync("wasm-tools", ["strip", "-d", "^name$"], { input: wasm, maxBuffer: wasm.length + 65536 });
    if (!WebAssembly.validate(bytes)) throw new Error("Invalid WASM: " + name);
    const embedded = process.env.PSY_WASM_EMBED === "1";
    let source: string;
    if (embedded) {
        rmSync(join(generated, name), { force: true });
        const chunks = gzipSync(bytes, { level: 9 }).toString("base64").match(/.{1,65536}/g)!;
        source = `import { embeddedWasm } from "../../wasm/embedded";
export const { getWasmBinary, preload } = embeddedWasm([
${chunks.map(chunk => JSON.stringify(chunk)).join(",\n")}
]);`;
    } else {
        writeFileSync(join(generated, name), bytes);
        source = `import { fileWasm } from "../../wasm/loader";
export const { getWasmBinary, preload } = fileWasm(() => new URL("./${name}", import.meta.url));`;
    }
    writeFileSync(join(generated, "wasm-binary.ts"), source + "\n");
    writeFileSync(join(dir, "wasm-binary.ts"), `import * as source from "./generated/wasm-binary";
import { readBinary } from "../wasm/loader";
/** Node with synchronous file access and embedded builds only. */
export const wasmBinary = source.getWasmBinary();
/** Read the asset explicitly. Streaming initialization does not retain a byte copy. */
export function loadWasmBinary(url?: URL) { return readBinary(source, url); }
`);
    console.log(`${name}: ${wasm.length} -> ${bytes.length} bytes (${embedded ? "embedded" : "external"})`);
}
