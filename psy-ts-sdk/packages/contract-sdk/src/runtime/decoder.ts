import { PsyError } from "@psy-protocol/psy-sdk/rpc";
import type { FieldPath, InternalStruct } from "../types/abi-format";
import { feltWidth, wideUintLimbs } from "./serializer";

export class RecursiveDecoder {
    private decoders: Map<string, (data: any) => any> = new Map();

    constructor() {
        this.registerDefaultDecoders();
    }

    private registerDefaultDecoders(): void {
        this.decoders.set("uint256", (data) => BigInt(data));
        this.decoders.set("Felt", (data) => BigInt(data));
        this.decoders.set("bool", (data) => BigInt(data) !== 0n);
        this.decoders.set("address", (data) => {
            const addr = data.toString(16).padStart(40, "0");
            return "0x" + addr;
        });
        this.decoders.set("array", (data) => {
            if (Array.isArray(data)) {
                return data.map((item) => this.decode("element", [], item));
            }
            return [];
        });
    }

    decode(varName: string, path: string[], rawValue: any): any {
        const type = this.inferType(varName, path);
        const decoder = this.decoders.get(type);

        if (decoder) {
            return decoder(rawValue);
        }

        return BigInt(rawValue);
    }

    decodeReturnValue(rawValue: any): any {
        if (Array.isArray(rawValue)) {
            return rawValue.map((v) => this.decode("return", [], v));
        }
        return this.decode("return", [], rawValue);
    }

    private inferType(varName: string, path: string[]): string {
        const fullPath = [varName, ...path].join(".");

        if (fullPath.includes("balance") || fullPath.includes("amount") || fullPath.includes("value")) {
            return "uint256";
        }

        if (fullPath.includes("address") || fullPath.includes("addr") || fullPath.includes("owner")) {
            return "address";
        }

        if (fullPath.includes("is_") || fullPath.includes("has_") || fullPath.includes("enabled")) {
            return "bool";
        }

        if (path.some((p) => !isNaN(Number(p)))) {
            return "array";
        }

        return "uint256";
    }

    registerDecoder(typeName: string, decoder: (data: any) => any): void {
        this.decoders.set(typeName, decoder);
    }

    registerStructDecoder<T>(
        structName: string,
        fields: { name: string; type: string }[]
    ): void {
        this.decoders.set(structName, (data: any[]) => {
            const result: any = {};
            fields.forEach((field, index) => {
                result[field.name] = this.decode(field.name, [], data[index]);
            });
            return result as T;
        });
    }

    decodeReturnType(
        rawFelts: any[],
        paths: FieldPath[] | undefined,
        structs: Map<string, InternalStruct>
    ): any {
        if (!paths?.length) return this.decodeReturnValue(rawFelts);
        if (paths.length === 1) return this.decodeField(paths[0].type, 0, rawFelts, structs);

        // Numeric output names are valid tuple keys. Arrays have one top-level path.
        if (paths.every(p => p.path.length === 1)) {
            const result: Record<string, unknown> = {};
            let offset = 0;
            for (const { path, type } of paths) {
                result[path[0]] = this.decodeField(type, offset, rawFelts, structs);
                offset += feltWidth(type, structs);
            }
            return result;
        }
        return rawFelts.map((felt, i) =>
            i < paths.length ? this.decodeField(paths[i].type, i, rawFelts, structs) : BigInt(felt)
        );
    }

    private decodeField(
        type: FieldPath["type"],
        index: number,
        rawFelts: any[],
        structs: Map<string, InternalStruct>
    ): any {
        if (type === undefined) throw new PsyError("BAD_DATA", "Missing ABI field type");
        if (typeof type === "object") {
            const stride = feltWidth(type.inner_type, structs);
            return Array.from({ length: type.length }, (_, i) =>
                this.decodeField(type.inner_type, index + i * stride, rawFelts, structs)
            );
        }
        const struct = structs.get(type);
        if (struct) {
            const result: Record<string, unknown> = {};
            for (const field of struct.fields) {
                if (field.felt_size === 0) continue;
                result[field.name] = this.decodeField(field.type, index, rawFelts, structs);
                index += field.felt_size ?? feltWidth(field.type, structs);
            }
            return result;
        }

        const value = rawFelts[index] ?? 0n;
        const decoder = this.decoders.get(type);
        if (decoder) return decoder(value);
        if (type.toLowerCase() === "bool") return BigInt(value) !== 0n;
        if (type.toLowerCase() === "hash") {
            if (index + 4 > rawFelts.length) throw new PsyError("BAD_DATA", "Expected four felts for Hash");
            return rawFelts.slice(index, index + 4).map(BigInt);
        }
        const limbs = wideUintLimbs(type);
        if (limbs) {
            const words = rawFelts.slice(index, index + limbs).map(BigInt);
            if (words.length !== limbs || words.some(word => word < 0n || word > 0xffffffffn)) {
                throw new PsyError("BAD_DATA", `Expected ${limbs} u32 limbs for ${type}`);
            }
            return words.reduceRight((acc, word) => (acc << 32n) | word, 0n);
        }
        return BigInt(value);
    }
}
