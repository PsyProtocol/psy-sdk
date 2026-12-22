import { PsyError } from "@psy-protocol/psy-sdk/rpc";
import { keccak256, toBeHex, zeroPadValue } from "ethers";
import { Felt, IContractStateReader } from "./types";
import { IMerkleProxyHelper, wrapMerkleProxyHelperBasicSimplifier } from "./proxy";

export function createMerkleHelper(
    provider: IContractStateReader,
    contractId: Felt,
    context: () => Promise<[Felt, Felt]>
): IMerkleProxyHelper {
    const baseHelper: IMerkleProxyHelper = {
        add: (a: any, b: any) => BigInt(a) + BigInt(b),
        mul: (a: any, b: any) => BigInt(a) * BigInt(b),
        simplify: (x: any) => {
            if (typeof x === "bigint") return x;
            if (typeof x === "number") return BigInt(x);
            if (typeof x === "string" && /^\d+$/.test(x)) return BigInt(x);
            return x;
        },
        getHashFelt: async (index: any) => {
            const offset = calculateOffset(index);
            const [checkpointId, userId] = await context();
            const data = await provider.getContractState(checkpointId, contractId, userId, [offset]);
            if (!Array.isArray(data) || data.length !== 1 ||
                !(typeof data[0] === "bigint" || Number.isSafeInteger(data[0]))) {
                throw new PsyError("BAD_DATA", `Expected one storage word at offset ${offset}`);
            }
            return data[0];
        },
        setHashFelt: async (_index: any, _value: any) => {
            throw new PsyError("INVALID_ARGUMENT", "Direct state writes not supported");
        },
        resolveFelt: (value: any) => BigInt(value),
    };

    return wrapMerkleProxyHelperBasicSimplifier(baseHelper);
}

export function calculateOffset(index: any): Felt {
    if (typeof index === "bigint") return index;
    if (typeof index === "number") return BigInt(index);
    if (typeof index === "object" && index.base !== undefined && index.key !== undefined) {
        return keccak256Felt(index.key, index.base);
    }
    return BigInt(index);
}

export function keccak256Felt(key: Felt, base: Felt): Felt {
    const keyBytes = zeroPadValue(toBeHex(key), 32);
    const baseBytes = zeroPadValue(toBeHex(base), 32);
    const encoded = keyBytes + baseBytes.slice(2);
    return BigInt(keccak256(encoded));
}
