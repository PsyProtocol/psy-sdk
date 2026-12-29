import { abiClassName, abiIdentifier, abiParameterName, abiSize } from "../converters/abi-converter";
import { BaseContract } from "../runtime/base-contract";
import type { InternalContract, InternalFunction, InternalStruct, ArrayType } from "../types/abi-format";

// Emit TypeScript literals for plain ABI data without interpreting string contents.
function layoutLiteral(value: unknown): string {
    if (typeof value === "bigint") return `${value}n`;
    if (Array.isArray(value)) return `[${value.map(item => layoutLiteral(item ?? null)).join(",")}]`;
    if (value !== null && typeof value === "object") {
        const fields = Object.entries(value)
            .filter(([, item]) => item !== undefined)
            .map(([key, item]) => `${JSON.stringify(key)}:${layoutLiteral(item)}`);
        return `{${fields.join(",")}}`;
    }
    return JSON.stringify(value);
}

export class OriginalFormatContractGenerator {
    constructor(private contract: InternalContract) {}

    generate(): string {
        const { name, functions, structs, user_variable_positions } = this.contract;
        abiClassName(name);
        // Instance fields and abstract members do not appear on the runtime prototype.
        const reserved = new Set([
            "interface", "provider", "executor", "stateReaders", "target", "runner",
            "_checkpointId", "userId", "rebind", "then",
        ]);
        const available = (name: string) => !reserved.has(abiIdentifier(name)) && !(name in BaseContract.prototype);
        const stateShortcuts = user_variable_positions.filter(position => available(position.name));
        const stateNames = new Set(stateShortcuts.map(position => position.name));
        const shortcuts = functions.filter(fn => available(fn.name) && !stateNames.has(fn.name));
        const layout = layoutLiteral({ functions, structs, user_variable_positions });

        return `// Auto-generated from ABI
import { BaseContract as $BaseContract, ContractLayout as $ContractLayout, ContractRunner as $ContractRunner } from "./runtime/base-contract";
import { Interface as $ContractInterface } from "./runtime/interface";
import { Felt as $Felt, GHash as $GHash, PsyFixedArray as $PsyFixedArray } from "./types";
import { serializeStructFields as $serializeStructFields } from "./runtime/serializer";
import type { InternalStruct as $InternalStruct } from "./types/abi-format";

const $layout: $ContractLayout = ${layout};
const $contractInterface = new $ContractInterface($layout);
const $abiStructs = new globalThis.Map<string, $InternalStruct>($layout.structs.map(s => [s.name, s]));

${this.generateStructDefinitions()}

export class ${name} extends $BaseContract<${name}> {
  constructor(target: $Felt, runner: $ContractRunner, options?: { checkpointId?: $Felt; userId?: $Felt }) {
    super(target, $contractInterface, runner, options?.checkpointId, options?.userId);
  }

  protected rebind(target: $Felt, runner: $ContractRunner, checkpointId?: $Felt): ${name} {
    return new ${name}(target, runner, { checkpointId, userId: this.userId });
  }

${this.generateStateVariables(stateShortcuts)}

${shortcuts.map((fn) => this.generateFunction(fn)).join("\n\n")}
}`;
    }

    private generateFunction(fn: InternalFunction): string {
        const params = this.generateFunctionParams(fn);
        const outputs = fn.return_type_flat_paths;
        const single = outputs.length === 1 ? outputs[0].type : undefined;
        const result = typeof single === "object" && single.length === 0 ? "[]" :
            fn.return_size || outputs.length ? "any" : "void";
        const sent = fn.state_mutability === "view" ? result : 'import("@psy-protocol/psy-sdk/rpc").TransactionResponse';
        return `  get ${fn.name}() {
    return this.getFunction<[${params}], ${result}, ${sent}>(${JSON.stringify(fn.name)});
  }`;
    }

    private generateStateVariables(positions: InternalContract["user_variable_positions"]): string {
        return positions
            .map(({ name, children, nth_size }) => {
                const type = children.length
                    ? ""
                    : BigInt(nth_size) === 4n
                      ? ": Promise<$GHash>"
                      : BigInt(nth_size) > 1n ? `: Promise<$PsyFixedArray<$Felt, ${abiSize(nth_size)}>>` : ": Promise<$Felt>";
                return `  get ${name}()${type} { return this.getState(${JSON.stringify(name)}); }`;
            })
            .join("\n");
    }

    private generateFunctionParams(fn: InternalFunction): string {
        if (!fn.field_flat_paths || fn.field_flat_paths.length === 0) {
            return "";
        }

        return fn.field_flat_paths
            .map((field, index) => {
                const paramName = abiParameterName(field.path[0] ?? `arg${index}`);
                const tsType = this.getTypeScriptType(field.type);
                return `${paramName}: ${tsType}`;
            })
            .join(", ");
    }

    private getTypeScriptType(type?: string | ArrayType): string {
        if (typeof type === "string") {
            // Handle basic types and struct references
            switch (type) {
                case "U64": return "$Felt | $PsyFixedArray<$Felt, 2>";
                case "U128": return "$Felt | $PsyFixedArray<$Felt, 4>";
                case "U256": return "$Felt | $PsyFixedArray<$Felt, 8>";
                case "Felt":
                case "felt":
                case "u32":
                    return "$Felt";
                case "ContractHashMap":
                case "Map":
                case "NamespacedMap":
                    return "unknown";
                case "Hash":
                    return "$GHash";
                case "Bool":
                case "bool":
                    return "boolean";
                default:
                    // Assume it's a struct reference
                    return abiClassName(type);
            }
        } else if (typeof type === "object" && type.type === "Array") {
            const innerType = this.getTypeScriptType(type.inner_type);
            // For fixed size arrays, use the PsyFixedArray type
            return `$PsyFixedArray<${innerType}, ${abiSize(type.length)}>`;
        }

        // Default fallback
        return "$Felt";
    }

    private generateStructDefinitions(): string {
        return this.contract.structs.map((struct) => this.generateStructDefinition(struct)).join("\n\n");
    }

    private generateStructDefinition(struct: InternalStruct): string {
        const properties: string[] = [];
        const assignments: string[] = [];
        const params = struct.fields.map(field => {
            const param = abiParameterName(field.name);
            const type = this.getTypeScriptType(field.type);
            if (param === field.name) return `public ${param}: ${type}`;
            const key = JSON.stringify(field.name);
            properties.push(`  public [${key}]: ${type};\n`);
            assignments.push(`this[${key}] = ${param};`);
            return `${param}: ${type}`;
        });
        const name = JSON.stringify(struct.name);
        return `export class ${abiClassName(struct.name)} {
${properties.join("")}  constructor(${params.join(", ")}) {${assignments.join(" ")}}

  toFelts(): $Felt[] {
    return $serializeStructFields(this, $abiStructs.get(${name})!, $abiStructs, ${name});
  }
}`;
    }
}
