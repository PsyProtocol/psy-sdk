import type { SignType } from "../../local-prover-rpc/types";

type AccountAbility = "sign-hash" | "export-private-key-hex";
type AccountStoreAbility = "import-private-key" | "add-random-private-key";
interface WalletAccount {
    activate?(): Promise<void>;
    getPublicKeyHex(): Promise<string>;
    getPrivateKeyHex?(): Promise<string>;
    getSignType?(): Promise<string>;
    getFingerprint?(): Promise<string|null|undefined>;
    getAbilities(): AccountAbility[];
}

interface AccountStore {
    getPublicKeysHex(): Promise<string[]>;
    getAccount(publicKeyHex: string): Promise<WalletAccount>;
    getAbilities(): AccountStoreAbility[];
    importPrivateKey?(privateKeyHex: string, signType: SignType, fingerprintOrVersion?: string | number): Promise<WalletAccount>;
    addRandomPrivateKey?(signType: SignType, version?: number): Promise<WalletAccount>;
}

export type {
    WalletAccount,
    AccountAbility,
    AccountStore,
    AccountStoreAbility,
};
