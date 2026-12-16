import { writeWasmBinary } from "../wasm/encode.js";
import fs from "fs";
import path from "path";
import { buildWebWasm } from "../wasm/build.js";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rustSdkDir = path.resolve(__dirname, "../../../../../psy-rust-sdk");
const wasmBuffer = buildWebWasm("prover", rustSdkDir, __dirname);
const module = new WebAssembly.Module(wasmBuffer);
for (const name of ["getSignatureCircuits", "deriveBuiltinPublicKeyHash"]) {
    if (!WebAssembly.Module.exports(module).some(entry => entry.name === name && entry.kind === "function")) {
        throw new Error(`Prover WASM lacks ${name}. Rebuild without SKIP_WASM_PACK.`);
    }
}

// Read the manifest from the same web module whose bytes we embed below.
const { initSync, getSignatureCircuits } = await import(new URL("./psy_prover.js", import.meta.url).href);
initSync({ module });
const signatureCircuits = JSON.parse(getSignatureCircuits());

writeWasmBinary(__dirname, wasmBuffer);
fs.writeFileSync(
    path.join(__dirname, "generated/signature-circuits.ts"),
    `export const signatureCircuits = ${JSON.stringify(signatureCircuits, null, 2)} as const;\n`,
);
