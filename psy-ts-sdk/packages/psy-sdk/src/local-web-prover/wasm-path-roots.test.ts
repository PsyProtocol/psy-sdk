import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { planWasmPathRemap, proverWasmPackCargoOptions } from "./wasm-path-privacy";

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
