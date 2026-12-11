import { initWasmSync } from "../local-web-prover/init";
import { getSignatureCircuits } from "../local-web-prover/psy_prover";
import { SignType } from "./types";

export interface SignatureCircuitDescriptor {
    readonly version: number;
    readonly fingerprint: string;
}

export interface SignatureCircuitVersions {
    readonly defaultVersion: number;
    readonly versions: readonly SignatureCircuitDescriptor[];
}

type CircuitManifest = Record<"ZKSign" | "SECP256K1Sign" | "EthPersonalSECP256K1Sign", SignatureCircuitVersions>;
let manifest: CircuitManifest | undefined;

function getManifest(): CircuitManifest {
    if (!manifest) {
        initWasmSync();
        manifest = JSON.parse(getSignatureCircuits()) as CircuitManifest;
    }
    return manifest;
}

export function getSignatureCircuitVersions(signType: SignType): SignatureCircuitVersions | undefined {
    switch (signType) {
        case SignType.ZKSign: return getManifest().ZKSign;
        case SignType.SECP256K1Sign: return getManifest().SECP256K1Sign;
        case SignType.EthPersonalSECP256K1Sign: return getManifest().EthPersonalSECP256K1Sign;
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
