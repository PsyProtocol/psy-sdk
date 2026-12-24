import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildWebWasm } from "./build";

jest.mock("node:child_process", () => ({ execFileSync: jest.fn() }));

const v1 = Buffer.from("0061736d01000000", "hex");
const v2 = Buffer.concat([v1, Buffer.from([0, 1, 0])]);
const env = process.env;
let root: string;
let raw: string;
let checks: number;
let generations: number;
let interrupt: boolean;

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "psy-build-"));
    raw = path.join(root, "crate.wasm");
    process.env = { ...env, PSY_WASM_DEBUG: "1", PSY_WASM_EMBED: "0" };
    delete process.env.SKIP_WASM_PACK;
    fs.mkdirSync(path.join(root, "psy-wasm"));
    for (const dir of [root, path.join(root, "psy-wasm")]) fs.writeFileSync(path.join(dir, "Cargo.toml"), "");
    fs.writeFileSync(raw, v1);
    checks = generations = 0;
    interrupt = false;
    jest.mocked(execFileSync).mockImplementation((command, args) => {
        if (command === "cargo") {
            checks++;
            return JSON.stringify({ reason: "compiler-artifact", filenames: [raw] });
        }
        expect(command).toBe("wasm-pack");
        if (args?.[0] === "--version") return "wasm-pack test";
        expect(args).toContain("web");
        expect(args).not.toContain("nodejs");
        const out = args![args!.indexOf("--out-dir") + 1];
        const name = args![args!.indexOf("--out-name") + 1];
        expect(path.dirname(out)).toBe(path.join(root, ".cache/psy-wasm"));
        generations++;
        for (const ext of [".js", ".d.ts", "_bg.wasm", "_bg.wasm.d.ts"]) {
            fs.copyFileSync(raw, path.join(out, name + ext));
            if (interrupt) throw new Error("bindgen interrupted");
        }
        return Buffer.alloc(0);
    });
});

afterEach(() => {
    jest.restoreAllMocks();
    process.env = env;
    fs.rmSync(root, { recursive: true, force: true });
});

test("Cargo checks every build, bindgen only runs for changed input or missing/damaged output", async () => {
    const dir = path.join(root, "src/local-web-prover");
    const glue = path.join(dir, "psy_prover.js");
    const build = () => buildWebWasm("prover", root, dir, () => ({}));
    await build();
    await build();
    expect(generations).toBe(1);
    fs.writeFileSync(raw, v2);
    await build();
    fs.writeFileSync(glue, "bad");
    await build();
    expect(fs.readFileSync(glue)).toEqual(v2);
    fs.unlinkSync(glue);
    await build();
    expect(generations).toBe(4);
    expect(checks).toBe(5);
});

test.each(["compiler", "prover"] as const)("keeps the last complete %s build on failure", async kind => {
    const dir = path.join(root, "src/local-web-" + kind);
    const name = "psy_" + kind;
    const cache = path.join(root, ".cache/psy-wasm");
    const manifest = kind === "compiler" ? path.join(root, ".compiler-artifact.json") :
        path.join(dir, "generated/signature-circuits.ts");
    const build = (rejectMetadata = false) => buildWebWasm(kind, root, dir, async (bytes, glue) => {
        expect(fs.readFileSync(glue)).toEqual(bytes);
        if (rejectMetadata) throw new Error("metadata failed");
        const version = bytes.equals(v1) ? "one" : "two";
        return kind === "compiler" ? { compilerProvenance: { compilerRevision: version, compilerSourcesHash: version } } :
            { signatureCircuits: { version } };
    });
    await build();
    const files = [
        ...[".js", ".d.ts", "_bg.wasm", "_bg.wasm.d.ts"].map(ext => path.join(dir, name + ext)),
        path.join(cache, name + ".sha256"), manifest, path.join(dir, "generated/wasm-binary.ts"),
        path.join(dir, "generated", name + "_bg.wasm"),
    ];
    if (kind === "compiler") files.push(path.join(cache, "compiler-input.sha256"));
    const snapshot = () => files.map(file => fs.readFileSync(file));
    const before = snapshot();
    const cacheEntries = fs.readdirSync(cache).sort();
    fs.writeFileSync(raw, v2);
    interrupt = true;
    await expect(build()).rejects.toThrow("bindgen interrupted");
    expect(snapshot()).toEqual(before);
    interrupt = false;
    await expect(build(true)).rejects.toThrow("metadata failed");
    expect(snapshot()).toEqual(before);
    const rename = fs.renameSync;
    const spy = jest.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (to === manifest) throw new Error("publish failed");
        rename(from, to);
    });
    await expect(build()).rejects.toThrow("publish failed");
    spy.mockRestore();
    expect(snapshot()).toEqual(before);
    expect(fs.readdirSync(cache).sort()).toEqual(cacheEntries);
    await build();
    expect(fs.readFileSync(path.join(dir, name + ".js"))).toEqual(v2);
    expect(fs.readFileSync(manifest, "utf8")).toContain("two");
    await build();
    expect(generations).toBe(5);
});
