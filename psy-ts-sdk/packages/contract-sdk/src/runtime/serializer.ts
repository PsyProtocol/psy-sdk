import type { ArrayType, FieldPath, InternalStruct } from "../types/abi-format";

type AbiType = string | ArrayType;

function wideUintLimbCount(type: string): number {
    if (type === "U64") return 2;
    if (type === "U128") return 4;
    if (type === "U256") return 8;
    return 0;
}

function feltWidth(type: AbiType, structs: Map<string, InternalStruct>): number {
    if (typeof type === "object") return type.length * feltWidth(type.inner_type, structs);
    if (type === "Hash") return 4;
    const wideLimbs = wideUintLimbCount(type);
    if (wideLimbs > 0) return wideLimbs;
    const struct = structs.get(type);
    return struct ? struct.fields.reduce((sum, field) => sum + (field.felt_size ?? feltWidth(field.type ?? "Felt", structs)), 0) : 1;
}

export function serializeStructFields(
    value: any, struct: InternalStruct, structs: Map<string, InternalStruct>, path: string
): bigint[] {
    return struct.fields.flatMap(field => {
        if (field.felt_size === 0) return [];
        if (value?.[field.name] === undefined) throw new Error(`Missing field ${path}.${field.name}`);
        return serializeArg(value[field.name], field.type ?? "Felt", structs, `${path}.${field.name}`);
    });
}

export function serializeArg(
    value: any, type: AbiType, structs: Map<string, InternalStruct>, path: string
): bigint[] {
    // Arrays inherit toFelts() from the SDK. Traverse them against their declared shape.
    if (!Array.isArray(value) && typeof value?.toFelts === "function") {
        const words = value.toFelts();
        const width = feltWidth(type, structs);
        if (!Array.isArray(words) || words.length !== width) throw new Error(`Expected ${width} felts for ${path}`);
        return Array.from(words, word => BigInt(word));
    }
    if (typeof type === "object" || type === "Hash") {
        const length = type === "Hash" ? 4 : type.length;
        const innerType = type === "Hash" ? "Felt" : type.inner_type;
        if (!Array.isArray(value) || value.length !== length) {
            throw new Error(`Expected ${length} elements for ${path}`);
        }
        const felts: bigint[] = [];
        for (let i = 0; i < length; i++) {
            felts.push(...serializeArg(value[i], innerType, structs, `${path}[${i}]`));
        }
        return felts;
    }
    if (typeof type === "string") {
        const wideLimbs = wideUintLimbCount(type);
        if (wideLimbs > 0) {
            if (Array.isArray(value)) {
                if (value.length !== wideLimbs) {
                    throw new Error(`Expected ${wideLimbs} elements for ${path}`);
                }
                return value.map((limb, i) => {
                    const word = BigInt(limb);
                    if (word < 0n || word > 0xffffffffn) {
                        throw new Error(`Expected u32 limb at ${path}[${i}]`);
                    }
                    return word;
                });
            }
            const integer = BigInt(value);
            if (integer < 0n || integer >= (1n << BigInt(wideLimbs * 32))) {
                throw new Error(`Expected ${type} integer in range for ${path}`);
            }
            return Array.from({ length: wideLimbs }, (_, i) => (integer >> BigInt(i * 32)) & 0xffffffffn);
        }
    }
    const struct = structs.get(type);
    if (struct) return serializeStructFields(value, struct, structs, path);
    if (Array.isArray(value)) throw new Error(`Expected one felt for ${path}`);
    return [BigInt(value)];
}

export function serializeArgs(args: any[], fields: FieldPath[], structs: Map<string, InternalStruct>): bigint[] {
    if (args.length !== fields.length) throw new Error(`Expected ${fields.length} arguments, got ${args.length}`);
    return fields.flatMap((field, i) => serializeArg(args[i], field.type ?? "Felt", structs, field.path[0]));
}
