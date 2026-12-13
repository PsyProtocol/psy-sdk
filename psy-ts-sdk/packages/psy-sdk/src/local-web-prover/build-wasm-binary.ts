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
if (!WebAssembly.Module.exports(module).some(entry => entry.name === "getSignatureCircuits" && entry.kind === "function")) {
    throw new Error("Prover WASM lacks getSignatureCircuits. Rebuild without SKIP_WASM_PACK.");
}

// Read the manifest from the same web module whose bytes we embed below.
const { initSync, getSignatureCircuits } = await import("./psy_prover.js");
initSync({ module });
const signatureCircuits = JSON.parse(getSignatureCircuits());

const base64Chunks = wasmBuffer.toString("base64").match(/.{1,65536}/g) ?? [];
const base64ChunkString = base64Chunks.map((chunk) => `    ${JSON.stringify(chunk)},`).join("\n");

// Generate TypeScript module
const moduleContent = `
// Auto-generated WASM binary data
// DO NOT EDIT MANUALLY

const base64Chunks: string[] = [
${base64ChunkString}
];

function decodeBase64(chunks: string[]): Uint8Array {
    const base64 = chunks.join("");
    const atob = (globalThis as { atob?: (data: string) => string }).atob;

    if (typeof atob === "function") {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }

        return bytes;
    }

    const buffer = (globalThis as {
        Buffer?: { from(data: string, encoding: "base64"): Uint8Array };
    }).Buffer;

    if (buffer) {
        return new Uint8Array(buffer.from(base64, "base64"));
    }

    throw new Error("No base64 decoder is available in this environment");
}

let binary: Uint8Array | undefined;

export function getWasmBinary(): Uint8Array {
    return binary ??= decodeBase64(base64Chunks);
}
`;

const generatedDir = path.join(__dirname, "generated");
fs.mkdirSync(generatedDir, { recursive: true });
fs.writeFileSync(path.join(generatedDir, "wasm-binary.ts"), moduleContent);
fs.writeFileSync(
    path.join(generatedDir, "signature-circuits.ts"),
    `export const signatureCircuits = ${JSON.stringify(signatureCircuits, null, 2)} as const;\n`,
);

// Preserve the public Uint8Array export for callers that explicitly import the binary.
fs.writeFileSync(path.join(__dirname, "wasm-binary.ts"), `import { getWasmBinary } from "./generated/wasm-binary";
export const wasmBinary = getWasmBinary();
`);

console.log('WASM binary module generated successfully!');
console.log(`Size: ${wasmBuffer.length} bytes`);
