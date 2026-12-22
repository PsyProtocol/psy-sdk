import { PsyTokenContract } from "../../../generated";
import { runTokenDemo } from "../providers";

export function basicUsageExample() {
    return runTokenDemo((runner, userId) => new PsyTokenContract(0, runner, { userId }));
}

if (require.main === module) {
    basicUsageExample().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
