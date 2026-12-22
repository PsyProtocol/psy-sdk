import type { DPNFunctionCircuitDefinition, PsyCompileResult, Wallet } from "@psy-protocol/psy-sdk";
import { PsyError, type Felt, type WaitOptions, type IContractRunner } from "@psy-protocol/psy-sdk/rpc";
import { isAbi, type AbiInput } from "../types/abi-format";
import { Contract, type ContractOptions } from "./contract";
import { Interface } from "./interface";

export type DeploymentRunner = IContractRunner & Pick<Wallet, "getDeployTransaction" | "deployContract">;

export class ContractFactory {
    readonly interface: Interface;

    constructor(
        readonly abi: AbiInput,
        readonly definitions: DPNFunctionCircuitDefinition[],
        readonly runner: DeploymentRunner,
    ) {
        if (!isAbi(abi) || !Array.isArray(definitions) || !definitions.length) {
            throw new PsyError("INVALID_ARGUMENT", "Deployment requires an ABI and compiled circuits");
        }
        this.interface = new Interface(abi);
    }

    static fromCompileResult(result: PsyCompileResult, runner: DeploymentRunner) {
        if (!result.success) throw new PsyError("INVALID_ARGUMENT", result.error || "Compilation failed");
        return new ContractFactory(result.abi, result.compile_results ?? [], runner);
    }

    connect(runner: DeploymentRunner) {
        return new ContractFactory(this.abi, this.definitions, runner);
    }

    attach(target: Felt, options?: ContractOptions) {
        return new Contract(target, this.interface, this.runner, options);
    }

    getDeployTransaction() {
        return this.runner.getDeployTransaction(this.definitions, this.abi);
    }

    async waitForDeployment(contentHash: string, options?: WaitOptions) {
        const { provider } = this.runner;
        if (!provider.waitForDeployment) throw new PsyError("UNSUPPORTED_OPERATION", "Provider cannot track deployments");
        return this.attach(await provider.waitForDeployment(contentHash, options));
    }

    /** The Coordinator acknowledges a content hash. Contract IDs are assigned later. */
    async deploy(signal?: AbortSignal) {
        const contentHash = await this.runner.deployContract(this.definitions, this.abi, signal);
        return { contentHash, waitForDeployment: (options?: WaitOptions) => this.waitForDeployment(contentHash, options) };
    }
}
