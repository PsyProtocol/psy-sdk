// packages/codegen/src/generator/index.ts

import { readFileSync, writeFileSync, mkdirSync, existsSync, lstatSync, realpathSync } from "fs";
import { isAbsolute, join, relative, resolve, sep } from "path";
import { OriginalFormatContractGenerator } from "./original-format-generator";
import { AbiConverter, abiClassName } from "../converters/abi-converter";
import { AbiInput, isAbi } from "../types/abi-format";
import { PsyJSON } from "@psy-protocol/psy-sdk/rpc";

type BindingExport = { name: string; module: string; exported: string };

export class SDKGenerator {
    constructor(private outputDir: string) {}

    async generateFromAbiFile(abiPath: string): Promise<void> {
        if (!existsSync(abiPath)) {
            throw new Error(`ABI file not found: ${abiPath}`);
        }

        console.log(`📖 Reading ABI from ${abiPath}`);
        const abiContent = readFileSync(abiPath, "utf-8");
        const abiData = PsyJSON.parse(abiContent) as AbiInput;

        // Validate ABI shape and generate.
        if (!isAbi(abiData)) {
            throw new Error('Invalid ABI: must contain "contract" and "schema_version"');
        }
        console.log("📋 Processing ABI");
        await this.generateFromAbi(abiData);
    }

    // Convert the ABI to the internal representation, then generate the SDK files.
    private async generateFromAbi(abi: AbiInput): Promise<void> {
        console.log("🔄 Converting ABI to internal representation...");

        // Convert to internal format for generation.
        const converter = new AbiConverter();
        const internalFormat = converter.convert(abi);

        console.log(`✅ Processed ${internalFormat.contracts.length} contracts`);

        // Generate SDK files
        await this.generateSDK(internalFormat);
    }

    private async generateSDK(abi: any): Promise<void> {
        mkdirSync(this.outputDir, { recursive: true });

        const files = new Map<string, string>();

        // Emit the same runtime used by dynamic contracts into the standalone SDK.
        const sourceDir = join(__dirname, "../../src");
        for (const name of ["contract", "contract-factory", "base-contract", "interface", "merkle-helper", "types", "decoder", "proxy", "serializer"]) {
            const file = `runtime/${name}.ts`;
            files.set(file, readFileSync(join(sourceDir, file), "utf8"));
        }
        const converter = "converters/abi-converter.ts";
        files.set(converter, readFileSync(join(sourceDir, converter), "utf8"));
        files.set("types/abi-format.ts", readFileSync(join(sourceDir, "types/abi-format.ts"), "utf8"));
        for (const name of ["types", "decoder", "proxy"]) {
            files.set(`${name}.ts`, `export * from "./runtime/${name}";\n`);
        }

        // Generate contracts
        console.log("📝 Generating contracts...");
        const moduleNames = new Set(["index", "types", "decoder", "proxy"]);
        const exportNames = new Set(["Interface", "ContractFactory", "RecursiveDecoder", "FeltValue", "Felt",
            "ISigner", "IContractProvider", "IContractStateReader", "u32", "GHash", "PsyFixedArray", "ToFelts", "Decodable"]);
        const bindings: BindingExport[] = [];
        for (const contract of abi.contracts) {
            const name = abiClassName(contract.name);
            let module = name;
            while (moduleNames.has(module.toLowerCase())) module += ".contract";
            moduleNames.add(module.toLowerCase());
            let exported = name;
            while (exportNames.has(exported)) exported += "Contract";
            exportNames.add(exported);
            bindings.push({ name, module, exported });
            const contractGenerator = new OriginalFormatContractGenerator(contract);
            const contractCode = contractGenerator.generate();
            files.set(`${module}.ts`, contractCode);
            console.log(`  ✓ Generated ${module}.ts`);
        }

        // Generate index
        const contractNames = bindings.map(binding => binding.exported);
        files.set("index.ts", this.generateIndex(bindings));

        // Generate README
        files.set("README.md", this.generateReadme(contractNames));
        files.set("tsconfig.json", this.generateTsconfig());
        files.set("package.json", this.generatePackageJson());

        // Write all files
        for (const [filename, content] of files) {
            this.writeFile(filename, content);
        }
    }

    private generateIndex(bindings: BindingExport[]): string {
        const contractImports = bindings.map(({ name, module, exported }) => {
            const specifier = name === exported ? name : `${name} as ${exported}`;
            return `export { ${specifier} } from ${JSON.stringify("./" + module)};`;
        }).join("\n");

        return `// Auto-generated index file - Do not edit manually
export * from './types';
export { RecursiveDecoder } from './decoder';
export { Interface } from './runtime/interface';
export { ContractFactory } from './runtime/contract-factory';
${contractImports}

`;
    }

    private generateReadme(contractNames: string[]): string {
        const contractList = contractNames.map((c) => `- \`${c}\``).join("\n");
        const firstContract = contractNames[0] || "Contract";

        return `# Generated ZK Contract SDK

This SDK was auto-generated from the contract ABI.

## Contracts

${contractList}

## Usage

Pass a connected wallet. The first storage read resolves its user ID and checkpoint.
Call generated ABI methods directly or use getFunction(name). Writes return a TransactionResponse with hash and wait().
Use staticCall for views or to simulate a write. Use populateTransaction to encode a call without sending it.

\`\`\`typescript
import { ${firstContract} } from './index';
import type { Wallet, Felt } from '@psy-protocol/psy-sdk';

export function open(wallet: Wallet, contractId: Felt) {
  return new ${firstContract}(contractId, wallet);
}
\`\`\`
`;
    }

    private generateTsconfig(): string {
        return JSON.stringify(
            {
                compilerOptions: {
                    target: "ES2020",
                    module: "commonjs",
                    moduleResolution: "node",
                    lib: ["ES2020", "DOM"],
                    strict: false,
                    skipLibCheck: true,
                    esModuleInterop: true,
                    allowSyntheticDefaultImports: true,
                    noEmit: true,
                },
                include: ["./*.ts"],
            },
            null,
            2
        );
    }

    private generatePackageJson(): string {
        const { dependencies, version } = require("../../package.json");
        const sdk = dependencies["@psy-protocol/psy-sdk"];
        return JSON.stringify(
            {
                name: "@psy-protocol/generated-contract-sdk",
                dependencies: {
                    "@psy-protocol/psy-sdk": sdk === "workspace:*" ? version : sdk,
                    ethers: dependencies.ethers,
                },
                private: true,
                type: "commonjs",
            },
            null,
            2
        );
    }

    private writeFile(filename: string, content: string): void {
        const root = realpathSync(this.outputDir);
        const filepath = resolve(root, filename);
        const local = relative(root, filepath);
        if (!local || isAbsolute(local) || local === ".." || local.startsWith(".." + sep) ||
            isAbsolute(filename) || filename.includes("\\") || filename.includes(":")) {
            throw new Error("Invalid SDK output path");
        }

        // Check each component before creating directories or opening an existing file.
        const parts = local.split(sep);
        let current = root;
        for (const [index, part] of parts.entries()) {
            current = join(current, part);
            const entry = lstatSync(current, { throwIfNoEntry: false });
            if (index < parts.length - 1) {
                if (!entry) mkdirSync(current);
                else if (!entry.isDirectory()) throw new Error("Unsafe SDK output directory");
            } else if (entry && (!entry.isFile() || entry.nlink !== 1)) {
                throw new Error("Unsafe SDK output file");
            }
        }
        writeFileSync(filepath, content, "utf-8");
        console.log(`  📄 Written: ${filename}`);
    }
}
