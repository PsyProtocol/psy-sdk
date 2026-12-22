import { PsyError } from "../core/errors";
import type { ContractCallArgs, ContractCallData, SimulatedTxJson } from "../local-prover-rpc";
import type { TransactionResponse } from "./transaction";
import type { Felt } from "../core";
import type { IContractStateReader } from "./state";

/**
 * Full provider: read, write, and wallet-identity-bound view execution.
 */
export interface IContractProvider extends IContractStateReader {
    getUserId?(publicKey: string): Promise<number>;
    simulateTransaction?(call: ContractCallArgs, publicKey: string): Promise<SimulatedTxJson>;
    sendTransaction(
        contractId: Felt,
        functionName: string,
        args: Array<Felt | string>,
        publicKey: string
    ): Promise<TransactionResponse>;

    /** Execute a view (read-only) contract function for an explicit wallet identity. */
    callViewFunction(
        contractId: Felt,
        functionName: string,
        args: Array<Felt | string>,
        publicKey: string,
    ): Promise<Felt[]>;
}

/** Runners own their identity. A view-only runner cannot submit transactions. */
export interface IContractRunner {
    readonly provider: IContractStateReader;
    getUserId?(): Promise<Felt>;
    call?(request: ContractCallArgs): Promise<Felt[]>;
    simulateTransaction?(request: ContractCallArgs): Promise<SimulatedTxJson>;
    sendTransaction?(request: ContractCallArgs): Promise<TransactionResponse>;
}

export type ContractRunner = IContractRunner | IContractStateReader;

export function resolveContractRunner(runner: ContractRunner): IContractRunner {
    if ("getContractState" in runner) return { provider: runner };
    if (!("provider" in runner)) throw new PsyError("INVALID_ARGUMENT", "Expected a contract runner or state reader");
    return runner;
}

export interface ISigner extends IContractRunner {
    publicKey: string;
    provider: IContractProvider;
}

type SignerProvider = IContractStateReader & { getUserId?(key: string): Promise<number> };

export abstract class AbstractSigner<P extends SignerProvider = SignerProvider> implements IContractRunner {
    constructor(readonly publicKey: string, readonly provider: P) {}

    async getPublicKey(): Promise<string> { return this.publicKey; }

    async getUserId(): Promise<number> {
        if (!this.provider.getUserId) throw new PsyError("UNSUPPORTED_OPERATION", "Provider cannot resolve userId");
        return this.provider.getUserId(this.publicKey);
    }

    abstract sendTransaction(call: ContractCallArgs): Promise<TransactionResponse>;
    abstract call(call: ContractCallArgs): Promise<Felt[]>;
    abstract simulateTransaction(call: ContractCallArgs): Promise<SimulatedTxJson>;
}

/** Binds an existing wallet identity. The provider retains the signing key. */
export class Signer extends AbstractSigner<IContractProvider> implements ISigner {

    static fromPublicKey(publicKey: string, provider: IContractProvider): Signer {
        return new Signer(publicKey, provider);
    }

    call({ contract_id, method_name, inputs }: ContractCallArgs): Promise<Felt[]> {
        return this.provider.callViewFunction(contract_id, method_name, inputs, this.publicKey);
    }

    sendTransaction({ contract_id, method_name, inputs }: ContractCallArgs): Promise<TransactionResponse> {
        return this.provider.sendTransaction(contract_id, method_name, inputs, this.publicKey);
    }

    async simulateTransaction(call: ContractCallArgs): Promise<SimulatedTxJson> {
        if (!this.provider.simulateTransaction) throw new PsyError("UNSUPPORTED_OPERATION", "Provider does not support transaction simulation");
        return this.provider.simulateTransaction(call, this.publicKey);
    }

    connect(provider: IContractProvider): Signer {
        return new Signer(this.publicKey, provider);
    }

}

export function contractCall(contractId: Felt, method: string, args: Array<Felt | string>): ContractCallArgs {
    return { contract_id: BigInt(contractId), method_name: method, inputs: args.map(arg => BigInt(arg)) };
}

export function contractCallData(calls: ContractCallArgs | ContractCallArgs[]): ContractCallData {
    if (Array.isArray(calls) && !calls.length) throw new PsyError("INVALID_ARGUMENT", "Expected at least one contract call");
    return {
        contract_calls: Array.isArray(calls) ? calls : [calls],
        software_defined_call: { inputs: [] },
    };
}

/** An injected wallet signs and submits with its own key custody. */
export class ExternalSigner extends AbstractSigner {
    constructor(
        publicKey: string,
        provider: SignerProvider,
        private readonly handlers: {
            sendTransaction(call: ContractCallArgs, publicKey: string): Promise<TransactionResponse>;
            simulateTransaction?(call: ContractCallArgs, publicKey: string): Promise<SimulatedTxJson>;
            call?(call: ContractCallArgs, publicKey: string): Promise<Felt[]>;
        }
    ) { super(publicKey, provider); }

    async simulateTransaction(call: ContractCallArgs) {
        if (!this.handlers.simulateTransaction) throw new PsyError("UNSUPPORTED_OPERATION", "External signer does not support transaction simulation");
        return this.handlers.simulateTransaction(call, this.publicKey);
    }

    sendTransaction(call: ContractCallArgs) {
        return this.handlers.sendTransaction(call, this.publicKey);
    }

    async call(call: ContractCallArgs) {
        if (!this.handlers.call) throw new PsyError("UNSUPPORTED_OPERATION", "External signer does not support view calls");
        return this.handlers.call(call, this.publicKey);
    }
}
