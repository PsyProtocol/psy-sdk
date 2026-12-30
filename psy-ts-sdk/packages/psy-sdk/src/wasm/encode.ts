import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { wasmOutputPath, writeWasmOutputs } from "./output.js";
import { gzipSync } from "node:zlib";
import type { CompilerProvenance } from "../local-web-compiler/compiler-provenance.js";

export interface ProverNetworkBundle {
    defaultNetwork: string;
    /** Map of network name (e.g. localhost/testnet/mainnet) -> raw wasm bytes. */
    binaries: Record<string, Buffer>;
    /** Map of network name -> canonical hex magic string (e.g. "0x1337CF514544CF69"). */
    magics: Record<string, string>;
}

export interface WasmMetadata {
    signatureCircuits?: unknown;
    compilerProvenance?: CompilerProvenance;
    gzipExternal?: boolean;
    networkBundle?: ProverNetworkBundle;
}

const artifact = ".compiler-artifact.json";
const inputStamp = ".cache/psy-wasm/compiler-input.sha256";

function optimizeAndStripWasm(wasm: Buffer, allowWasmOpt: boolean): Buffer {
    if (process.env.PSY_WASM_DEBUG === "1") return wasm;
    let current = wasm;
    if (allowWasmOpt && process.env.PSY_WASM_NO_OPT !== "1") {
        const stage = mkdtempSync(join(tmpdir(), "psy-wasm-opt-"));
        try {
            const inputPath = join(stage, "in.wasm");
            const outputPath = join(stage, "out.wasm");
            writeFileSync(inputPath, current);
            execFileSync(
                "wasm-opt",
                [
                    "-Oz",
                    "--enable-bulk-memory",
                    "--enable-sign-ext",
                    "--enable-mutable-globals",
                    "--enable-nontrapping-float-to-int",
                    "--enable-reference-types",
                    "--enable-multivalue",
                    inputPath,
                    "-o",
                    outputPath,
                ],
                { stdio: "inherit" },
            );
            current = readFileSync(outputPath);
        } finally {
            rmSync(stage, { recursive: true, force: true });
        }
    }
    return execFileSync("wasm-tools", ["strip", "-d", "^name$"], {
        input: current,
        maxBuffer: current.length + 65536,
    });
}

// Bind the raw wasm-pack input to its recorded provenance before stripping or embedding.
// This cache is local because different toolchains can produce different bytes for one revision.
function compilerInputHash(wasm: Buffer, provenance: string): string {
    return createHash("sha256").update(provenance).update("\0").update(wasm).digest("hex");
}

function verifyCompilerInput(root: string, wasm: Buffer): void {
    const record = wasmOutputPath(root, artifact);
    const stamp = wasmOutputPath(root, inputStamp);
    if (!existsSync(record) || !existsSync(stamp) ||
        readFileSync(stamp, "utf8") !== compilerInputHash(wasm, readFileSync(record, "utf8"))) {
        throw new Error("Missing or mismatched compiler WASM provenance. Rebuild without SKIP_WASM_PACK.");
    }
}

export function writeWasmBinary(
    dir: string,
    wasm: Buffer,
    metadata: WasmMetadata = {},
    pending: Record<string, Buffer | string> = {},
): void {
    const { signatureCircuits, compilerProvenance, networkBundle } = metadata;
    const moduleDir = basename(dir);
    if (moduleDir !== "local-web-prover" && moduleDir !== "local-web-compiler") {
        throw new Error("Unknown WASM output module");
    }
    const packageDir = dirname(dirname(dir));
    if (basename(dirname(dir)) !== "src") throw new Error("Invalid WASM output directory");
    if (moduleDir === "local-web-compiler") {
        if (!compilerProvenance) verifyCompilerInput(packageDir, wasm);
    } else if (compilerProvenance) {
        throw new Error("Unexpected compiler provenance for prover");
    }
    const name = moduleDir === "local-web-prover" ? "psy_prover_bg.wasm" : "psy_compiler_bg.wasm";
    // wasm-opt 108 breaks wasm-bindgen externref tables used by psy_compiler; only run wasm-opt on psy_prover.
    const allowWasmOpt = moduleDir === "local-web-prover";
    const bytes = optimizeAndStripWasm(wasm, allowWasmOpt);
    if (!WebAssembly.validate(bytes)) throw new Error("Invalid WASM: " + name);
    const embedded = process.env.PSY_WASM_EMBED === "1";
    const useGzip = metadata.gzipExternal ?? (
        process.env.PSY_WASM_GZIP === "1"
        || (process.env.PSY_WASM_GZIP !== "0" && process.env.PSY_WASM_DEBUG !== "1")
    );
    const binary = "generated/" + name;
    const gzBinary = binary + ".gz";
    const outputs: Record<string, string | Buffer | null> = {};
    let source: string;
    if (embedded) {
        const chunks = gzipSync(bytes, { level: 9 }).toString("base64").match(/.{1,65536}/g)!;
        source = `import { embeddedWasm } from "../../wasm/embedded";
export const { getWasmBinary, preload } = embeddedWasm([
${chunks.map(chunk => JSON.stringify(chunk)).join(",\n")}
]);`;
        outputs[binary] = null;
        outputs[gzBinary] = null;
    } else if (moduleDir === "local-web-prover" && networkBundle) {
        const ext = useGzip ? ".wasm.gz" : ".wasm";
        const networkNames = Object.keys(networkBundle.binaries).sort();
        const cases: string[] = [];
        const magicLines: string[] = [];
        for (const net of networkNames) {
            const rawNet = networkBundle.binaries[net];
            const stripped = rawNet === wasm ? bytes : optimizeAndStripWasm(rawNet, allowWasmOpt);
            if (!WebAssembly.validate(stripped)) throw new Error(`Invalid WASM for network ${net}`);
            const outBytes = useGzip ? gzipSync(stripped, { level: 9 }) : stripped;
            const fileName = `psy_prover.${net}${ext}`;
            outputs[`generated/${fileName}`] = outBytes;
            const altExt = useGzip ? ".wasm" : ".wasm.gz";
            outputs[`generated/psy_prover.${net}${altExt}`] = null;
            cases.push(`        case ${JSON.stringify(net)}: return new URL("./${fileName}", import.meta.url);`);
            magicLines.push(`    ${JSON.stringify(net)}: ${JSON.stringify(networkBundle.magics[net])},`);
            console.log(`${fileName}: ${rawNet.length} -> ${stripped.length} -> ${outBytes.length} bytes (${useGzip ? "gzip" : "raw"})`);
        }
        // Retire single-network legacy files so only the per-network compressed assets ship.
        outputs[binary] = null;
        outputs[gzBinary] = null;
        const defaultFile = `psy_prover.${networkBundle.defaultNetwork}${ext}`;
        source = `import { fileWasm } from "../../wasm/loader";
export const { getWasmBinary, preload } = fileWasm(() => new URL("./${defaultFile}", import.meta.url));`;
        outputs["generated/prover-networks.ts"] = `export type ProverNetworkName = ${networkNames.map(n => JSON.stringify(n)).join(" | ")};
export const SUPPORTED_PROVER_NETWORKS: readonly ProverNetworkName[] = ${JSON.stringify(networkNames)} as const;
export const DEFAULT_PROVER_NETWORK: ProverNetworkName = ${JSON.stringify(networkBundle.defaultNetwork)};
export const PROVER_NETWORK_MAGICS: Record<ProverNetworkName, string> = {
${magicLines.join("\n")}
};
export function getProverNetworkWasmUrl(network: ProverNetworkName): URL {
    switch (network) {
${cases.join("\n")}
    }
}
`;
    } else if (useGzip) {
        const gz = gzipSync(bytes, { level: 9 });
        outputs[gzBinary] = gz;
        outputs[binary] = null;
        source = `import { fileWasm } from "../../wasm/loader";
export const { getWasmBinary, preload } = fileWasm(() => new URL("./${name}.gz", import.meta.url));`;
        console.log(`${name}.gz: ${wasm.length} -> ${bytes.length} -> ${gz.length} bytes (external gzip)`);
    } else {
        outputs[binary] = bytes;
        outputs[gzBinary] = null;
        source = `import { fileWasm } from "../../wasm/loader";
export const { getWasmBinary, preload } = fileWasm(() => new URL("./${name}", import.meta.url));`;
    }
    outputs["generated/wasm-binary.ts"] = source + "\n";
    outputs["wasm-binary.ts"] = `import * as source from "./generated/wasm-binary";
import { readBinary } from "../wasm/loader";
/** Node with synchronous file access and embedded builds only. */
export const wasmBinary = source.getWasmBinary();
/** Read the asset explicitly. Streaming initialization does not retain a byte copy. */
export function loadWasmBinary(url?: URL) { return readBinary(source, url); }
`;
    if (signatureCircuits !== undefined) {
        outputs["generated/signature-circuits.ts"] =
            `export const signatureCircuits = ${JSON.stringify(signatureCircuits, null, 2)} as const;\n`;
    }
    // Publish bindgen outputs, encoded assets and their cache records in one rollback group.
    const files: Record<string, string | Buffer | null> = { ...pending };
    for (const [file, data] of Object.entries(outputs)) files[`src/${moduleDir}/${file}`] = data;
    if (compilerProvenance) {
        const record = JSON.stringify(compilerProvenance, null, 2) + "\n";
        files[inputStamp] = compilerInputHash(wasm, record);
        files[artifact] = record;
    }
    writeWasmOutputs(packageDir, files);
    if (!networkBundle && !useGzip) {
        console.log(`${name}: ${wasm.length} -> ${bytes.length} bytes (${embedded ? "embedded" : "external"})`);
    }
}
