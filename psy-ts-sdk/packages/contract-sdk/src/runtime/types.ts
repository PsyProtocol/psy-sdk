import type { Felt } from "@psy-protocol/psy-sdk/rpc";
export type { Felt, ISigner, IContractProvider, IContractStateReader } from "@psy-protocol/psy-sdk/rpc";

export type u32 = Felt;
export type GHash = [Felt, Felt, Felt, Felt];
export type PsyFixedArray<T, L extends number> = ReadonlyArray<T> & { length: L };

export interface ToFelts {
    toFelts(): Felt[];
}

export class FeltValue implements ToFelts {
    constructor(private value: Felt) {}

    toFelts(): Felt[] {
        return [this.value];
    }

    getValue(): Felt {
        return this.value;
    }
}

export interface Decodable<T> {
    decode(data: Felt[]): T;
}
