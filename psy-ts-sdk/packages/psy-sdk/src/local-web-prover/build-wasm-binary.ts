import path from "path";
import { buildWebWasm } from "../wasm/build.js";
import { fileURLToPath, pathToFileURL } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rustSdkDir = path.resolve(__dirname, "../../../../../psy-rust-sdk");
await buildWebWasm("prover", rustSdkDir, __dirname, async (wasmBuffer, glue) => {
    const module = new WebAssembly.Module(wasmBuffer);
    for (const name of ["getSignatureCircuits", "deriveBuiltinPublicKeyHash"]) {
        if (!WebAssembly.Module.exports(module).some(entry => entry.name === name && entry.kind === "function")) {
            throw new Error(`Prover WASM lacks ${name}. Rebuild without SKIP_WASM_PACK.`);
        }
    }

    // Read the manifest from the same web module whose bytes we embed below.
    const { initSync, getSignatureCircuits } = await import(pathToFileURL(glue).href);
    initSync({ module });
    return { signatureCircuits: JSON.parse(getSignatureCircuits()) };
});
