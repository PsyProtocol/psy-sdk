import path from "path";
import { buildWebWasm } from "../wasm/build.js";
import { fileURLToPath } from "url";
import { readCompilerProvenance } from "./compiler-provenance.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const envCompilerDir = process.env.PSY_COMPILER_DIR?.trim();
const siblingCompilerDir = path.resolve(__dirname, "../../../../../../psy-compiler");
const psyCompilerDir = envCompilerDir ? path.resolve(envCompilerDir) : siblingCompilerDir;

// Re-encoding existing bytes cannot establish a new compiler revision.
const compilerProvenance = process.env.SKIP_WASM_PACK ? undefined : readCompilerProvenance(psyCompilerDir);
await buildWebWasm("compiler", psyCompilerDir, __dirname, () => ({ compilerProvenance }));
