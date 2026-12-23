import { describe, expect, test } from "@jest/globals";
import { PsyError } from "../core/errors";
import { psyFelt } from "./felt";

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
