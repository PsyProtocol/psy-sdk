import fs from "fs";
import path from "path";
import { buildProverNetworkWasm, buildWebWasm } from "../wasm/build.js";
import { fileURLToPath, pathToFileURL } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rustSdkDir = path.resolve(__dirname, "../../../../../psy-rust-sdk");
const packageDir = path.resolve(__dirname, "../..");
const defaultNetwork = (process.env.PSY_NETWORK || "testnet").trim();
const configuredNetworks = (process.env.PSY_PROVER_NETWORKS ?? "localhost,testnet,mainnet")
    .split(",")
    .map(name => name.trim())
    .filter(Boolean);
if (!configuredNetworks.includes(defaultNetwork)) {
    configuredNetworks.unshift(defaultNetwork);
}

function formatMagicHex(value: unknown): string {
    const num = typeof value === "bigint" ? value : BigInt(String(value).trim());
    return `0x${num.toString(16).toUpperCase().padStart(16, "0")}`;
}

function extractMagicFromWasmConstants(constants: {
    psy_network_magic?: unknown;
    getAllConstants?: () => string;
} | undefined): string {
    if (!constants) throw new Error("WasmConstants unavailable when inspecting prover WASM");
    if (constants.psy_network_magic !== undefined) {
        return formatMagicHex(constants.psy_network_magic);
    }
    if (typeof constants.getAllConstants === "function") {
        // Parse with regex + BigInt instead of JSON.parse so 64-bit network magics
        // above Number.MAX_SAFE_INTEGER are never precision-rounded.
        const raw = constants.getAllConstants();
        const match = /"psy_network_magic"\s*:\s*("0[xX][0-9a-fA-F]+"|"[0-9a-fA-F]+"|[0-9]+)/.exec(raw);
        if (match) {
            return formatMagicHex(match[1].replace(/^"|"$/g, ""));
        }
    }
    throw new Error("WasmConstants did not expose psy_network_magic");
}

async function inspectProverWasm(wasmBuffer: Buffer, gluePath: string): Promise<{
    signatureCircuits: unknown;
    magicHex: string;
}> {
    const module = new WebAssembly.Module(wasmBuffer);
    for (const name of ["getSignatureCircuits", "deriveBuiltinPublicKeyHash"]) {
        if (!WebAssembly.Module.exports(module).some(entry => entry.name === name && entry.kind === "function")) {
            throw new Error(`Prover WASM lacks ${name}. Rebuild without SKIP_WASM_PACK.`);
        }
    }
    // Load via unique query param so each network's WASM inspects its own WasmConstants cleanly.
    const url = new URL(pathToFileURL(gluePath).href);
    url.searchParams.set("inspect", String(Date.now()) + "-" + Math.random().toString(36).slice(2));
    const mod = await import(url.href);
    mod.initSync({ module });
    return {
        signatureCircuits: JSON.parse(mod.getSignatureCircuits()),
        magicHex: extractMagicFromWasmConstants(mod.WasmConstants),
    };
}

await buildWebWasm("prover", rustSdkDir, __dirname, async (wasmBuffer, glue) => {
    const primary = await inspectProverWasm(wasmBuffer, glue);
    if (process.env.SKIP_WASM_PACK || configuredNetworks.length <= 1) {
        return {
            signatureCircuits: primary.signatureCircuits,
            networkBundle: {
                defaultNetwork,
                binaries: { [defaultNetwork]: wasmBuffer },
                magics: { [defaultNetwork]: primary.magicHex },
            },
        };
    }

    const primaryGlue = fs.readFileSync(glue, "utf8");
    const binaries: Record<string, Buffer> = { [defaultNetwork]: wasmBuffer };
    const magics: Record<string, string> = { [defaultNetwork]: primary.magicHex };
    for (const network of configuredNetworks) {
        if (network === defaultNetwork) continue;
        console.log(`psy_prover: building companion network WASM for ${network}`);
        const staged = buildProverNetworkWasm(rustSdkDir, packageDir, network);
        if (staged.glue !== primaryGlue) {
            throw new Error(`Prover JS bindings for ${network} diverge from ${defaultNetwork}; cannot share one JS glue module`);
        }
        const info = await inspectProverWasm(staged.wasm, glue);
        binaries[network] = staged.wasm;
        magics[network] = info.magicHex;
    }

    return {
        signatureCircuits: primary.signatureCircuits,
        networkBundle: {
            defaultNetwork,
            binaries,
            magics,
        },
    };
});
