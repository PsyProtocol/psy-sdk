import { PsyServices, type EventFilter } from "./services";
import { ProviderEvents } from "./events";
import { PsyError } from "../core/errors";
import { leafHash, transactionWaitSignal, waitForLeaf, type TransactionWaitOptions, type WaitOptions } from "./transaction";
import type { ClientConfig } from "./provider";
import type { PsyNetworkConfig } from "../config";
import type { Felt } from "../core";
import { ICoordinatorEdgeRpcProvider, MultiCoordinatorRpcProvider } from "../coord-edge-rpc";
import { IRealmEdgeRpcProvider, RealmRouter } from "../realm-edge-rpc";

/**
 * Minimal read-only interface for contract state access.
 * Read-only consumers (explorer, dashboards) can implement just this.
 */
export interface IContractStateReader {
    getContractState(checkpointId: Felt, contractId: Felt, userId: Felt, slots: Felt[]): Promise<Felt[]>;
    getLatestCheckpointId?(): Promise<Felt>;
    waitForDeployment?: PsyServices["waitForDeployment"];
    queryFilter?: PsyServices["queryFilter"];
    watchEvents?(filter: EventFilter, from: Felt, signal?: AbortSignal): ReturnType<PsyServices["watchEvents"]>;
}

/** Storage reads need only the two RPC clients, without a signer or prover. */
export class ContractStateProvider extends ProviderEvents implements IContractStateReader {
    protected readonly lifetime = new AbortController();
    readonly [transactionWaitSignal] = this.lifetime.signal;

    constructor(
        public coordinatorEdgeRpcProvider: ICoordinatorEdgeRpcProvider,
        public realmEdgeRpcProvider: Pick<RealmRouter, "getRealmForUser">,
        pollingInterval = 1000,
    ) { super(pollingInterval); }

    getRealmForUser(userId: Felt): IRealmEdgeRpcProvider {
        return this.realmEdgeRpcProvider.getRealmForUser(userId);
    }

    getLastClaimCheckpointId(checkpointId: Felt, userId: Felt): Promise<Felt> {
        return this.getRealmForUser(userId).getSlotValue(checkpointId, userId, 0, 1);
    }

    async getClaimAmount(checkpointId: Felt, userId: Felt, claimUserId: Felt): Promise<Felt> {
        const [sent, claimed] = await Promise.all([
            this.getRealmForUser(claimUserId).getSlotValue(checkpointId, claimUserId, 0, 3n + BigInt(userId) * 2n),
            this.getRealmForUser(userId).getSlotValue(checkpointId, userId, 0, 4n + BigInt(claimUserId) * 2n),
        ]);
        const amount = BigInt(sent) - BigInt(claimed);
        if (amount < 0n) throw new PsyError("INVALID_ARGUMENT", `amount claimed ${claimed} is greater than user total sent ${sent}`);
        return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : amount;
    }

    async getContractState(checkpointId: Felt, contractId: Felt, userId: Felt, slots: Felt[]): Promise<Felt[]> {
        if (!Array.isArray(slots)) throw new PsyError("INVALID_ARGUMENT", `slots must be an array, got ${typeof slots}`);
        const realm = this.getRealmForUser(userId);
        return realm.getSlotValues(checkpointId, userId, contractId, slots);
    }

    getUserId(publicKey: string): Promise<number> {
        return this.coordinatorEdgeRpcProvider.getUserId(publicKey);
    }

    async getBalance(userId: Felt, checkpointId?: Felt): Promise<bigint> {
        const cp = checkpointId ?? (await this.getRealmForUser(userId).getLatestBlockState()).checkpoint_id;
        const [balance] = await this.getContractState(cp, 0, userId, [0]);
        return BigInt(balance);
    }

    destroy(): void {
        if (this.lifetime.signal.aborted) return;
        this.lifetime.abort(new PsyError("PROVIDER_DESTROYED", "Provider destroyed"));
        this.closeEvents();
        for (const client of [this.coordinatorEdgeRpcProvider, this.realmEdgeRpcProvider]) {
            if ("destroy" in client && typeof client.destroy === "function") client.destroy();
        }
    }

    async waitForTransaction(userId: Felt, hash: string, fromCheckpoint: Felt, options?: TransactionWaitOptions) {
        if (this.lifetime.signal.aborted) throw this.lifetime.signal.reason;
        return waitForLeaf(this.getRealmForUser(userId), userId, hash, fromCheckpoint, options, this.lifetime.signal);
    }

    async checkTxIsConfirmed(checkpointId: Felt, pkHash: string, txHash: string): Promise<boolean> {
        const id = await this.getUserId(pkHash);
        const actual = await this.getRealmForUser(id).getUserTreeLeafHash(checkpointId, id);
        return leafHash(actual) === leafHash(txHash);
    }

    async getLatestCheckpointId(signal?: AbortSignal): Promise<Felt> {
        return (await this.coordinatorEdgeRpcProvider.getLatestBlockState(signal)).checkpoint_id;
    }
}

export type RpcNetwork = Pick<PsyNetworkConfig, "coordinator_configs" | "realm_configs" | "users_per_realm" | "api_services_url">;

export interface RpcClients {
    coordinator: ICoordinatorEdgeRpcProvider;
    realm: Pick<RealmRouter, "getRealmForUser">;
}

function networkClients(config: RpcNetwork, { retry, cache, multiProvider }: ClientConfig) {
    const options = { retry, cache, multiProvider };
    const coordinator = new MultiCoordinatorRpcProvider(config.coordinator_configs, options);
    try {
        const realm = new RealmRouter(config.realm_configs, config.users_per_realm, options);
        return { coordinator, realm };
    } catch (error) {
        coordinator.destroy();
        throw error;
    }
}

export type RpcOptions = ClientConfig & { pollingInterval?: number };

export class JsonRpcProvider extends ContractStateProvider {
    readonly indexerProvider?: PsyServices;

    constructor(config: RpcNetwork | PsyNetworkConfig | RpcClients, options: RpcOptions = {}) {
        if (options.pollingInterval !== undefined) ProviderEvents.validatePollingInterval(options.pollingInterval);
        const { coordinator, realm } = "coordinator" in config ? config : networkClients(config, options);
        super(coordinator, realm, options.pollingInterval);
        if ("api_services_url" in config && config.api_services_url?.[0]) {
            this.indexerProvider = new PsyServices(config.api_services_url[0], this.lifetime.signal);
        }
    }

    private get indexer() {
        if (!this.indexerProvider) throw new PsyError("UNSUPPORTED_OPERATION", "Network requires api_services_url");
        return this.indexerProvider;
    }

    getTransaction(contentHash: string, signal?: AbortSignal) {
        return this.indexer.getTransaction(contentHash, signal);
    }

    waitForDeployment(contentHash: string, options?: WaitOptions) {
        return this.indexer.waitForDeployment(contentHash, options);
    }

    queryFilter(filter: EventFilter, from: Felt, to: Felt, signal?: AbortSignal) {
        return this.indexer.queryFilter(filter, from, to, signal);
    }

    async *watchEvents(filter: EventFilter, from: Felt, signal?: AbortSignal) {
        const controller = new AbortController();
        const stop = () => controller.abort();
        const signals = [this.lifetime.signal, ...(signal ? [signal] : [])];
        if (signals.some(s => s.aborted)) return;
        for (const s of signals) s.addEventListener("abort", stop);
        try {
            yield* this.indexer.watchEvents(filter, from, this.interval, controller.signal);
        } catch (error) {
            if (!controller.signal.aborted) throw error;
        } finally {
            for (const s of signals) s.removeEventListener("abort", stop);
        }
    }
}
