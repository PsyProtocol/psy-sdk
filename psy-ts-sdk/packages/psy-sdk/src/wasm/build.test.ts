import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildWebWasm } from "./build";

jest.mock("node:child_process", () => ({ execFileSync: jest.fn() }));

test("Cargo checks every build, bindgen only runs for changed input or missing/damaged output", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "psy-build-"));
    const dir = path.join(root, "src/local-web-prover");
    const raw = path.join(root, "crate.wasm");
    const glue = path.join(dir, "psy_prover.js");
    const previous = process.env.SKIP_WASM_PACK;
    delete process.env.SKIP_WASM_PACK;
    try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(root, "Cargo.toml"), "");
        fs.writeFileSync(raw, "v1");
        let checks = 0;
        let generations = 0;
        jest.mocked(execFileSync).mockImplementation((command, args) => {
            if (command === "cargo") {
                checks++;
                return JSON.stringify({ reason: "compiler-artifact", filenames: [raw] });
            }
            expect(command).toBe("wasm-pack");
            if (args?.[0] === "--version") return "wasm-pack test";
            expect(args).toContain("web");
            expect(args).not.toContain("nodejs");
            generations++;
            for (const ext of [".js", ".d.ts", "_bg.wasm", "_bg.wasm.d.ts"]) {
                fs.copyFileSync(raw, path.join(dir, "psy_prover" + ext));
            }
            return Buffer.alloc(0);
        });
        const build = () => buildWebWasm("prover", root, dir).toString();
        expect(build()).toBe("v1");
        expect(build()).toBe("v1");
        expect(generations).toBe(1);
        fs.writeFileSync(raw, "v2");
        expect(build()).toBe("v2");
        fs.writeFileSync(glue, "bad");
        build();
        expect(fs.readFileSync(glue, "utf8")).toBe("v2");
        fs.unlinkSync(glue);
        build();
        expect(generations).toBe(4);
        expect(checks).toBe(5);
    } finally {
        if (previous !== undefined) process.env.SKIP_WASM_PACK = previous;
        fs.rmSync(root, { recursive: true, force: true });
    }
});
