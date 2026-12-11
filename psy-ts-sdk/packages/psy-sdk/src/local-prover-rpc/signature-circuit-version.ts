import { signatureCircuits } from "../local-web-prover/generated/signature-circuits";
import { SignType } from "./types";

export interface SignatureCircuitDescriptor {
    readonly version: number;
    readonly fingerprint: string;
}

export interface SignatureCircuitVersions {
    readonly defaultVersion: number;
    readonly versions: readonly SignatureCircuitDescriptor[];
}

export function getSignatureCircuitVersions(signType: SignType): SignatureCircuitVersions | undefined {
    switch (signType) {
        case SignType.ZKSign: return signatureCircuits.ZKSign;
        case SignType.SECP256K1Sign: return signatureCircuits.SECP256K1Sign;
        case SignType.EthPersonalSECP256K1Sign: return signatureCircuits.EthPersonalSECP256K1Sign;
        default: return undefined;
    }
}

export function getSignatureCircuit(signType: SignType, version?: number): SignatureCircuitDescriptor {
    const group = getSignatureCircuitVersions(signType);
    const selected = version ?? group?.defaultVersion;
    const circuit = group?.versions.find(entry => entry.version === selected);
    if (!circuit) throw new Error(`Unsupported signing circuit: ${signType} version ${selected}`);
    return circuit;
}
