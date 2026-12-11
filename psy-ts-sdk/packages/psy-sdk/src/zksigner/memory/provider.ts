import { getPsyNetworkMagicForNetworkId, NetworkId } from "../../action";
import { getSignatureCircuit, getSignatureCircuitVersions, IPsyUserProverProvider, PrepareRewardClaimRequest, PreparedRewardClaim, RewardClaimConfirmation, RewardClaimPreparation, SignType } from "../../local-prover-rpc";
import { cryptoRandomHashOutHex } from "../../utils";
import { IPsyTransactionSigner, IPsyTransactionSignerProvider, TPsyTransactionSignerProviderAbility } from "../types";
import { PsyMemoryTransactionSigner } from "./signer";

class PsyMemoryTransactionSignerProvider implements IPsyTransactionSignerProvider {
    networkId: NetworkId;
    l2NetworkMagic: bigint;
    signers: PsyMemoryTransactionSigner[] = [];
    proverProvider: IPsyUserProverProvider;
    constructor(proverProvider: IPsyUserProverProvider, networkId: NetworkId) {
        this.networkId = networkId;
        this.l2NetworkMagic = getPsyNetworkMagicForNetworkId(networkId);
        this.proverProvider = proverProvider;
    }
    getSigners(): Promise<IPsyTransactionSigner[]> {
        return Promise.resolve(this.signers);
    }
    getPublicKeysHex(): Promise<string[]> {
        return Promise.resolve(this.signers.map((signer) => signer.publicKeyHex));
    }
    getSignerByPublicKeyHex(publicKeyHex: string): Promise<IPsyTransactionSigner> {
        const signer = this.signers.find((signer) => signer.publicKeyHex === publicKeyHex);
        if (!signer) return Promise.reject(new Error("Signer not found"));
        return Promise.resolve(signer);
    }
    getAbilities(): TPsyTransactionSignerProviderAbility[] {
        return ["import-private-key", "add-random-private-key"];
    }
    async importPrivateKey(privateKeyHex: string, signType: SignType, fingerprintOrVersion?: string | number): Promise<IPsyTransactionSigner> {
        let fingerprint = typeof fingerprintOrVersion === "number"
            ? getSignatureCircuit(signType, fingerprintOrVersion).fingerprint
            : fingerprintOrVersion ?? "";
        const group = getSignatureCircuitVersions(signType);
        if (group) {
            fingerprint = fingerprint ? fingerprint.toLowerCase().replace(/^0x/, "") : getSignatureCircuit(signType).fingerprint;
            if (!group.versions.some(version => version.fingerprint === fingerprint)) {
                throw new Error(`Unsupported signing fingerprint for ${signType}`);
            }
        }
        const existing = this.signers.find((signer) => signer.privateKeyHex === privateKeyHex && signer.signType === signType && signer.fingerprint == fingerprint);
        if (existing) return existing;
        const signer = await PsyMemoryTransactionSigner.create(this.proverProvider, this.networkId, privateKeyHex, signType, fingerprint);
        this.signers.push(signer);
        return signer;
    }
    async addRandomPrivateKey(signType: SignType, version?: number): Promise<IPsyTransactionSigner> {
        const fingerprint = getSignatureCircuit(signType, version).fingerprint;
        return this.importPrivateKey(cryptoRandomHashOutHex(), signType, fingerprint);
    }

    async registerUser(privateKeyHex: string, signType: SignType, fingerprint?: string): Promise<string> {
        return this.proverProvider.registerUser(privateKeyHex, signType, fingerprint);
    }

    async addUser(privateKeyHex: string, signType: SignType, fingerprint?: string): Promise<string> {
        return this.proverProvider.addUser(privateKeyHex, signType, fingerprint);
    }

    async prepareRewardClaim(pkHash: string, request: PrepareRewardClaimRequest): Promise<RewardClaimPreparation> {
        return this.proverProvider.prepareRewardClaim(pkHash, request);
    }

    async confirmRewardClaim(l1RpcUrl: string, prepared: PreparedRewardClaim, txHash: string): Promise<RewardClaimConfirmation> {
        return this.proverProvider.confirmRewardClaim(l1RpcUrl, prepared, txHash);
    }
}

export { PsyMemoryTransactionSignerProvider };
