import { PsyError } from "../core/errors";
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
    if (!circuit) throw new PsyError("INVALID_ARGUMENT", `Unsupported signing circuit: ${signType} version ${selected}`);
    return circuit;
}

export function resolveFingerprint(signType: SignType, fingerprintOrVersion?: string | number): string {
    let fingerprint = typeof fingerprintOrVersion === "number"
        ? getSignatureCircuit(signType, fingerprintOrVersion).fingerprint
        : fingerprintOrVersion ?? "";
    const group = getSignatureCircuitVersions(signType);
    if (group) {
        fingerprint = fingerprint ? fingerprint.toLowerCase().replace(/^0x/, "") : getSignatureCircuit(signType).fingerprint;
        if (!group.versions.some(version => version.fingerprint === fingerprint)) {
            throw new PsyError("INVALID_ARGUMENT", `Unsupported signing fingerprint for ${signType}`);
        }
    }
    return fingerprint;
}
