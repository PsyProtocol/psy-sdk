import { Contract, type AbiInput, type ContractMethod } from "../../../src";
import abi from "../../../abi/contract.abi.json";
import { runTokenDemo } from "../providers";

type Token = Contract & {
    readonly balance: Promise<number | bigint>;
    readonly mint: ContractMethod<[bigint], void, unknown>;
};

export function basicUsageDynamicExample() {
    return runTokenDemo((runner, userId) => new Contract(0, abi as AbiInput, runner, { userId }) as Token);
}

if (require.main === module) {
    basicUsageDynamicExample().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
