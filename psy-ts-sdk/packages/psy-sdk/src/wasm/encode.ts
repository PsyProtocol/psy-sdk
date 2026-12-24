import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { wasmOutputPath, writeWasmOutputs } from "./output.js";
import { gzipSync } from "node:zlib";
import type { CompilerProvenance } from "../local-web-compiler/compiler-provenance.js";

export interface WasmMetadata {
    signatureCircuits?: unknown;
    compilerProvenance?: CompilerProvenance;
}

const artifact = ".compiler-artifact.json";
const inputStamp = ".cache/psy-wasm/compiler-input.sha256";

// Bind the raw wasm-pack input to its recorded provenance before stripping or embedding.
// This cache is local because different toolchains can produce different bytes for one revision.
function compilerInputHash(wasm: Buffer, provenance: string): string {
    return createHash("sha256").update(provenance).update("\0").update(wasm).digest("hex");
}

function verifyCompilerInput(root: string, wasm: Buffer): void {
    const record = wasmOutputPath(root, artifact);
    const stamp = wasmOutputPath(root, inputStamp);
    if (!existsSync(record) || !existsSync(stamp) ||
        readFileSync(stamp, "utf8") !== compilerInputHash(wasm, readFileSync(record, "utf8"))) {
        throw new Error("Missing or mismatched compiler WASM provenance. Rebuild without SKIP_WASM_PACK.");
    }
}

export function writeWasmBinary(
    dir: string,
    wasm: Buffer,
    metadata: WasmMetadata = {},
    pending: Record<string, Buffer | string> = {},
): void {
    const { signatureCircuits, compilerProvenance } = metadata;
    const moduleDir = basename(dir);
    if (moduleDir !== "local-web-prover" && moduleDir !== "local-web-compiler") {
        throw new Error("Unknown WASM output module");
    }
    const packageDir = dirname(dirname(dir));
    if (basename(dirname(dir)) !== "src") throw new Error("Invalid WASM output directory");
    if (moduleDir === "local-web-compiler") {
        if (!compilerProvenance) verifyCompilerInput(packageDir, wasm);
    } else if (compilerProvenance) {
        throw new Error("Unexpected compiler provenance for prover");
    }
    const name = moduleDir === "local-web-prover" ? "psy_prover_bg.wasm" : "psy_compiler_bg.wasm";
    const bytes = process.env.PSY_WASM_DEBUG === "1" ? wasm :
        execFileSync("wasm-tools", ["strip", "-d", "^name$"], { input: wasm, maxBuffer: wasm.length + 65536 });
    if (!WebAssembly.validate(bytes)) throw new Error("Invalid WASM: " + name);
    const embedded = process.env.PSY_WASM_EMBED === "1";
    const binary = "generated/" + name;
    const outputs: Record<string, string | Buffer | null> = {};
    let source: string;
    if (embedded) {
        const chunks = gzipSync(bytes, { level: 9 }).toString("base64").match(/.{1,65536}/g)!;
        source = `import { embeddedWasm } from "../../wasm/embedded";
export const { getWasmBinary, preload } = embeddedWasm([
${chunks.map(chunk => JSON.stringify(chunk)).join(",\n")}
]);`;
    } else {
        outputs[binary] = bytes;
        source = `import { fileWasm } from "../../wasm/loader";
export const { getWasmBinary, preload } = fileWasm(() => new URL("./${name}", import.meta.url));`;
    }
    outputs["generated/wasm-binary.ts"] = source + "\n";
    outputs["wasm-binary.ts"] = `import * as source from "./generated/wasm-binary";
import { readBinary } from "../wasm/loader";
/** Node with synchronous file access and embedded builds only. */
export const wasmBinary = source.getWasmBinary();
/** Read the asset explicitly. Streaming initialization does not retain a byte copy. */
export function loadWasmBinary(url?: URL) { return readBinary(source, url); }
`;
    if (signatureCircuits !== undefined) {
        outputs["generated/signature-circuits.ts"] =
            `export const signatureCircuits = ${JSON.stringify(signatureCircuits, null, 2)} as const;\n`;
    }
    // Retire the external binary only after publishing the embedded loader and manifest.
    if (embedded) outputs[binary] = null;
    // Publish bindgen outputs, encoded assets and their cache records in one rollback group.
    const files: Record<string, string | Buffer | null> = { ...pending };
    for (const [file, data] of Object.entries(outputs)) files[`src/${moduleDir}/${file}`] = data;
    if (compilerProvenance) {
        const record = JSON.stringify(compilerProvenance, null, 2) + "\n";
        files[inputStamp] = compilerInputHash(wasm, record);
        files[artifact] = record;
    }
    writeWasmOutputs(packageDir, files);
    console.log(`${name}: ${wasm.length} -> ${bytes.length} bytes (${embedded ? "embedded" : "external"})`);
}
