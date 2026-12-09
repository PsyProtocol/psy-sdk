import { hexToU8Array, hexToU8ArrayReversed, u8ArrayToHex } from "doge-sdk";
import { IHashOut, hashOutToHex } from "poseidon-goldilocks-lite";
import { cryptoRandomBytes } from "./random";
import { SCNumberLike } from "../core";

const GOLDILOCKS_FP = BigInt("18446744069414584321");
function psyFelt(x: SCNumberLike): bigint {
    return BigInt(x) % GOLDILOCKS_FP;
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
function hash256ToHashOut224(hashHex: string): IHashOut {
    const base = new BigUint64Array(hexToU8Array(hashHex).buffer);
    return [
        base[0] & BigInt("0x00FFFFFFFFFFFFFF"),
        base[1] & BigInt("0x00FFFFFFFFFFFFFF"),
        base[2] & BigInt("0x00FFFFFFFFFFFFFF"),
        base[3] & BigInt("0x00FFFFFFFFFFFFFF"),
    ];
}

function publicKeyFeltsToBytes33(publicKey: SCNumberLike[]): Uint8Array {
    if (publicKey.length !== 9) throw new Error("Expected a compressed public key with 9 limbs");
    const limbs = publicKey.map(value => BigInt(value));
    if (limbs[0] !== 2n && limbs[0] !== 3n) throw new Error("Invalid compressed public key prefix");
    if (limbs.slice(1).some(value => value < 0n || value > 0xffffffffn)) {
        throw new Error("Public key limbs must be unsigned 32-bit integers");
    }
    const result = new Uint8Array(33);
    result[0] = Number(limbs[0]);
    const dv = new DataView(result.buffer);
    for (let i = 1; i < 9; i++) {
        dv.setUint32((i - 1) * 4 + 1, Number(limbs[i]), true);
    }
    return result;
}
function bytes33ToPublicKeyFelts(bytes: Uint8Array): bigint[] {
    if (bytes.length !== 33) throw new Error("Expected a 33-byte compressed public key");
    if (bytes[0] !== 2 && bytes[0] !== 3) throw new Error("Invalid compressed public key prefix");
    const result: bigint[] = [BigInt(bytes[0])];
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 1; i < 9; i++) {
        result[i] = BigInt(dv.getUint32((i - 1) * 4 + 1, true));
    }
    return result;
}

function reverseHexBytes(hex: string): string {
    return u8ArrayToHex(hexToU8ArrayReversed(hex));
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
