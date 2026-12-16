import { basicUsageExample } from "./examples/basic-usage";

if (require.main === module) {
    basicUsageExample().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
