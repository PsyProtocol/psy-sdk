import { PsyError } from "../core/errors";
import { hexToU8Array, u8ArrayToHex } from "./byteView";
import { IHashOut, hashOutToHex } from "poseidon-goldilocks-lite";
import { cryptoRandomBytes } from "./random";
import { SCNumberLike } from "../core";

const GOLDILOCKS_FP = BigInt("18446744069414584321");
function psyFelt(x: SCNumberLike): bigint {
    const value = BigInt(x);
    if (value < 0n || value >= GOLDILOCKS_FP) {
        throw new PsyError("INVALID_ARGUMENT", `Felt out of range: ${value} (expected 0 <= x < ${GOLDILOCKS_FP})`);
    }
    return value;
}
function cryptoRandomHashOut(): IHashOut {
    const data = new BigUint64Array(cryptoRandomBytes(32).buffer);
    return [data[0] % GOLDILOCKS_FP, data[1] % GOLDILOCKS_FP, data[2] % GOLDILOCKS_FP, data[3] % GOLDILOCKS_FP];
}

function cryptoRandomHashOutHex(): string {
    return hashOutHex(cryptoRandomHashOut());
}
function hashOutHex(hashOut: IHashOut): string {
    return reverseHexBytes(hashOutToHex(hashOut).substring(2));
}
function decodeHex(hex: string) {
    if (!/^[0-9a-f]*$/i.test(hex) || hex.length % 2) throw new PsyError("INVALID_ARGUMENT", "Expected even-length hexadecimal data");
    return hexToU8Array(hex);
}
function hash256ToHashOut224(hashHex: string): IHashOut {
    const base = new BigUint64Array(decodeHex(hashHex).buffer);
    return [
        base[0] & BigInt("0x00FFFFFFFFFFFFFF"),
        base[1] & BigInt("0x00FFFFFFFFFFFFFF"),
        base[2] & BigInt("0x00FFFFFFFFFFFFFF"),
        base[3] & BigInt("0x00FFFFFFFFFFFFFF"),
    ];
}

function publicKeyFeltsToBytes33(publicKey: SCNumberLike[]): Uint8Array {
    if (publicKey.length !== 9) {
        throw new PsyError("INVALID_ARGUMENT", `Expected 9 public key felts, got ${publicKey.length}`);
    }
    const prefix = BigInt(publicKey[0]);
    if (prefix < 0n || prefix > 255n) {
        throw new PsyError("INVALID_ARGUMENT", `Public key prefix out of uint8 range: ${prefix}`);
    }
    const result = new Uint8Array(33);
    result[0] = Number(prefix);
    const dv = new DataView(result.buffer, result.byteOffset, result.byteLength);
    for (let i = 1; i < 9; i++) {
        const limb = BigInt(publicKey[i]);
        if (limb < 0n || limb > 0xffffffffn) {
            throw new PsyError("INVALID_ARGUMENT", `Public key limb[${i}] out of uint32 range: ${limb}`);
        }
        dv.setUint32((i - 1) * 4 + 1, Number(limb), true);
    }
    return result;
}
function bytes33ToPublicKeyFelts(bytes: Uint8Array): bigint[] {
    if (bytes.length !== 33) {
        throw new PsyError("INVALID_ARGUMENT", `Expected 33 public key bytes, got ${bytes.length}`);
    }
    const result: bigint[] = [BigInt(bytes[0])];
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    for (let i = 1; i < 9; i++) {
        result[i] = BigInt(dv.getUint32((i - 1) * 4 + 1, true));
    }
    return result;
}

function reverseHexBytes(hex: string): string {
    return u8ArrayToHex(decodeHex(hex).reverse());
}
function trimTrailingZeroes(hex: string): string {
    let i = hex.length - 1;
    while (i >= 0 && hex[i] === "0") {
        i--;
    }
    return hex.substring(0, i + 1);
}
function psyFeltSatsToDoge(x: SCNumberLike): string {
    const decimalPart = BigInt(x) % BigInt(100_000_000);
    const integerPart = BigInt(x) / BigInt(100_000_000);
    if (decimalPart === BigInt(0)) {
        return integerPart.toString();
    } else {
        return integerPart + "." + trimTrailingZeroes(decimalPart.toString().padStart(8, "0"));
    }
}

export {
    psyFelt,
    cryptoRandomHashOut,
    hashOutHex,
    cryptoRandomHashOutHex,
    hash256ToHashOut224,
    reverseHexBytes,
    psyFeltSatsToDoge,
    publicKeyFeltsToBytes33,
    bytes33ToPublicKeyFelts,
};
