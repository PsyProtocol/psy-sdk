import { isError, PsyError, type Felt } from "../core";
import { sleep, withDeadline } from "./retry";
import { PsyJSON } from "../utils/json";
import { checkpoint, waitOptions, type WaitOptions } from "./transaction";

export interface ContractEvent {
    id: Felt;
    checkpoint_id: Felt;
    realm_id: Felt;
    user_id: Felt;
    contract_id: Felt;
    method_id: Felt;
    event_index: Felt;
    topic1: Felt | null;
    topic2: Felt | null;
    topic3: Felt | null;
    data: unknown;
}

export interface EventFilter {
    contractId: Felt;
    methodId?: Felt;
    userId?: Felt;
    realmId?: Felt;
    topic1?: Felt;
    topic2?: Felt;
    topic3?: Felt;
}

export interface IndexedTransaction {
    content_hash: string;
    tx_type: string;
    status: "pending" | "included";
    included_checkpoint_id: Felt | null;
    owner_user_id: Felt | null;
    result: unknown;
}

const fields = {
    contractId: "contract_ids", methodId: "method_ids", userId: "user_ids",
    realmId: "realm_ids", topic1: "topic1", topic2: "topic2", topic3: "topic3",
} as const;

export class PsyServices {
    constructor(private readonly url: string, private readonly lifetime?: AbortSignal) {}

    private async read<T>(path: string, signal?: AbortSignal): Promise<T> {
        return withDeadline(30000, signal, async child => {
            const response = await fetch(this.url.replace(/\/$/, "") + "/api/v1/" + path, { signal: child })
                .catch(cause => { throw new PsyError("NETWORK_ERROR", "Psy Services request failed", cause); });
            if (response.status === 404 && path.startsWith("transaction/hash/")) {
                throw new PsyError("TRANSACTION_NOT_FOUND", "Transaction not indexed");
            }
            if (!response.ok) throw new PsyError("RPC_ERROR", `Psy Services HTTP ${response.status}`);
            let body;
            try { body = PsyJSON.parse(await response.text()); }
            catch (cause) { throw new PsyError("BAD_DATA", "Invalid Psy Services response", cause); }
            if (!body?.success || !body.data) throw new PsyError("RPC_ERROR", "Psy Services request failed");
            return body.data;
        }, this.lifetime);
    }

    async getTransaction(hash: string, signal?: AbortSignal) {
        if (typeof hash !== "string" || !/^(0x)?[0-9a-f]{64}$/i.test(hash)) throw new PsyError("INVALID_ARGUMENT", "Invalid content hash");
        const key = hash.replace(/^0x/i, "").toLowerCase();
        const tx = await this.read<IndexedTransaction>("transaction/hash/" + key, signal);
        if (tx.content_hash !== key) throw new PsyError("TRANSACTION_MISMATCH", "Unexpected transaction content hash");
        if (tx.status !== "pending" && tx.status !== "included") throw new PsyError("BAD_DATA", "Unknown transaction status");
        return tx;
    }

    async waitForDeployment(hash: string, options?: WaitOptions) {
        const { timeoutMs, pollIntervalMs, signal } = waitOptions(options);
        return withDeadline(timeoutMs, signal, async child => {
            for (;;) {
                const tx = await this.getTransaction(hash, child).catch(error => {
                    if (!isError(error, "TRANSACTION_NOT_FOUND")) throw error;
                });
                if (tx && tx.tx_type !== "DeployContract") {
                    throw new PsyError("TRANSACTION_MISMATCH", "Expected a deployment");
                }
                if (tx?.status === "included") {
                    const id = (tx.result as { contract_id?: Felt } | null)?.contract_id;
                    if (id == null || tx.included_checkpoint_id == null) throw new PsyError("BAD_DATA", "Incomplete deployment record");
                    return checkpoint(id);
                }
                await sleep(pollIntervalMs, child);
            }
        }, this.lifetime);
    }

    async queryFilter(filter: EventFilter, from: Felt, to: Felt, signal?: AbortSignal) {
        const start = checkpoint(from), end = checkpoint(to);
        if (start > end || filter.contractId == null) throw new PsyError("INVALID_ARGUMENT", "Invalid event range or contract");
        const params = new URLSearchParams({ from_checkpoint: String(start), to_checkpoint: String(end), limit: "1000" });
        for (const key of Object.keys(fields) as (keyof EventFilter)[]) {
            const value = filter[key];
            if (value == null) continue;
            if (checkpoint(value) > 0xffffffffffffffffn) throw new PsyError("INVALID_ARGUMENT", "Event filter exceeds u64");
            params.set(fields[key], String(value));
        }
        const result: ContractEvent[] = [];
        for (;;) {
            params.set("offset", String(result.length));
            const { events } = await this.read<{ events: ContractEvent[] }>("events?" + params, signal);
            if (!Array.isArray(events) || events.some(event => event?.contract_id == null || event.checkpoint_id == null ||
                String(event.contract_id) !== String(filter.contractId) || event.checkpoint_id < start || event.checkpoint_id > end)) {
                throw new PsyError("BAD_DATA", "Unexpected contract events");
            }
            result.push(...events);
            // The service caps total, so page until the first short response.
            if (events.length < 1000) return result;
        }
    }

    async *watchEvents(filter: EventFilter, from: Felt, interval: number, signal: AbortSignal) {
        const start = checkpoint(from);
        let next = start;
        let replay = start;
        let sweepEnd = start - 1n;
        const delivered = new Set<string>();
        while (!signal.aborted) {
            // Realm events may arrive after the Coordinator tip. Revisit the watched range.
            const latest = await this.read<{ checkpoint_id: Felt }>("checkpoint/latest", signal);
            const tip = checkpoint(latest.checkpoint_id);
            // New checkpoints take priority over backfill. Rotate through older
            // ranges so events arriving arbitrarily late are eventually seen.
            const ranges: [bigint, bigint][] = [];
            if (replay > sweepEnd) {
                replay = start;
                sweepEnd = tip;
            }
            if (next <= tip) {
                const first = next > tip - 999n ? next : tip - 999n;
                ranges.push([first, tip]);
                next = tip + 1n;
            }
            if (replay <= sweepEnd) {
                const end = replay + 999n < sweepEnd ? replay + 999n : sweepEnd;
                const freshStart = ranges[0]?.[0] ?? end + 1n;
                if (replay < freshStart) ranges.push([replay, end < freshStart ? end : freshStart - 1n]);
                replay = end + 1n;
            }
            for (const [from, end] of ranges) {
                for (const event of await this.queryFilter(filter, from, end, signal)) {
                    if (signal.aborted) return;
                    const id = String(event.id);
                    if (delivered.has(id)) continue;
                    delivered.add(id);
                    yield event;
                }
            }
            await sleep(interval, signal);
        }
    }
}
