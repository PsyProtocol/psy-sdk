import { describe, expect, test } from "@jest/globals";
import { PsyError } from "../core/errors";
import { bytes33ToPublicKeyFelts, psyFelt, publicKeyFeltsToBytes33 } from "./felt";

const GOLDILOCKS_PRIME = BigInt("18446744069414584321");

describe("psyFelt", () => {
    test("accepts canonical field element boundaries", () => {
        expect(psyFelt(0)).toBe(0n);
        expect(psyFelt(0n)).toBe(0n);
        expect(psyFelt(42)).toBe(42n);
        expect(psyFelt(GOLDILOCKS_PRIME - 1n)).toBe(GOLDILOCKS_PRIME - 1n);
        expect(psyFelt((GOLDILOCKS_PRIME - 1n).toString())).toBe(GOLDILOCKS_PRIME - 1n);
    });

    test("rejects negative values and values at or above Goldilocks prime", () => {
        for (const invalid of [
            -1,
            -1n,
            "-1",
            GOLDILOCKS_PRIME,
            GOLDILOCKS_PRIME + 1n,
            GOLDILOCKS_PRIME.toString(),
            "0xffffffff00000001",
            "0xffffffffffffffff",
        ]) {
            expect(() => psyFelt(invalid)).toThrow(PsyError);
            expect(() => psyFelt(invalid)).toThrow(/Felt out of range/);
        }
    });
});

describe("publicKeyFeltsToBytes33 / bytes33ToPublicKeyFelts", () => {
    test("round-trips 33-byte compressed public key including non-zero byteOffset subarrays", () => {
        const backing = new Uint8Array(40);
        const keyBytes = backing.subarray(5, 38);
        keyBytes[0] = 0x02;
        for (let i = 1; i < 33; i++) {
            keyBytes[i] = i;
        }
        const felts = bytes33ToPublicKeyFelts(keyBytes);
        expect(felts).toHaveLength(9);
        expect(felts[0]).toBe(2n);
        const roundTripped = publicKeyFeltsToBytes33(felts);
        expect(Array.from(roundTripped)).toEqual(Array.from(keyBytes));
    });

    test("rejects wrong lengths and out-of-range limbs", () => {
        expect(() => bytes33ToPublicKeyFelts(new Uint8Array(32))).toThrow(PsyError);
        expect(() => publicKeyFeltsToBytes33([2n, 1n])).toThrow(PsyError);
        expect(() => publicKeyFeltsToBytes33([256n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n])).toThrow(PsyError);
        expect(() => publicKeyFeltsToBytes33([2n, 0x100000000n, 0n, 0n, 0n, 0n, 0n, 0n, 0n])).toThrow(PsyError);
    });
});
