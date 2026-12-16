import { PsyError } from "../core/errors";
import { getPsyNetworkMagicForNetworkId, type NetworkId } from "../action/constants";
import type { PsyNetworkConfig } from "../config";
import type { RpcClients, RpcNetwork } from "../rpc/state";
import type { IPsyUserProverProvider } from "../local-prover-rpc";
import type { AccountStore } from "./accounts";

export interface WalletServices {
    readonly dispose?: () => Promise<void>;
    readonly networkId: NetworkId;
    readonly accounts: AccountStore;
    readonly prover: IPsyUserProverProvider;
}

export interface WalletOptions {
    networkId?: NetworkId;
    prover?: IPsyUserProverProvider;
    remoteProver?: import("../local-prover-rpc/remote").RemoteProofJobs;
}

export type WalletNetwork = RpcNetwork | PsyNetworkConfig | (RpcClients & { services: WalletServices });

/** Owns lazy account storage and the lifetime of a locally created prover. */
export class WalletSession {
    readonly networkId?: NetworkId;
    private services?: Promise<WalletServices>;
    private closing?: Promise<void>;

    constructor(private readonly config: WalletNetwork, private readonly options: WalletOptions) {
        const magic = "magic" in config ? BigInt(config.magic) : undefined;
        const inferred = (["mainnet", "testnet", "regtest"] as const)
            .find(id => getPsyNetworkMagicForNetworkId(id) === magic);
        const supplied = "services" in config ? config.services.networkId : undefined;
        this.networkId = options.networkId ?? supplied ?? inferred;
        if ((inferred && inferred !== this.networkId) || (supplied && supplied !== this.networkId)) {
            throw new PsyError("INVALID_ARGUMENT", "networkId conflicts with the configured network");
        }
        if ("services" in config) this.services = Promise.resolve(config.services);
    }

    destroy(): Promise<void> {
        if (this.closing) return this.closing;
        const pending = this.services;
        this.services = undefined;
        return this.closing = pending?.then(services => services.dispose?.(), () => undefined) ?? Promise.resolve();
    }

    getServices(): Promise<WalletServices> {
        if (this.closing) return Promise.reject(new PsyError("PROVIDER_DESTROYED", "Provider destroyed"));
        return this.services ??= this.createWalletServices().catch(error => {
            this.services = undefined;
            throw error;
        });
    }

    async publicKeys(): Promise<string[]> {
        if (this.closing) throw new PsyError("PROVIDER_DESTROYED", "Provider destroyed");
        const services = await this.services;
        return services ? services.accounts.getPublicKeysHex() : [];
    }

    async getAccount(publicKey: string) {
        return (await this.getServices()).accounts.getAccount(publicKey);
    }

    async getProver(publicKey: string) {
        const { accounts, prover } = await this.getServices();
        const account = await accounts.getAccount(publicKey);
        await account.activate?.();
        return prover;
    }

    private async createWalletServices(): Promise<WalletServices> {
        const { config, options, networkId } = this;
        if (!networkId) throw new PsyError("INVALID_ARGUMENT", "Provide networkId or a network config with a recognized magic");
        if (options.prover && options.remoteProver) throw new PsyError("INVALID_ARGUMENT", "Configure remote jobs on the supplied prover directly");
        let prover = options.prover;
        let dispose: WalletServices["dispose"];
        if (!prover) {
            if (!("magic" in config)) throw new PsyError("INVALID_ARGUMENT", "The local prover requires a full network config");
            const { PsyWasmWebProverProvider } = await import("../local-web-prover/provider");
            const local = new PsyWasmWebProverProvider(config, options.remoteProver);
            prover = local;
            dispose = () => local.destroy();
        }
        const { MemoryAccountStore } = await import("./accounts/provider");
        return { networkId, prover, dispose, accounts: new MemoryAccountStore(prover, networkId) };
    }
}
