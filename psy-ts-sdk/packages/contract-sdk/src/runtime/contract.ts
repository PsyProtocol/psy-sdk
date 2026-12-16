import { Interface } from "./interface";
import type { AbiInput } from "../types/abi-format";
import { BaseContract, ContractRunner } from "./base-contract";
import type { Felt } from "./types";

export interface ContractOptions {
    checkpointId?: Felt;
    userId?: Felt;
    contractName?: string;
}

export class Contract extends BaseContract<Contract> {
    constructor(
        target: Felt,
        abi: AbiInput | Interface,
        runner: ContractRunner,
        opts: ContractOptions = {}
    ) {
        super(target, abi instanceof Interface ? abi : new Interface(abi), runner, opts.checkpointId, opts.userId);

        return new Proxy(this, {
            get(target, prop, receiver) {
                if (typeof prop !== "string" || prop in target || prop === "then")
                    return Reflect.get(target, prop, receiver);
                const read = target.stateReaders.get(prop);
                if (read) return read();
                if (target.interface.hasFunction(prop)) return target.getFunction(prop);
            },
        });
    }

    protected rebind(target: Felt, runner: ContractRunner, checkpointId?: Felt): Contract {
        return new Contract(target, this.interface, runner, { userId: this.userId, checkpointId });
    }
}
