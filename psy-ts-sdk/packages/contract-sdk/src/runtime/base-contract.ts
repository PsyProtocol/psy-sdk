import { PsyError, type EventFilter, contractCall, resolveContractRunner, type ContractRunner, type IContractRunner, type SimulatedTxJson, type TransactionResponse } from "@psy-protocol/psy-sdk/rpc";
import { Interface } from "./interface";
export type { ContractLayout } from "./interface";
import { createMerkleHelper } from "./merkle-helper";
import { createVariableProxy } from "./proxy";
import type { Felt, IContractStateReader } from "./types";

export type { ContractRunner, IContractRunner } from "@psy-protocol/psy-sdk/rpc";
export interface ContractMethod<Args extends unknown[] = unknown[], Result = any, Sent = Result> {
    (...args: Args): Promise<Sent>;
    simulate(...args: Args): Promise<SimulatedTxJson>;
    staticCall(...args: Args): Promise<Result>;
    populateTransaction(...args: Args): Promise<ReturnType<typeof contractCall>>;
    send(...args: Args): Promise<TransactionResponse>;
}

export abstract class BaseContract<T> {
    readonly interface: Interface;
    readonly provider: IContractStateReader;
    private readonly executor: IContractRunner;
    protected readonly stateReaders = new Map<string, () => any>();
    protected constructor(
        readonly target: Felt,
        abi: Interface,
        readonly runner: ContractRunner,
        private _checkpointId?: Felt,
        readonly userId?: Felt,
    ) {
        this.interface = abi;
        this.executor = resolveContractRunner(runner);
        this.provider = this.executor.provider;
        this.bindState();
    }

    protected abstract rebind(target: Felt, runner: ContractRunner, checkpointId?: Felt): T;

    connect(runner: ContractRunner): T {
        return this.rebind(this.target, runner, this.checkpointId);
    }

    attach(target: Felt): T {
        return this.rebind(target, this.runner, this.checkpointId);
    }

    queryFilter(filter: Omit<EventFilter, "contractId">, from: Felt, to: Felt, signal?: AbortSignal) {
        if (!this.provider.queryFilter) throw new PsyError("UNSUPPORTED_OPERATION", "Provider cannot query events");
        return this.provider.queryFilter({ ...filter, contractId: this.target }, from, to, signal);
    }

    watchEvents(filter: Omit<EventFilter, "contractId">, from: Felt, signal?: AbortSignal) {
        if (!this.provider.watchEvents) throw new PsyError("UNSUPPORTED_OPERATION", "Provider cannot watch events");
        return this.provider.watchEvents({ ...filter, contractId: this.target }, from, signal);
    }

    get checkpointId(): Felt | undefined {
        return this._checkpointId;
    }

    withCheckpoint(checkpointId: Felt): T {
        return this.rebind(this.target, this.runner, checkpointId);
    }

    updateCheckpoint(checkpointId: Felt): void {
        this._checkpointId = checkpointId;
        this.bindState();
    }

    getState(name: string): any {
        const read = this.stateReaders.get(name);
        if (!read) throw new PsyError("INVALID_ARGUMENT", `Unknown state field: ${name}`);
        return read();
    }

    private bindState(): void {
        const { checkpointId, userId, provider, executor } = this;
        let pending: Promise<[Felt, Felt]> | undefined;
        const resolve = async (): Promise<[Felt, Felt]> => {
            if (userId == null && !executor.getUserId) throw new PsyError("UNSUPPORTED_OPERATION", "Storage reads require userId or a connected signer");
            if (checkpointId == null && !provider.getLatestCheckpointId) throw new PsyError("UNSUPPORTED_OPERATION", "Storage reads require checkpointId");
            return Promise.all([checkpointId ?? provider.getLatestCheckpointId!(), userId ?? executor.getUserId!()]);
        };
        // Bind one consistent snapshot across every slot, including concurrent composite reads.
        const helper = createMerkleHelper(provider, this.target, () => pending ??= resolve().catch(error => {
            pending = undefined;
            throw error;
        }));
        for (const position of this.interface.layout.user_variable_positions) {
            let value: ReturnType<typeof createVariableProxy>;
            this.stateReaders.set(position.name, () => {
                if (value === undefined) {
                    value = createVariableProxy(helper, position, 0n);
                    if (value instanceof Promise) value = value.catch((error: unknown) => {
                        value = undefined;
                        throw error;
                    });
                }
                return value;
            });
        }
    }

    async updateToLatest(): Promise<void> {
        if (this.provider.getLatestCheckpointId) {
            return this.updateCheckpoint(await this.provider.getLatestCheckpointId());
        }
        throw new PsyError("UNSUPPORTED_OPERATION", "Provider does not support getLatestCheckpointId(). Use updateCheckpoint() instead.");
    }

    getFunction<Args extends unknown[] = unknown[], Result = any, Sent = Result>(name: string): ContractMethod<Args, Result, Sent> {
        const fn = this.interface.getFunction(name);
        const view = fn.state_mutability === "view";
        const populate = (args: unknown[]) => contractCall(this.target, name, this.interface.encodeFunctionData(name, args));
        const simulate = async (...args: Args) => {
            if (view) throw new PsyError("UNSUPPORTED_OPERATION", `Use staticCall for view function ${name}`);
            if (!this.executor.simulateTransaction) throw new PsyError("UNSUPPORTED_OPERATION", "Runner does not support transaction simulation");
            return this.executor.simulateTransaction(populate(args));
        };
        const send = async (...args: Args) => {
            if (view) throw new PsyError("UNSUPPORTED_OPERATION", `Cannot send a transaction to view function ${name}`);
            if (!this.executor.sendTransaction) throw new PsyError("UNSUPPORTED_OPERATION", "Signer required for state-changing functions. Use contract.connect(signer)");
            return this.executor.sendTransaction(populate(args));
        };
        const decode = (result: unknown) => this.interface.decodeFunctionResult(name, result);

        const staticCall = async (...args: Args) => {
            if (view) {
                if (!this.executor.call) throw new PsyError("UNSUPPORTED_OPERATION", "Signer required for view functions. Use contract.connect(signer)");
                return decode(await this.executor.call(populate(args)));
            }
            const simulation = await simulate(...args);
            const [result] = simulation.metadata.contract_call_data.contract_calls;
            if (!result || result.method_name !== name || BigInt(result.contract_id) !== BigInt(this.target)) {
                throw new PsyError("BAD_DATA", `Missing or mismatched simulation result for ${name}`);
            }
            return decode(result.outputs);
        };

        return Object.assign((...args: Args) => (view ? staticCall(...args) : send(...args)) as Promise<Sent>, {
            populateTransaction: async (...args: Args) => populate(args),
            staticCall, simulate, send,
        });
    }

    async callMethod(name: string, ...args: unknown[]): Promise<any> {
        return this.getFunction(name)(...args);
    }
}
