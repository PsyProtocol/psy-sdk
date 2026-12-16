import type { Felt } from "../core";
import type { ContractCallArgs } from "../local-prover-rpc";
import { JsonRpcProvider, type RpcOptions } from "../rpc/state";
import { contractCall, type IContractProvider } from "../rpc/runner";
import { WalletSession, type WalletNetwork, type WalletOptions } from "./session";
import { Wallet } from "./wallet";
import { broadcast, type ProvenTransaction } from "./transaction";

export class PsyProvider extends JsonRpcProvider implements IContractProvider {
    private readonly session: WalletSession;

    constructor(config: WalletNetwork, options: RpcOptions & WalletOptions = {}) {
        const session = new WalletSession(config, options);
        super(config, options);
        this.session = session;
    }

    get networkId() { return this.session.networkId; }
    getWalletServices() { return this.session.getServices(); }
    getAccount(publicKey: string) { return this.session.getAccount(publicKey); }
    getProver(publicKey: string) { return this.session.getProver(publicKey); }

    override destroy(): Promise<void> {
        super.destroy();
        return this.session.destroy();
    }

    getSigner(publicKey: string): Wallet {
        return Wallet.fromPublicKey(publicKey, this);
    }

    /** List local accounts without starting a prover or querying registration. */
    async listAccounts(): Promise<Wallet[]> {
        return (await this.session.publicKeys()).map(key => this.getSigner(key));
    }

    async sendTransaction(contractId: Felt, method: string, args: Array<Felt | string>, publicKey: string) {
        return this.getSigner(publicKey).sendTransaction(contractCall(contractId, method, args));
    }

    broadcastTransaction(tx: ProvenTransaction) {
        return broadcast(this, tx);
    }

    async simulateTransaction(call: ContractCallArgs, publicKey: string) {
        return this.getSigner(publicKey).simulateTransaction(call);
    }

    async callViewFunction(contractId: Felt, method: string, args: Array<Felt | string>, publicKey: string) {
        return this.getSigner(publicKey.trim()).call(contractCall(contractId, method, args));
    }
}
