import { writeWasmBinary } from "../wasm/encode.js";
import fs from "fs";
import path from "path";
import { buildWebWasm } from "../wasm/build.js";
import { fileURLToPath } from "url";
import { readCompilerProvenance, type CompilerProvenance } from "./compiler-provenance.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const compilerArtifactPath = path.resolve(__dirname, "../../.compiler-artifact.json");

const envCompilerDir = process.env.PSY_COMPILER_DIR?.trim();
const siblingCompilerDir = path.resolve(__dirname, "../../../../../../psy-compiler");
const psyCompilerDir = envCompilerDir ? path.resolve(envCompilerDir) : siblingCompilerDir;

function writeCompilerArtifact(artifact: CompilerProvenance): void {
    const temporaryPath = `${compilerArtifactPath}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(artifact, null, 2)}\n`);
    fs.renameSync(temporaryPath, compilerArtifactPath);
}

// Re-encoding existing bytes cannot establish a new compiler revision.
const compilerProvenance = process.env.SKIP_WASM_PACK ? undefined : readCompilerProvenance(psyCompilerDir);
if (compilerProvenance) fs.rmSync(compilerArtifactPath, { force: true });
const wasmBuffer = buildWebWasm("compiler", psyCompilerDir, __dirname);
writeWasmBinary(__dirname, wasmBuffer);
if (compilerProvenance) writeCompilerArtifact(compilerProvenance);
