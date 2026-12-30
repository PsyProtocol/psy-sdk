import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeWasmBinary, type WasmMetadata } from "./encode.js";
import { wasmOutputPath } from "./output.js";
import {
    assertWasmHasNoHostPaths,
    planWasmPathRemap,
    wasmPackEnvWithPathRemap,
} from "../local-web-prover/wasm-path-privacy.js";

function digest(file: string): string {
    return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// Cargo tracks the complete dependency graph, including path dependencies,
// build-script inputs and target settings. Cache only the bindgen step.
function cargoWasm(cwd: string, env: NodeJS.ProcessEnv, cargoArgs: string[], profile?: string): string {
    const profileFlags = profile ? ["--profile", profile] : ["--release"];
    const output = execFileSync("cargo", [
        "build", "--lib", "--target", "wasm32-unknown-unknown", ...profileFlags, ...cargoArgs,
        "--message-format=json-render-diagnostics",
    ], { cwd, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] });
    for (const line of output.trim().split("\n").reverse()) {
        const event = JSON.parse(line);
        if (event.reason !== "compiler-artifact") continue;
        const wasm = event.filenames.find((file: string) => file.endsWith(".wasm"));
        if (wasm) return wasm;
    }
    throw new Error(`Cargo produced no WASM in ${cwd}`);
}

export interface StagedNetworkWasm {
    network: string;
    wasm: Buffer;
    glue: string;
}

/**
 * Compile a prover WASM binary for a specific PSY_NETWORK stage in an isolated
 * staging directory without overwriting the workspace's primary JS bindings.
 */
export function buildProverNetworkWasm(
    root: string,
    packageDir: string,
    network: string,
): StagedNetworkWasm {
    const plan = planWasmPathRemap([root]);
    const env = wasmPackEnvWithPathRemap({ ...process.env, PSY_NETWORK: network }, plan);
    const profile = env.PSY_WASM_PROFILE || "wasm";
    const cargoArgs = ["--locked"];
    if (env.PSY_WASM_OFFLINE === "1") cargoArgs.push("--offline");
    const cacheDir = path.dirname(wasmOutputPath(packageDir, ".cache/psy-wasm/prover-net.sha256"));
    fs.mkdirSync(cacheDir, { recursive: true });
    const stage = fs.mkdtempSync(path.join(cacheDir, `psy_prover-${network}-`));
    try {
        const packArgs = [
            "build", "--target", "web", "--out-dir", stage, "--out-name", "psy_prover",
            "--no-pack", "--profile", profile, "--no-opt", "--mode", "no-install", "--", ...cargoArgs,
        ];
        execFileSync("wasm-pack", packArgs, { cwd: root, env, stdio: "inherit" });
        const wasm = fs.readFileSync(path.join(stage, "psy_prover_bg.wasm"));
        assertWasmHasNoHostPaths(wasm, plan.forbiddenRoots);
        const glue = fs.readFileSync(path.join(stage, "psy_prover.js"), "utf8");
        return { network, wasm, glue };
    } finally {
        fs.rmSync(stage, { recursive: true, force: true });
    }
}

export async function buildWebWasm(
    kind: "prover" | "compiler",
    root: string,
    dir: string,
    metadata: (wasm: Buffer, glue: string) => WasmMetadata | Promise<WasmMetadata>,
): Promise<void> {
    const plan = planWasmPathRemap([root]);
    const name = `psy_${kind}`;
    const packageDir = path.resolve(dir, "../..");
    const moduleDir = "src/local-web-" + kind;
    if (path.resolve(dir) !== path.join(packageDir, moduleDir)) throw new Error("Invalid WASM module directory");
    const stamp = ".cache/psy-wasm/" + name + ".sha256";
    const outputs = ["_bg.wasm", ".js", ".d.ts", "_bg.wasm.d.ts"].map(ext => name + ext);
    const pending: Record<string, Buffer | string> = {};

    async function publish(source: string, bytes: Buffer): Promise<void> {
        assertWasmHasNoHostPaths(bytes, plan.forbiddenRoots);
        const info = await metadata(bytes, path.join(source, name + ".js"));
        writeWasmBinary(dir, bytes, info, pending);
    }

    if (!process.env.SKIP_WASM_PACK) {
        const env = wasmPackEnvWithPathRemap(process.env, plan);
        const cwd = kind === "compiler" ? path.join(root, "psy-wasm") : root;
        const profile = kind === "prover" && env.PSY_WASM_DEBUG !== "1"
            ? (env.PSY_WASM_PROFILE || "wasm")
            : undefined;
        const cargoArgs = ["--locked"];
        if (env.PSY_WASM_OFFLINE === "1") cargoArgs.push("--offline");
        if (kind === "prover" && env.PSY_WASM_INCREMENTAL === "1") {
            const profName = profile ?? "release";
            cargoArgs.push("--config", `profile.${profName}.package.psy_rust_sdk.incremental=true`);
        }
        const profileFlags = profile ? ["--profile", profile] : ["--release"];
        const args = (outDir: string) => ["build", "--target", "web", "--out-dir", outDir, "--out-name", name,
            "--no-pack", ...profileFlags, "--no-opt", "--mode", "no-install", "--", ...cargoArgs];
        const raw = cargoWasm(cwd, env, cargoArgs, profile);
        const key = JSON.stringify([
            digest(raw), digest(path.join(cwd, "Cargo.toml")), args(dir), env.PSY_NETWORK,
            execFileSync("wasm-pack", ["--version"], { cwd, encoding: "utf8" }),
        ]);
        const fingerprint = (hashes: string[]) => createHash("sha256").update(key).update(hashes.join("")).digest("hex");
        const stampPath = wasmOutputPath(packageDir, stamp);
        const template = path.resolve(dir, "../../../../../.github/templates/.gitignore.wasm");
        if (fs.existsSync(template)) pending[moduleDir + "/.gitignore"] = fs.readFileSync(template);
        if (fs.existsSync(stampPath) && outputs.every(file => fs.existsSync(path.join(dir, file))) &&
            fs.readFileSync(stampPath, "utf8") === fingerprint(outputs.map(file => digest(path.join(dir, file))))) {
            console.log(`${name}: reusing web bindings`);
        } else {
            console.log(`${name}: generating web bindings`);
            // Stage under the package so Node loads the new prover glue as ESM.
            // Keep the random directory out of the bindgen cache key.
            const cacheDir = path.dirname(stampPath);
            fs.mkdirSync(cacheDir, { recursive: true });
            const stage = fs.mkdtempSync(path.join(cacheDir, name + "-"));
            try {
                execFileSync("wasm-pack", args(stage), { cwd, env, stdio: "inherit" });
                const bindings = outputs.map(file => fs.readFileSync(path.join(stage, file)));
                outputs.forEach((file, i) => { pending[moduleDir + "/" + file] = bindings[i]; });
                pending[stamp] = fingerprint(bindings.map(bytes => createHash("sha256").update(bytes).digest("hex")));
                await publish(stage, bindings[0]);
                return;
            } finally {
                fs.rmSync(stage, { recursive: true, force: true });
            }
        }
    } else if (!fs.existsSync(path.join(dir, name + "_bg.wasm"))) {
        throw new Error(`SKIP_WASM_PACK set but no wasm artifact found for ${name}`);
    }
    await publish(dir, fs.readFileSync(path.join(dir, name + "_bg.wasm")));
}
