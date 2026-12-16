import { PsyError } from "../core/errors";
import type { GeneratedTxTraceJson } from "../local-prover-rpc/types";
import { submitTransaction, leafHash, type TransactionResponse } from "../rpc/transaction";
import { PsyJSON } from "../utils/json";
import type { PsyProvider } from "./provider";

export interface PreparedTransaction {
    readonly publicKey: string;
    readonly userId: bigint;
    readonly envelope: string;
    readonly traceHash: string;
    readonly hash: string;
}

export interface SignedTransaction extends PreparedTransaction {
    readonly signatureOutput: string;
}

export interface ProvenTransaction extends SignedTransaction {
    readonly endcap: string;
}

// Only sign a snapshot prepared locally for this provider. Serialized traces use the low-level API.
interface Context {
    provider: PsyProvider;
    submission?: Promise<TransactionResponse>;
}
const contexts = new WeakMap<PreparedTransaction, Context>();

export function bindTransaction<T extends PreparedTransaction>(context: Context, tx: T): T {
    contexts.set(tx, context);
    return Object.freeze(tx);
}

export function checkTransaction(provider: PsyProvider, tx: PreparedTransaction, key?: string) {
    const context = contexts.get(tx);
    if (context?.provider !== provider || (key !== undefined && tx.publicKey !== key)) {
        throw new PsyError("TRANSACTION_MISMATCH", "Transaction belongs to another provider or signer");
    }
    return context;
}

export function prepareTrace(provider: PsyProvider, publicKey: string, trace: GeneratedTxTraceJson) {
    if (trace.pk_hash !== publicKey || !/^\d+$/.test(trace.user_id)) throw new PsyError("TRANSACTION_MISMATCH", "Invalid trace identity");
    if (trace.trace?.encoding !== "json") throw new PsyError("BAD_DATA", "Expected a JSON transaction trace");
    let payload;
    try { payload = PsyJSON.parse(trace.trace.payload); }
    catch (cause) { throw new PsyError("BAD_DATA", "Malformed transaction trace", cause); }
    const core = payload?.finalization?.submit_end_cap_input?.core;
    return bindTransaction({ provider }, {
        publicKey, userId: BigInt(trace.user_id), envelope: PsyJSON.stringify(trace),
        traceHash: leafHash(trace.tx_hash), hash: leafHash(core?.state_transition?.end_user_leaf_hash),
    });
}

export async function broadcast(provider: PsyProvider, tx: ProvenTransaction) {
    const context = checkTransaction(provider, tx);
    if (!tx.endcap) throw new PsyError("INVALID_ARGUMENT", "Missing end-cap proof");
    const { prover } = await provider.getWalletServices();
    // Keep an ambiguous submission failure sticky. Preflight reads may safely be retried.
    if (context.submission) return context.submission;
    let started = false;
    context.submission = submitTransaction(provider, tx.userId, tx.hash, async () => {
        started = true;
        const output = await prover.submitEndcapJob(tx.envelope, tx.endcap);
        const result = JSON.parse(output);
        if (result?.type !== "submit" || leafHash(result.data?.tx_hash) !== tx.traceHash) {
            throw new PsyError("BAD_DATA", "Unexpected endcap submission response");
        }
    }, tx.traceHash).catch(error => {
        if (!started) context.submission = undefined;
        throw error;
    });
    return context.submission;
}
