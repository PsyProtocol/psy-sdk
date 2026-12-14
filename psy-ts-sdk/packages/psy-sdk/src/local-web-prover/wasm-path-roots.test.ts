import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "fs";
import os, { tmpdir } from "os";
import { jest } from "@jest/globals";
import path from "path";
import { assertWasmHasNoHostPaths, planWasmPathRemap, proverWasmPackCargoOptions } from "./wasm-path-privacy";

test.each(["default", "custom"])("remaps external targets of home-local crate and %s toolchain links", mode => {
    const testDir = mkdtempSync(path.join(realpathSync(tmpdir()), "wasm-home-links-"));
    const home = path.join(testDir, "home");
    const cargo = mode === "default" ? ".cargo" : "cargo-cache";
    const rustup = mode === "default" ? ".rustup" : "rustup-cache";
    try {
        mkdirSync(home);
        jest.spyOn(os, "homedir").mockReturnValue(home);
        const env = { ...process.env };
        if (mode === "default") {
            delete env.CARGO_HOME;
            delete env.RUSTUP_HOME;
        } else {
            env.CARGO_HOME = path.join(home, cargo);
            env.RUSTUP_HOME = path.join(home, rustup);
        }
        jest.replaceProperty(process, "env", env);
        const targets = ["crate", cargo, rustup].map(name => {
            const target = path.join(testDir, name);
            mkdirSync(target);
            symlinkSync(target, path.join(home, name), "dir");
            return target;
        });
        const plan = planWasmPathRemap([path.join(home, "crate")]);
        for (const target of targets) {
            expect(plan.remapFlags.some(flag => flag.startsWith(`--remap-path-prefix=${target}=`))).toBe(true);
            const embedded = Buffer.from(path.join(target, "src", "lib.rs"));
            expect(() => assertWasmHasNoHostPaths(embedded, plan.forbiddenRoots)).toThrow();
        }
    } finally {
        jest.restoreAllMocks();
        rmSync(testDir, { recursive: true, force: true });
    }
});

test("producer includes lexical and physical roots for an external symlinked checkout", () => {
    const testDir = mkdtempSync(path.join(realpathSync(tmpdir()), "wasm-roots-"));
    try {
        const physical = path.join(testDir, "checkout");
        const alias = path.join(testDir, "alias");
        mkdirSync(physical);
        symlinkSync(physical, alias, "dir");
        const { remapFlags, forbiddenRoots } = planWasmPathRemap([alias]);
        // A HOME-local temp directory is remapped through the enclosing HOME; in
        // every other case the exact roots themselves must be covered.
        for (const root of [alias, physical]) {
            expect(forbiddenRoots.some(prefix => root === prefix || root.startsWith(prefix + path.sep))).toBe(true);
            expect(remapFlags.some(flag => {
                const prefix = flag.slice("--remap-path-prefix=".length).split("=")[0];
                return root === prefix || root.startsWith(prefix + path.sep);
            })).toBe(true);
        }
    } finally { rmSync(testDir, { recursive: true, force: true }); }
});

test("a threaded build preserves workspace target flags and appends path remaps at the same Cargo config layer", () => {
    const remaps = ["--remap-path-prefix=/tmp/source with spaces=<crate>"];
    const plan = { remapFlags: remaps, forbiddenRoots: [] };
    const ordinary = proverWasmPackCargoOptions({}, plan);
    expect(ordinary.args).toEqual(["--config", "target.wasm32-unknown-unknown.rustflags=" + JSON.stringify(remaps)]);
    expect(ordinary.env.CARGO_ENCODED_RUSTFLAGS).toBeUndefined();
    for (const env of [{ RUSTFLAGS: "-C opt-level=2" }, { CARGO_ENCODED_RUSTFLAGS: "-C\x1fopt-level=2" }]) {
        const explicit = proverWasmPackCargoOptions(env, plan);
        expect(explicit.args).toEqual([]);
        expect(explicit.env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f")).toEqual(["-C", "opt-level=2", ...remaps]);
    }
});
