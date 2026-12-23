import { PsyError } from "@psy-protocol/psy-sdk/rpc";
import type { ArrayType, FieldPath, InternalStruct } from "../types/abi-format";

type AbiType = string | ArrayType;

export function wideUintLimbs(type: string): number {
    return type === "U64" ? 2 : type === "U128" ? 4 : type === "U256" ? 8 : 0;
}

export function feltWidth(type: AbiType | undefined, structs: Map<string, InternalStruct>): number {
    if (type === undefined) throw new PsyError("INVALID_ARGUMENT", "Missing ABI field type");
    if (typeof type === "object") return type.length * feltWidth(type.inner_type, structs);
    if (type === "Hash") return 4;
    const limbs = wideUintLimbs(type);
    if (limbs) return limbs;
    const struct = structs.get(type);
    return struct ? struct.fields.reduce((sum, field) => sum + (field.felt_size ?? feltWidth(field.type, structs)), 0) : 1;
}

export function serializeStructFields(
    value: any, struct: InternalStruct, structs: Map<string, InternalStruct>, path: string
): bigint[] {
    return struct.fields.flatMap(field => {
        if (field.felt_size === 0) return [];
        if (value?.[field.name] === undefined) throw new PsyError("INVALID_ARGUMENT", `Missing field ${path}.${field.name}`);
        return serializeArg(value[field.name], field.type, structs, `${path}.${field.name}`);
    });
}

const GOLDILOCKS_PRIME = 0xffffffff00000001n;

function assertFeltInRange(value: bigint, path: string): bigint {
    if (value < 0n || value >= GOLDILOCKS_PRIME) {
        throw new PsyError("INVALID_ARGUMENT", `Felt out of range for ${path}: ${value} (expected 0 <= x < ${GOLDILOCKS_PRIME})`);
    }
    return value;
}

function toWord(value: unknown, path: string): bigint {
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
    if (typeof value === "boolean") return value ? 1n : 0n;
    if (typeof value === "string" && /^(-?\d+|0x[0-9a-f]+)$/i.test(value)) return BigInt(value);
    throw new PsyError("INVALID_ARGUMENT", `Invalid felt for ${path}`);
}

export function serializeArg(
    value: any, type: AbiType | undefined, structs: Map<string, InternalStruct>, path: string
): bigint[] {
    if (type === undefined) throw new PsyError("INVALID_ARGUMENT", `Missing ABI type for ${path}`);
    if (!Array.isArray(value) && typeof value?.toFelts === "function") {
        const words = value.toFelts();
        const width = feltWidth(type, structs);
        if (!Array.isArray(words) || words.length !== width) throw new PsyError("INVALID_ARGUMENT", `Expected ${width} felts for ${path}`);
        return Array.from(words, word => assertFeltInRange(toWord(word, path), path));
    }
    const limbs = typeof type === "string" ? wideUintLimbs(type) : 0;
    if (limbs) {
        if (Array.isArray(value)) {
            const words = Array.from(value, limb => toWord(limb, path));
            if (words.length !== limbs || words.some(word => word < 0n || word > 0xffffffffn)) {
                throw new PsyError("INVALID_ARGUMENT", `Expected ${limbs} u32 limbs for ${path}`);
            }
            return words;
        }
        const integer = toWord(value, path);
        if (integer < 0n || integer >= 1n << BigInt(limbs * 32)) throw new PsyError("INVALID_ARGUMENT", `Invalid ${type} for ${path}`);
        return Array.from({ length: limbs }, (_, i) => (integer >> BigInt(i * 32)) & 0xffffffffn);
    }
    if (typeof type === "object" || type === "Hash") {
        const length = type === "Hash" ? 4 : type.length;
        const innerType = type === "Hash" ? "Felt" : type.inner_type;
        if (!Array.isArray(value) || value.length !== length) {
            throw new PsyError("INVALID_ARGUMENT", `Expected ${length} elements for ${path}`);
        }
        const felts: bigint[] = [];
        for (let i = 0; i < length; i++) {
            felts.push(...serializeArg(value[i], innerType, structs, `${path}[${i}]`));
        }
        return felts;
    }
    const struct = structs.get(type);
    if (struct) return serializeStructFields(value, struct, structs, path);
    if (Array.isArray(value)) throw new PsyError("INVALID_ARGUMENT", `Expected one felt for ${path}`);
    return [assertFeltInRange(toWord(value, path), path)];
}

export function serializeArgs(args: any[], fields: FieldPath[], structs: Map<string, InternalStruct>): bigint[] {
    if (args.length !== fields.length) throw new PsyError("INVALID_ARGUMENT", `Expected ${fields.length} arguments, got ${args.length}`);
    return fields.flatMap((field, i) => serializeArg(args[i], field.type, structs, field.path[0]));
}
