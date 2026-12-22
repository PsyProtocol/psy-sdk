// Run each build in a fresh Node process, using its matching wasm-bindgen glue.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { brotliCompressSync } from "node:zlib";

const [file = "dist/local-web-prover/generated/psy_prover_bg.wasm", glue = "dist/local-web-prover/psy_prover.mjs"] = process.argv.slice(2);
const { default: init, getSignatureCircuits } = await import(pathToFileURL(glue));
const bytes = readFileSync(file);
const start = performance.now();
await init({ module_or_path: bytes });
const initMs = performance.now() - start;
const manifest = createHash("sha256").update(getSignatureCircuits()).digest("hex");
console.log({ file, bytes: bytes.length, initMs, manifest, brotliBytes: brotliCompressSync(bytes).length });
