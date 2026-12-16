import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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
function cargoWasm(cwd: string, env: NodeJS.ProcessEnv, cargoArgs: string[]): string {
    const output = execFileSync("cargo", [
        "build", "--lib", "--target", "wasm32-unknown-unknown", "--release", ...cargoArgs,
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

export function buildWebWasm(kind: "prover" | "compiler", root: string, dir: string): Buffer {
    const plan = planWasmPathRemap([root]);
    const name = `psy_${kind}`;
    const wasm = path.join(dir, name + "_bg.wasm");
    const cacheDir = path.resolve(dir, "../../.cache/psy-wasm");
    const stamp = path.join(cacheDir, name + ".sha256");
    const outputs = [wasm, ...[".js", ".d.ts", "_bg.wasm.d.ts"].map(ext => path.join(dir, name + ext))];

    if (!process.env.SKIP_WASM_PACK) {
        const env = wasmPackEnvWithPathRemap(process.env, plan);
        const cwd = kind === "compiler" ? path.join(root, "psy-wasm") : root;
        const cargoArgs = ["--locked"];
        if (kind === "prover" && env.PSY_WASM_INCREMENTAL === "1") {
            cargoArgs.push("--config", "profile.release.package.psy_rust_sdk.incremental=true");
        }
        const args = ["build", "--target", "web", "--out-dir", dir, "--out-name", name,
            "--no-pack", "--release", "--no-opt", "--mode", "no-install", "--", ...cargoArgs];
        const raw = cargoWasm(cwd, env, cargoArgs);
        const key = JSON.stringify([
            digest(raw), digest(path.join(cwd, "Cargo.toml")), args, env.PSY_NETWORK,
            execFileSync("wasm-pack", ["--version"], { cwd, encoding: "utf8" }),
        ]);
        const fingerprint = () => createHash("sha256").update(key).update(outputs.map(digest).join("")).digest("hex");
        if (fs.existsSync(stamp) && outputs.every(file => fs.existsSync(file)) &&
            fs.readFileSync(stamp, "utf8") === fingerprint()) {
            console.log(`${name}: reusing web bindings`);
        } else {
            console.log(`${name}: generating web bindings`);
            fs.rmSync(stamp, { force: true });
            execFileSync("wasm-pack", args, { cwd, env, stdio: "inherit" });
            fs.mkdirSync(cacheDir, { recursive: true });
            fs.writeFileSync(stamp, fingerprint());
        }
        const template = path.resolve(dir, "../../../../../.github/templates/.gitignore.wasm");
        if (fs.existsSync(template)) fs.copyFileSync(template, path.join(dir, ".gitignore"));
    } else if (!fs.existsSync(wasm)) {
        throw new Error(`SKIP_WASM_PACK set but no wasm artifact found at ${wasm}`);
    }
    const bytes = fs.readFileSync(wasm);
    assertWasmHasNoHostPaths(bytes, plan.forbiddenRoots);
    return bytes;
}
