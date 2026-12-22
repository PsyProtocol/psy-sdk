import { PsyError } from "../../core/errors";
import { getSignatureCircuitVersions } from "../../local-prover-rpc/signature-circuit-version";
import type { NetworkId } from "../../action/constants";
import type { IPsyUserProverProvider, SignType } from "../../local-prover-rpc/types";
import type { WalletAccount, AccountAbility } from "./types";

/** Imported credentials. Transaction execution belongs to the connected Wallet. */
export class MemoryAccount implements WalletAccount {
    private activation?: Promise<void>;
    readonly getPrivateKeyHex: () => Promise<string>;
    readonly matches: (key: string, type: SignType, fingerprint: string) => boolean;

    private constructor(
        readonly networkId: NetworkId,
        readonly publicKeyHex: string,
        privateKeyHex: string,
        readonly signType: SignType,
        readonly fingerprint: string,
        private readonly install?: () => Promise<string>,
    ) {
        this.getPrivateKeyHex = async () => privateKeyHex;
        this.matches = (key, type, circuit) => privateKeyHex === key && signType === type && fingerprint === circuit;
    }

    static async create(prover: IPsyUserProverProvider, networkId: NetworkId, key: string, type: SignType, fingerprint: string) {
        const install = () => prover.addUser(key, type, fingerprint);
        if (prover.derivePublicKey && getSignatureCircuitVersions(type)) {
            const publicKey = await prover.derivePublicKey(key, type, fingerprint);
            return new MemoryAccount(networkId, publicKey, key, type, fingerprint, install);
        }
        return new MemoryAccount(networkId, await install(), key, type, fingerprint);
    }

    async activate(): Promise<void> {
        if (!this.install) return;
        return this.activation ??= this.install().then(key => {
            if (key !== this.publicKeyHex) throw new PsyError("TRANSACTION_MISMATCH", "Imported key does not match the derived identity");
        }).catch(error => {
            this.activation = undefined;
            throw error;
        });
    }

    async getPublicKeyHex() { return this.publicKeyHex; }
    async getSignType() { return this.signType; }
    async getFingerprint() { return this.fingerprint; }
    getAbilities(): AccountAbility[] { return ["export-private-key-hex"]; }
}
