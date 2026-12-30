import { PsyError } from "../core/errors";
import { proveTraceJobs } from "../local-prover-rpc/jobs";
import { bindTransaction, checkTransaction, prepareTrace, type PreparedTransaction, type SignedTransaction, type ProvenTransaction } from "./transaction";
import type { TransactionResponse } from "../rpc/transaction";
import type { Felt } from "../core";
import type { PsyProvider } from "./provider";
import { ContractCallArgs, SignType, ClaimBatchItem, DPNFunctionCircuitDefinition, GeneratedTxTraceJson, ProvingStateBlobJson, ProvingProofBlobJson } from "../local-prover-rpc/types";
import type { WalletAccount } from "./accounts";
import { contractCallData, Signer } from "../rpc/runner";
import type { PsyUserLeaf } from "../types/PsyUserLeaf";
import { getPsyNetworkMagicForNetworkId, type NetworkId } from "../action/constants";
import type { IPsyCompleteUserInfo } from "./types";

/** A key can derive its public identity offline and import into a trusted provider later. */
export interface DetachedWallet {
    getPublicKey(): Promise<string>;
    connect(provider: PsyProvider): Promise<Wallet>;
}

/** One imported account. Key import is async and never registers an account on-chain. */
export class Wallet extends Signer {
    private constructor(
        publicKey: string,
        public readonly provider: PsyProvider,
    ) {
        super(publicKey, provider);
    }

    /** No local key or WASM is needed to construct a wallet and read its balance. */
    static override fromPublicKey(publicKey: string, provider: PsyProvider): Wallet {
        return new Wallet(publicKey, provider);
    }

    static async fromSigner(account: WalletAccount, provider: PsyProvider): Promise<Wallet> {
        return Wallet.fromPublicKey(await account.getPublicKeyHex(), provider);
    }

    private getProver() {
        return this.provider.getProver(this.publicKey);
    }

    static fromPrivateKey(privateKey: string, provider?: undefined, signType?: SignType, fingerprintOrVersion?: string | number): Promise<DetachedWallet>;
    static fromPrivateKey(privateKey: string, provider: PsyProvider, signType?: SignType, fingerprintOrVersion?: string | number): Promise<Wallet>;
    static async fromPrivateKey(
        privateKey: string,
        provider?: PsyProvider,
        signType: SignType = SignType.ZKSign,
        fingerprintOrVersion?: string | number
    ): Promise<Wallet | DetachedWallet> {
        if (!provider) {
            return Object.freeze({
                async getPublicKey() {
                    const { derivePublicKey } = await import("../local-web-prover/identity");
                    return derivePublicKey(privateKey, signType, fingerprintOrVersion);
                },
                connect: (target: PsyProvider) => Wallet.fromPrivateKey(privateKey, target, signType, fingerprintOrVersion),
            });
        }
        const { accounts } = await provider.getWalletServices();
        if (!accounts.importPrivateKey) throw new PsyError("UNSUPPORTED_OPERATION", "This provider does not support private key import");
        const account = await accounts.importPrivateKey(privateKey, signType, fingerprintOrVersion);
        return Wallet.fromSigner(account, provider);
    }

    override connect(provider: PsyProvider): Wallet {
        // Resolve the identity again on a new network without copying private keys.
        return Wallet.fromPublicKey(this.publicKey, provider);
    }

    get networkId() { return this.provider.networkId; }

    async getUserLeaf(checkpointId?: Felt) {
        const userId = await this.getUserId();
        const realm = this.provider.getRealmForUser(userId);
        const cp = checkpointId ?? (await realm.getLatestBlockState()).checkpoint_id;
        return realm.getUserLeafData(cp, userId);
    }

    async getUserInfo(checkpointId?: Felt): Promise<IPsyCompleteUserInfo> {
        const { networkId } = this;
        if (!networkId) throw new PsyError("INVALID_ARGUMENT", "Provide networkId or a network config with a recognized magic");
        const user = await this.getUserLeaf(checkpointId);
        return userInfo(user, this.publicKey, networkId);
    }

    toJSON() {
        return { publicKey: this.publicKey, networkId: this.networkId };
    }

    async getBalance(checkpointId?: Felt): Promise<bigint> {
        return this.provider.getBalance(await this.getUserId(), checkpointId);
    }

    override async call(request: ContractCallArgs) {
        if (!this.publicKey) throw new PsyError("INVALID_ARGUMENT", `Cannot call view function "${request.method_name}": a wallet public key is required`);
        const prover = await this.getProver();
        const response = await prover.callView(this.publicKey, { contract_calls: [request] });
        const [result] = response.contract_calls;
        if (!result || result.method_name !== request.method_name || BigInt(result.contract_id) !== BigInt(request.contract_id)) {
            throw new PsyError("BAD_DATA", `Missing or mismatched view result for ${request.method_name}`);
        }
        return result.outputs;
    }

    override async simulateTransaction(request: ContractCallArgs) {
        const prover = await this.getProver();
        return prover.simulateContractCall(this.publicKey, contractCallData(request));
    }

    override async sendTransaction(call: ContractCallArgs | ContractCallArgs[]): Promise<TransactionResponse> {
        const prepared = await this.prepareTransaction(call);
        const signed = await this.signTransaction(prepared);
        return this.provider.broadcastTransaction(await this.proveTransaction(signed));
    }

    async prepareTransaction(calls: ContractCallArgs | ContractCallArgs[]): Promise<PreparedTransaction> {
        return prepareTrace(this.provider, this.publicKey, await this.generateTxTrace(calls));
    }

    async signTransaction(tx: PreparedTransaction): Promise<SignedTransaction> {
        checkTransaction(this.provider, tx, this.publicKey);
        const prover = await this.getProver();
        return this.attachSignature(tx, await prover.proveZkSignJob(this.publicKey, tx.envelope));
    }

    /** Attach the JSON output of a ZkSign proof job for this prepared trace. */
    attachSignature(tx: PreparedTransaction, signatureOutput: string): SignedTransaction {
        const context = checkTransaction(this.provider, tx, this.publicKey);
        if ("endcap" in tx) throw new PsyError("INVALID_ARGUMENT", "Attach signatures to the original prepared transaction");
        let output;
        try { output = JSON.parse(signatureOutput); }
        catch (cause) { throw new PsyError("BAD_DATA", "Invalid signature proof JSON", cause); }
        const proof = output?.data?.proof;
        if (output?.type !== "zk_sign" || !Array.isArray(proof) || !proof.length ||
            !proof.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
            throw new PsyError("BAD_DATA", "Invalid ZkSign job output");
        }
        return bindTransaction(context, { ...tx, signatureOutput });
    }

    async proveTransaction(tx: SignedTransaction): Promise<ProvenTransaction> {
        const context = checkTransaction(this.provider, tx, this.publicKey);
        if (!tx.signatureOutput) throw new PsyError("INVALID_ARGUMENT", "Missing signature proof");
        const result = await proveTraceJobs(await this.getProver(), this.publicKey, tx.envelope, tx.traceHash, tx.signatureOutput);
        return bindTransaction(context, { ...tx, endcap: result.endcapOutputJson });
    }

    async execContractCallWithTrace(calls: ContractCallArgs | ContractCallArgs[]) {
        return (await this.getProver()).execContractCallWithTrace(this.publicKey, contractCallData(calls));
    }

    async generateTxTrace(calls: ContractCallArgs | ContractCallArgs[]) {
        return (await this.getProver()).generateTxTrace(this.publicKey, contractCallData(calls));
    }

    async claimBatch(claims: ClaimBatchItem[]) {
        return (await this.getProver()).claimBatch(this.publicKey, claims);
    }

    async generateBatchClaimTxTrace(claims: ClaimBatchItem[]) {
        return (await this.getProver()).generateBatchClaimTxTrace(this.publicKey, claims);
    }

    async proveTxTraceStep(envelope: string | GeneratedTxTraceJson, state?: ProvingStateBlobJson, proofs?: ProvingProofBlobJson[]) {
        return (await this.getProver()).proveTraceStep(this.publicKey, envelope, state, proofs);
    }

    async proveTxTraceConcurrent(envelope: string | GeneratedTxTraceJson) {
        return (await this.getProver()).proveTraceJobsConcurrent(this.publicKey, envelope);
    }

    async getDeployTransaction(definitions: DPNFunctionCircuitDefinition[], abi: unknown) {
        if (!definitions.length || abi == null) throw new PsyError("INVALID_ARGUMENT", "Deployment requires circuits and ABI");
        const id = await this.getUserId();
        return (await this.getProver()).getDeployContractCmd(BigInt(id), definitions, abi, this.publicKey);
    }

    async deployContract(definitions: DPNFunctionCircuitDefinition[], abi: unknown, signal?: AbortSignal) {
        if (signal?.aborted) throw signal.reason;
        const command = await this.getDeployTransaction(definitions, abi);
        return this.provider.coordinatorEdgeRpcProvider.deployContract(command, signal);
    }
}

export function userInfo(user: PsyUserLeaf, publicKey: string, networkId: NetworkId): IPsyCompleteUserInfo {
    return {
        networkId,
        l2NetworkMagic: getPsyNetworkMagicForNetworkId(networkId),
        nonce: user.nonce.toString(10),
        balance: user.balance,
        userId: user.user_id,
        publicKeyHex: publicKey,
    };
}
