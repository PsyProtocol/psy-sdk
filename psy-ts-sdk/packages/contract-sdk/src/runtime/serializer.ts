import type { ArrayType, FieldPath, InternalStruct } from "../types/abi-format";

type AbiType = string | ArrayType;

function feltWidth(type: AbiType, structs: Map<string, InternalStruct>): number {
    if (typeof type === "object") return type.length * feltWidth(type.inner_type, structs);
    if (type === "Hash") return 4;
    const struct = structs.get(type);
    return struct ? struct.fields.reduce((sum, field) => sum + (field.felt_size ?? feltWidth(field.type, structs)), 0) : 1;
}

export function serializeStructFields(
    value: any, struct: InternalStruct, structs: Map<string, InternalStruct>, path: string
): bigint[] {
    return struct.fields.flatMap(field => {
        if (field.felt_size === 0) return [];
        if (value?.[field.name] === undefined) throw new Error(`Missing field ${path}.${field.name}`);
        return serializeArg(value[field.name], field.type, structs, `${path}.${field.name}`);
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
    const struct = structs.get(type);
    if (struct) return serializeStructFields(value, struct, structs, path);
    if (Array.isArray(value)) throw new Error(`Expected one felt for ${path}`);
    return [BigInt(value)];
}

export function serializeArgs(args: any[], fields: FieldPath[], structs: Map<string, InternalStruct>): bigint[] {
    if (args.length !== fields.length) throw new Error(`Expected ${fields.length} arguments, got ${args.length}`);
    return fields.flatMap((field, i) => serializeArg(args[i], field.type, structs, field.path[0]));
}
