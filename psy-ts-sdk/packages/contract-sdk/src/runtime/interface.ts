import { PsyError } from "@psy-protocol/psy-sdk/rpc";
import { AbiConverter } from "../converters/abi-converter";
import type { AbiInput, InternalContract, InternalFunction, InternalStruct } from "../types/abi-format";
import { RecursiveDecoder } from "./decoder";
import { serializeArgs } from "./serializer";

export type ContractLayout = Pick<InternalContract, "functions" | "structs" | "user_variable_positions">;

/** Encode and decode ABI words without a provider, account or contract address. */
export class Interface {
    readonly layout: ContractLayout;
    private readonly functions: Map<string, InternalFunction>;
    private readonly structs: Map<string, InternalStruct>;
    private readonly decoder = new RecursiveDecoder();

    constructor(abi: AbiInput | ContractLayout) {
        this.layout = "functions" in abi ? abi : new AbiConverter().convert(abi).contracts[0];
        this.functions = new Map(this.layout.functions.map(fn => [fn.name, fn]));
        this.structs = new Map(this.layout.structs.map(struct => [struct.name, struct]));
    }

    hasFunction(name: string) { return this.functions.has(name); }

    getFunction(name: string) {
        const fn = this.functions.get(name);
        if (!fn) throw new PsyError("INVALID_ARGUMENT", `Unknown function: ${name}`);
        return fn;
    }

    encodeFunctionData(name: string, args: unknown[] = []): bigint[] {
        return serializeArgs(args, this.getFunction(name).field_flat_paths, this.structs);
    }

    decodeFunctionResult(name: string, result: unknown) {
        const fn = this.getFunction(name);
        const words = Array.isArray(result) ? result : result == null ? [] : [result];
        if (words.length !== fn.return_size || Array.from(words).some(word => word == null)) {
            throw new PsyError("BAD_DATA", `Expected ${fn.return_size} return words for ${name}`);
        }
        if (words.some(word => typeof word === "number" && !Number.isSafeInteger(word))) {
            throw new PsyError("BAD_DATA", `Invalid numeric return word for ${name}; use bigint for large integers`);
        }
        const paths = fn.return_type_flat_paths;
        if (!fn.return_size && !paths?.length) return;
        if (!paths?.length) return this.decoder.decodeReturnValue(result);
        return this.decoder.decodeReturnType(words, paths, this.structs);
    }
}
