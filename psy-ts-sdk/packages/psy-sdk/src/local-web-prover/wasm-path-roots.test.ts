import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { planWasmPathRemap } from "./wasm-path-privacy";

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
