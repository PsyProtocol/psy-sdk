import type { JsonRpcProvider } from "./state";
import { reverseHexBytes } from "../utils/felt";
import { isError, PsyError } from "../core/errors";
import type { Felt } from "../core";
import type { IRealmEdgeRpcProvider } from "../realm-edge-rpc";
import { sleep, withDeadline } from "./retry";

/** Internal hook shared by Realm and indexed transaction waits. */
export const transactionWaitSignal = Symbol("transactionWaitSignal");

export interface WaitOptions {
    timeoutMs?: number;
    pollIntervalMs?: number;
    signal?: AbortSignal;
}

export interface TransactionWaitOptions extends WaitOptions {
    /** Allow a same-checkpoint fee credit after the submitted end cap. */
    allowBalanceCredit?: boolean;
}
export interface TransactionReceipt {
    readonly hash: string;
    readonly userId: Felt;
    readonly checkpointId: bigint;
    /** Final Realm leaf when a subsequent fee credit changed the submitted leaf. */
    readonly observedLeafHash?: string;
}

export interface TransactionResponse {
    readonly hash: string;
    readonly userId: Felt;
    readonly traceHash?: string;
    readonly fromCheckpoint: bigint;
    wait(options?: TransactionWaitOptions): Promise<TransactionReceipt>;
}

export function checkpoint(value: Felt): bigint {
    if ((typeof value !== "number" && typeof value !== "bigint") || value < 0 || (typeof value === "number" && !Number.isSafeInteger(value))) {
        throw new PsyError("INVALID_ARGUMENT", "Invalid checkpoint ID");
    }
    return BigInt(value);
}

export function leafHash(hash: string): string {
    if (typeof hash !== "string" || !/^(?:0x)?[a-f0-9]{64}$/i.test(hash)) throw new PsyError("INVALID_ARGUMENT", "Invalid end-user leaf hash");
    return hash.replace(/^0x/i, "").toLowerCase();
}

export function waitOptions({ timeoutMs = 120000, pollIntervalMs = 1000, signal }: WaitOptions = {}) {
    if (![timeoutMs, pollIntervalMs].every(ms => Number.isSafeInteger(ms) && ms > 0 && ms <= 2147483647)) {
        throw new PsyError("INVALID_ARGUMENT", "Expected a positive timeout and polling interval in milliseconds");
    }
    return { timeoutMs, pollIntervalMs, signal };
}

export async function waitForLeaf(
    realm: IRealmEdgeRpcProvider, userId: Felt, hash: string, fromCheckpoint: Felt,
    options?: TransactionWaitOptions, lifetime?: AbortSignal
): Promise<TransactionReceipt> {
    const { timeoutMs, pollIntervalMs, signal } = waitOptions(options);
    const expected = leafHash(hash);
    let next = checkpoint(fromCheckpoint);
    let previous: string | undefined;
    return withDeadline(timeoutMs, signal, async child => {
        for (;;) {
            const latest = checkpoint((await realm.getLatestBlockState(child)).checkpoint_id);
            // A later transaction can replace the same user's leaf before our next poll.
            while (next <= latest) {
                if (child.aborted) throw child.reason;
                const actual = leafHash(await realm.getUserTreeLeafHash(next, userId, child));
                if (actual === expected) return { hash, userId, checkpointId: next };
                if (options?.allowBalanceCredit && previous && previous !== actual) {
                    const { matchesBeforeCredit } = await import("./credit");
                    if (await matchesBeforeCredit(realm, userId, next, previous, actual, expected, child)) {
                        return { hash, userId, checkpointId: next, observedLeafHash: actual };
                    }
                }
                previous = actual;
                next++;
            }
            await sleep(pollIntervalMs, child);
        }
    }, lifetime);
}

function waitForSubmission(provider: JsonRpcProvider, userId: Felt, hash: string, fromCheckpoint: bigint,
    traceHash: string | undefined, options: TransactionWaitOptions): Promise<TransactionReceipt> {
    const indexer = provider.indexerProvider;
    if (!indexer || traceHash === undefined || options.allowBalanceCredit === false) {
        return provider.waitForTransaction(userId, hash, fromCheckpoint, options);
    }
    const start = checkpoint(fromCheckpoint);
    const owner = checkpoint(userId);
    // The trace uses QHashOut display order; services indexes its little-endian bytes.
    const contentHash = reverseHexBytes(leafHash(traceHash));
    const { timeoutMs, pollIntervalMs, signal } = waitOptions(options);
    return withDeadline(timeoutMs, signal, async child => {
        const indexedReceipt = async () => {
            for (;;) {
                const tx = await indexer.getTransaction(contentHash, child).catch(error => {
                    if (child.aborted) throw child.reason;
                    if (!isError(error, "TRANSACTION_NOT_FOUND") && !isError(error, "NETWORK_ERROR") &&
                        !isError(error, "TIMEOUT") && !isError(error, "RPC_ERROR")) throw error;
                });
                if (tx?.status === "included") {
                    if (tx.tx_type !== "UserEndcap" || tx.owner_user_id == null || checkpoint(tx.owner_user_id) !== owner ||
                        tx.included_checkpoint_id == null || checkpoint(tx.included_checkpoint_id) < start) {
                        throw new PsyError("TRANSACTION_MISMATCH", "Unexpected indexed endcap");
                    }
                    return { userId, hash, checkpointId: checkpoint(tx.included_checkpoint_id) };
                }
                await sleep(pollIntervalMs, child);
            }
        };
        return Promise.any([
            provider.waitForTransaction(userId, hash, fromCheckpoint, { ...options, signal: child }),
            indexedReceipt(),
        ]);
    }, provider[transactionWaitSignal]);
}

export async function submitTransaction(
    provider: JsonRpcProvider, userId: Felt, hash: string, submit: () => Promise<void>, traceHash?: string,
): Promise<TransactionResponse> {
    const realm = provider.getRealmForUser(userId);
    const fromCheckpoint = checkpoint((await realm.getLatestBlockState()).checkpoint_id);
    const response: TransactionResponse = Object.freeze({
        hash, userId, fromCheckpoint, traceHash,
        wait: (options?: TransactionWaitOptions) => waitForSubmission(provider, userId, hash, fromCheckpoint,
            traceHash, { allowBalanceCredit: true, ...options }),
    });
    try {
        await submit();
    } catch (cause) {
        if (isError(cause, "TRANSACTION_REJECTED")) throw cause;
        throw new PsyError("SUBMISSION_UNKNOWN", "Submission could not be confirmed. Check inclusion before retrying",
            cause, response);
    }
    return response;
}
