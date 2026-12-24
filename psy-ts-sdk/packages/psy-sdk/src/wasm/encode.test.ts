import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeWasmBinary } from "./encode";
import { wasmOutputPath, writeWasmOutputs } from "./output";

const wasm = Buffer.from("0061736d01000000", "hex");
const env = process.env;
let root: string;

beforeEach(() => {
    root = fs.mkdtempSync(join(tmpdir(), "psy-wasm-"));
    process.env = { ...env, PSY_WASM_DEBUG: "1", PSY_WASM_EMBED: "0" };
});

afterEach(() => {
    process.env = env;
    fs.rmSync(root, { recursive: true, force: true });
});

test.each(["compiler", "prover"])("switches %s between external and embedded output", kind => {
    const dir = join(root, "src/local-web-" + kind);
    fs.mkdirSync(dir, { recursive: true });
    const name = "psy_" + kind + "_bg.wasm";
    const loader = join(dir, "generated/wasm-binary.ts");
    const binary = join(dir, "generated", name);
    const compilerProvenance = kind === "compiler" ? { compilerRevision: "first", compilerSourcesHash: "one" } : undefined;
    writeWasmBinary(dir, wasm, { compilerProvenance });
    expect(fs.readFileSync(binary)).toEqual(wasm);
    expect(fs.readFileSync(loader, "utf8")).toContain(name);
    process.env.PSY_WASM_EMBED = "1";
    writeWasmBinary(dir, wasm);
    expect(fs.existsSync(binary)).toBe(false);
    expect(fs.readFileSync(loader, "utf8")).toContain("embeddedWasm");
});

test("path checks and rejected batches leave missing directories untouched", () => {
    const name = "nested/generated/loader.ts";
    expect(wasmOutputPath(root, name)).toBe(join(root, name));
    expect(fs.readdirSync(root)).toEqual([]);
    expect(() => writeWasmOutputs(root, { [name]: "new", "../invalid": "bad" })).toThrow("Invalid WASM output path");
    expect(() => writeWasmOutputs(root, { [name]: "new", nested: "file" })).toThrow("Conflicting WASM output paths");
    writeWasmOutputs(root, { "unused/old.wasm": null });
    expect(fs.readdirSync(root)).toEqual([]);
    writeWasmOutputs(root, { [name]: "new" });
    expect(fs.readFileSync(join(root, name), "utf8")).toBe("new");
});

test("refuses unsafe paths and linked WASM outputs before writing or deleting", () => {
    const dir = join(root, "src/local-web-prover");
    const generated = join(dir, "generated");
    const outside = join(root, "original");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(outside, "keep");
    for (const path of ["../original", "..\\original", outside, "C:/original"]) {
        expect(() => writeWasmOutputs(dir, { [path]: "change" })).toThrow("Invalid WASM output path");
    }
    fs.symlinkSync(root, generated, "junction");
    expect(() => writeWasmBinary(dir, wasm)).toThrow("Unsafe WASM output directory");
    fs.unlinkSync(generated);
    fs.mkdirSync(generated);
    const binary = join(generated, "psy_prover_bg.wasm");
    fs.linkSync(outside, binary);
    expect(() => writeWasmBinary(dir, wasm)).toThrow("Unsafe WASM output file");
    process.env.PSY_WASM_EMBED = "1";
    expect(() => writeWasmBinary(dir, wasm)).toThrow("Unsafe WASM output file");
    expect(fs.readFileSync(binary, "utf8")).toBe("keep");
    expect(fs.readFileSync(outside, "utf8")).toBe("keep");
});

test.each(["external", "embedded"])("rolls back %s outputs if publishing the manifest fails", mode => {
    const dir = join(root, "src/local-web-prover");
    fs.mkdirSync(dir, { recursive: true });
    const generated = join(dir, "generated");
    const manifest = join(generated, "signature-circuits.ts");
    const binary = join(generated, "psy_prover_bg.wasm");
    const loader = join(generated, "wasm-binary.ts");
    writeWasmBinary(dir, wasm, { signatureCircuits: { version: 1 } });
    const original = fs.readFileSync(manifest, "utf8");
    expect(original).toContain('"version": 1');
    const oldLoader = fs.readFileSync(loader, "utf8");
    const rename = fs.renameSync;
    const spy = jest.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (to === manifest) throw new Error("manifest rename failed");
        rename(from, to);
    });
    try {
        process.env.PSY_WASM_EMBED = mode === "embedded" ? "1" : "0";
        const updated = Buffer.concat([wasm, Buffer.from([0, 1, 0])]);
        expect(() => writeWasmBinary(dir, updated, { signatureCircuits: { version: 2 } })).toThrow("manifest rename failed");
    } finally {
        spy.mockRestore();
    }
    expect(fs.readFileSync(binary)).toEqual(wasm);
    expect(fs.readFileSync(loader, "utf8")).toBe(oldLoader);
    expect(fs.readFileSync(manifest, "utf8")).toBe(original);
    expect(fs.readdirSync(generated).sort()).toEqual(["psy_prover_bg.wasm", "signature-circuits.ts", "wasm-binary.ts"]);
    expect(fs.readdirSync(dir).sort()).toEqual(["generated", "wasm-binary.ts"]);
});

test("cleans only its own staging directory when preparing a batch fails", () => {
    const other = fs.mkdtempSync(join(root, ".generate-"));
    const mkdtemp = fs.mkdtempSync;
    const create = jest.spyOn(fs, "mkdtempSync");
    create.mockImplementationOnce(() => mkdtemp(join(root, ".generate-")));
    create.mockImplementationOnce(() => { throw new Error("staging failed"); });
    try {
        expect(() => writeWasmOutputs(root, { first: "one", second: "two" })).toThrow("staging failed");
    } finally {
        create.mockRestore();
    }
    expect(fs.readdirSync(root).map(name => join(root, name))).toEqual([other]);
});

test("compiler revision and outputs roll back together and re-encoding preserves the revision", () => {
    const dir = join(root, "src/local-web-compiler");
    fs.mkdirSync(dir, { recursive: true });
    const artifact = join(root, ".compiler-artifact.json");
    const binary = join(dir, "generated/psy_compiler_bg.wasm");
    const loader = join(dir, "generated/wasm-binary.ts");
    const compilerProvenance = { compilerRevision: "first", compilerSourcesHash: "one" };
    writeWasmBinary(dir, wasm, { compilerProvenance });
    const before = fs.readFileSync(artifact, "utf8");
    expect(JSON.parse(before)).toEqual(compilerProvenance);
    const oldLoader = fs.readFileSync(loader, "utf8");
    const rename = fs.renameSync;
    const spy = jest.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (to === artifact) throw new Error("revision rename failed");
        rename(from, to);
    });
    const updated = Buffer.concat([wasm, Buffer.from([0, 1, 0])]);
    const next = { compilerRevision: "second", compilerSourcesHash: "two" };
    try {
        process.env.PSY_WASM_EMBED = "1";
        expect(() => writeWasmBinary(dir, updated, { compilerProvenance: next })).toThrow("revision rename failed");
    } finally {
        spy.mockRestore();
    }
    expect(fs.readFileSync(binary)).toEqual(wasm);
    expect(fs.readFileSync(loader, "utf8")).toBe(oldLoader);
    expect(fs.readFileSync(artifact, "utf8")).toBe(before);
    // A failed build can leave newer raw wasm-pack bytes beside the restored outputs.
    expect(() => writeWasmBinary(dir, updated)).toThrow(/Rebuild without SKIP_WASM_PACK/);
    expect(fs.readFileSync(binary)).toEqual(wasm);
    expect(fs.readFileSync(loader, "utf8")).toBe(oldLoader);
    writeWasmBinary(dir, wasm);
    expect(fs.readFileSync(artifact, "utf8")).toBe(before);
    writeWasmBinary(dir, updated, { compilerProvenance: next });
    expect(JSON.parse(fs.readFileSync(artifact, "utf8"))).toEqual(next);
    expect(fs.existsSync(binary)).toBe(false);
});

test("re-encoding requires a matching compiler input, revision and local stamp", () => {
    const dir = join(root, "src/local-web-compiler");
    fs.mkdirSync(dir, { recursive: true });
    const artifact = join(root, ".compiler-artifact.json");
    const stamp = join(root, ".cache/psy-wasm/compiler-input.sha256");
    const compilerProvenance = { compilerRevision: "first", compilerSourcesHash: "one" };
    const reencode = () => writeWasmBinary(dir, wasm);
    expect(reencode).toThrow(/Rebuild without SKIP_WASM_PACK/);
    expect(fs.existsSync(join(dir, "generated"))).toBe(false);
    expect(fs.existsSync(join(root, ".cache"))).toBe(false);
    writeWasmBinary(dir, wasm, { compilerProvenance });
    const original = fs.readFileSync(artifact);
    fs.writeFileSync(artifact, JSON.stringify({ ...compilerProvenance, compilerRevision: "other" }, null, 2) + "\n");
    expect(reencode).toThrow(/mismatched compiler WASM provenance/);
    fs.writeFileSync(artifact, original);
    fs.unlinkSync(stamp);
    expect(reencode).toThrow(/Rebuild without SKIP_WASM_PACK/);
    expect(fs.readFileSync(artifact)).toEqual(original);
    expect(fs.existsSync(stamp)).toBe(false);
});
