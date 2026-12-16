import { writeWasmBinary } from "../wasm/encode.js";
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { readCompilerProvenance, type CompilerProvenance } from "./compiler-provenance.js";
import {
    assertWasmHasNoHostPaths,
    planWasmPathRemap,
    wasmPackEnvWithPathRemap,
} from "../local-web-prover/wasm-path-privacy.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const wasmPath = path.join(__dirname, "./psy_compiler_bg.wasm");
const compilerArtifactPath = path.resolve(__dirname, "../../.compiler-artifact.json");

const envCompilerDir = process.env.PSY_COMPILER_DIR?.trim();
const siblingCompilerDir = path.resolve(__dirname, "../../../../../../psy-compiler");
const psyCompilerDir = envCompilerDir ? path.resolve(envCompilerDir) : siblingCompilerDir;
// One plan per producer run, shared by the wasm-pack environment and every
// artifact scan below, including the SKIP_WASM_PACK re-encode path.
const pathRemapPlan = planWasmPathRemap([psyCompilerDir]);

function writeCompilerArtifact(artifact: CompilerProvenance): void {
    const temporaryPath = `${compilerArtifactPath}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(artifact, null, 2)}\n`);
    fs.renameSync(temporaryPath, compilerArtifactPath);
}

function runWasmPack(outDir: string) {
    const wasmCrateDir = "psy-wasm";
    const manifestPath = path.join(psyCompilerDir, wasmCrateDir, "Cargo.toml");
    if (!fs.existsSync(manifestPath)) {
        throw new Error(`Standalone compiler manifest not found at ${manifestPath}`);
    }
    const args = [
        "build",
        wasmCrateDir,
        "--target",
        "web",
        "--out-dir",
        outDir,
        "--out-name",
        "psy_compiler",
        "--no-pack",
        "--release",
        "--mode",
        "no-install",
        "--",
        "--locked",
    ];
    const result = spawnSync("wasm-pack", args, {
        cwd: psyCompilerDir,
        stdio: "inherit",
        env: wasmPackEnvWithPathRemap(process.env, pathRemapPlan),
    });

    if (result.status !== 0) {
        throw new Error("wasm-pack build failed for standalone compiler target \"web\"");
    }

    assertWasmHasNoHostPaths(fs.readFileSync(wasmPath), pathRemapPlan.forbiddenRoots);
}

function ensureWasmArtifacts(): CompilerProvenance | undefined {
    if (process.env.SKIP_WASM_PACK) {
        console.log("SKIP_WASM_PACK set: re-encoding existing compiler WASM, skipping wasm-pack...");
        if (!fs.existsSync(wasmPath)) {
            throw new Error(`SKIP_WASM_PACK set but no wasm artifact found at ${wasmPath}`);
        }
        // Re-encoding an existing artifact cannot establish a new compiler revision.
        return undefined;
    }

    const compilerProvenance = readCompilerProvenance(psyCompilerDir);
    console.log("Building compiler WASM artifacts via wasm-pack...");

    const webOutDir = path.resolve(__dirname);
    fs.rmSync(compilerArtifactPath, { force: true });
    runWasmPack(webOutDir);

    const gitignoreTemplate = path.resolve(__dirname, "../../../../../.github/templates/.gitignore.wasm");
    if (fs.existsSync(gitignoreTemplate)) {
        fs.copyFileSync(gitignoreTemplate, path.join(webOutDir, ".gitignore"));
    }

    if (!fs.existsSync(wasmPath)) {
        throw new Error(`Expected wasm artifact at ${wasmPath}, but it was not generated`);
    }

    return compilerProvenance;
}

const compilerProvenance = ensureWasmArtifacts();

const wasmBuffer = fs.readFileSync(wasmPath);
assertWasmHasNoHostPaths(wasmBuffer, pathRemapPlan.forbiddenRoots);
writeWasmBinary(__dirname, wasmBuffer);
if (compilerProvenance) writeCompilerArtifact(compilerProvenance);
