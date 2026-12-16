import { PsyProvider, Wallet, type TransactionResponse } from "@psy-protocol/psy-sdk";
import { networkConfig } from "../config";

interface Token {
    readonly balance: Promise<number | bigint>;
    readonly mint: { send(amount: bigint): Promise<TransactionResponse> };
    updateCheckpoint(checkpointId: bigint): void;
}

export async function runTokenDemo(create: (runner: PsyProvider | Wallet, userId: bigint) => Token) {
    const provider = new PsyProvider(networkConfig);
    try {
        const amount = process.env.PSY_MINT_AMOUNT;
        if (amount === undefined) {
            const userId = BigInt(process.env.PSY_USER_ID ?? "0");
            console.log("Balance", await create(provider, userId).balance);
            return;
        }

        const key = process.env.PSY_PRIVATE_KEY;
        if (!key || !/^[1-9][0-9]*$/.test(amount)) {
            throw new Error("Minting requires PSY_PRIVATE_KEY and a positive PSY_MINT_AMOUNT");
        }
        const wallet = await Wallet.fromPrivateKey(key, provider);
        const userId = BigInt(await wallet.getUserId());
        const token = create(wallet, userId);
        console.log("Balance before mint", await token.balance);
        const tx = await token.mint.send(BigInt(amount));
        console.log("Submitted", tx.hash, tx.userId, tx.fromCheckpoint);
        const receipt = await tx.wait();
        token.updateCheckpoint(receipt.checkpointId);
        console.log("Balance at checkpoint", receipt.checkpointId, await token.balance);
    } finally {
        await provider.destroy();
    }
}
