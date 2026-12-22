import { PsyError } from "../../core/errors";
import { resolveFingerprint } from "../../local-prover-rpc/signature-circuit-version";
import { NetworkId } from "../../action/constants";
import { getSignatureCircuit, IPsyUserProverProvider, SignType } from "../../local-prover-rpc";
import { cryptoRandomHashOutHex } from "../../utils/felt";
import { WalletAccount, AccountStore, AccountStoreAbility } from "./types";
import { MemoryAccount } from "./signer";

export class MemoryAccountStore implements AccountStore {
    private readonly accounts: MemoryAccount[] = [];

    constructor(private readonly proverProvider: IPsyUserProverProvider, readonly networkId: NetworkId) {}

    getPublicKeysHex(): Promise<string[]> {
        return Promise.resolve(this.accounts.map((signer) => signer.publicKeyHex));
    }
    getAccount(publicKeyHex: string): Promise<WalletAccount> {
        const signer = this.accounts.find((signer) => signer.publicKeyHex === publicKeyHex);
        if (!signer) return Promise.reject(new PsyError("SIGNER_NOT_FOUND", "Signer not found"));
        return Promise.resolve(signer);
    }
    getAbilities(): AccountStoreAbility[] {
        return ["import-private-key", "add-random-private-key"];
    }
    async importPrivateKey(privateKeyHex: string, signType: SignType, fingerprintOrVersion?: string | number): Promise<WalletAccount> {
        const fingerprint = resolveFingerprint(signType, fingerprintOrVersion);
        const existing = this.accounts.find((signer) => signer.matches(privateKeyHex, signType, fingerprint));
        if (existing) return existing;
        const signer = await MemoryAccount.create(this.proverProvider, this.networkId, privateKeyHex, signType, fingerprint);
        const imported = this.accounts.find(account => account.publicKeyHex === signer.publicKeyHex);
        if (imported) return imported;
        this.accounts.push(signer);
        return signer;
    }
    async addRandomPrivateKey(signType: SignType, version?: number): Promise<WalletAccount> {
        const fingerprint = getSignatureCircuit(signType, version).fingerprint;
        return this.importPrivateKey(cryptoRandomHashOutHex(), signType, fingerprint);
    }
}
