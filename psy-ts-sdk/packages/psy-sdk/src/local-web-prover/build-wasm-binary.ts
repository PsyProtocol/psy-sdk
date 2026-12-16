import { writeWasmBinary } from "../wasm/encode.js";
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import {
    assertWasmHasNoHostPaths,
    planWasmPathRemap,
    wasmPackEnvWithPathRemap,
} from "./wasm-path-privacy.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const wasmPath = path.join(__dirname, "./psy_prover_bg.wasm");
const rustSdkDir = path.resolve(__dirname, "../../../../../psy-rust-sdk");
// One plan per producer run: drives the wasm-pack environment of BOTH targets
// and every artifact scan below, including the SKIP_WASM_PACK re-encode path.
const pathRemapPlan = planWasmPathRemap([rustSdkDir]);

function runWasmPack(target: "web" | "nodejs", outDir: string) {
    const args = [
        "build",
        "--target",
        target,
        "--out-dir",
        outDir,
        "--out-name",
        "psy_prover",
        "--no-pack",
        "--release",
        "--no-opt",
        "--mode",
        "no-install",
        "--",
        "--locked",
    ];
    const result = spawnSync("wasm-pack", args, {
        cwd: rustSdkDir,
        stdio: "inherit",
        env: wasmPackEnvWithPathRemap(process.env, pathRemapPlan),
    });

    if (result.status !== 0) {
        throw new Error(`wasm-pack build failed for target "${target}"`);
    }

    assertWasmHasNoHostPaths(fs.readFileSync(path.join(outDir, "psy_prover_bg.wasm")), pathRemapPlan.forbiddenRoots);
}

function ensureWasmArtifacts() {
    if (process.env.SKIP_WASM_PACK) {
        console.log("SKIP_WASM_PACK set: re-encoding existing prover WASM, skipping wasm-pack...");
        if (!fs.existsSync(wasmPath)) {
            throw new Error(`SKIP_WASM_PACK set but no wasm artifact found at ${wasmPath}`);
        }
        return;
    }

    console.log("Building prover WASM artifacts via wasm-pack...");

    const webOutDir = path.resolve(__dirname);
    const nodeOutDir = path.resolve(__dirname, "../local-prover");

    for (const stalePath of [
        path.join(webOutDir, "psy_prover.js"),
        path.join(webOutDir, "psy_prover.d.ts"),
        path.join(webOutDir, "psy_prover_bg.wasm"),
        path.join(webOutDir, "psy_prover_bg.wasm.d.ts"),
        path.join(nodeOutDir, "psy_prover.js"),
        path.join(nodeOutDir, "psy_prover.d.ts"),
        path.join(nodeOutDir, "psy_prover_bg.wasm"),
        path.join(nodeOutDir, "psy_prover_bg.wasm.d.ts"),
    ]) {
        if (fs.existsSync(stalePath)) {
            fs.rmSync(stalePath, { force: true });
        }
    }

    runWasmPack("web", webOutDir);
    runWasmPack("nodejs", nodeOutDir);

    const gitignoreTemplate = path.resolve(__dirname, "../../../../../.github/templates/.gitignore.wasm");
    if (fs.existsSync(gitignoreTemplate)) {
        fs.copyFileSync(gitignoreTemplate, path.join(webOutDir, ".gitignore"));
        fs.copyFileSync(gitignoreTemplate, path.join(nodeOutDir, ".gitignore"));
    }

    if (!fs.existsSync(wasmPath)) {
        throw new Error(`Expected wasm artifact at ${wasmPath}, but it was not generated`);
    }
}

ensureWasmArtifacts();

const wasmBuffer = fs.readFileSync(wasmPath);
assertWasmHasNoHostPaths(wasmBuffer, pathRemapPlan.forbiddenRoots);
const module = new WebAssembly.Module(wasmBuffer);
for (const name of ["getSignatureCircuits", "deriveBuiltinPublicKeyHash"]) {
    if (!WebAssembly.Module.exports(module).some(entry => entry.name === name && entry.kind === "function")) {
        throw new Error(`Prover WASM lacks ${name}. Rebuild without SKIP_WASM_PACK.`);
    }
}

// Read the manifest from the same web module whose bytes we embed below.
const { initSync, getSignatureCircuits } = await import("./psy_prover.js");
initSync({ module });
const signatureCircuits = JSON.parse(getSignatureCircuits());

writeWasmBinary(__dirname, wasmBuffer);
fs.writeFileSync(
    path.join(__dirname, "generated/signature-circuits.ts"),
    `export const signatureCircuits = ${JSON.stringify(signatureCircuits, null, 2)} as const;\n`,
);
