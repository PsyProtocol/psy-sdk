import { PsyError } from "../core/errors";
import { FetchHTTPClient, type IHTTPClient } from "../http";
import { sendRpc } from "../rpc/transport";
import { PsyJSON } from "../utils/json";
import type { IPsyUserProverProvider, GeneratedTxTraceJson } from "./types";

type Trace = string | GeneratedTxTraceJson;
type ExtraJobs = Pick<IPsyUserProverProvider, "prepareTraceProofSchedule" | "proveUpsStartJob">;
export type RemoteProofJobs = Pick<IPsyUserProverProvider, "proveCfcJobWithScheduleStep" | "proveExternalProofJob">
    & Partial<ExtraJobs>;

const methods = {
    schedule: "prepare_trace_proof_schedule_json",
    ups_start: "prove_ups_start_job_json",
    cfc_step: "prove_cfc_job_with_schedule_step_json",
    external_proof: "prove_external_proof_job_json",
};

/** Only explicitly enabled jobs are delegated. Signatures, aggregation and submission stay local. */
export class RemoteProver implements RemoteProofJobs {
    private id = 0;
    readonly prepareTraceProofSchedule?: (trace: Trace, signal?: AbortSignal) => Promise<string>;
    readonly proveUpsStartJob?: (key: string, trace: Trace, signal?: AbortSignal) => Promise<string>;

    constructor(
        private readonly url: string,
        private readonly client: IHTTPClient = new FetchHTTPClient(),
        options: { schedule?: boolean; upsStart?: boolean } = {},
    ) {
        if (options.schedule) this.prepareTraceProofSchedule = (trace, signal) =>
            this.job("schedule", [serialize(trace)], signal);
        if (options.upsStart) this.proveUpsStartJob = (key, trace, signal) =>
            this.job("ups_start", [key, serialize(trace)], signal);
    }

    private async job(type: keyof typeof methods, params: string[], signal?: AbortSignal, step?: number): Promise<string> {
        if ((type === "cfc_step" || type === "external_proof") &&
            (step === undefined || !Number.isInteger(step) || step < 0 || step > 0xffffffff)) {
            throw new PsyError("INVALID_ARGUMENT", "Expected a u32 proof step");
        }
        const method = methods[type];
        const result = await sendRpc<unknown>(this.client, this.url, {
            method, params: step === undefined ? params : [...params, step], id: String(++this.id), jsonrpc: "2.0",
        }, { signal });
        // Preserve the original JSON string, including large field elements, for aggregation.
        const invalid = new PsyError("PROVER_ERROR", `Invalid proof job response for ${method}${step === undefined ? "" : " step " + step}`);
        if (typeof result !== "string") throw invalid;
        let output;
        try { output = JSON.parse(result); } catch { throw invalid; }
        if (type === "schedule") {
            if (!Array.isArray(output?.seeds) || output.final_meta == null || output.final_baton == null) throw invalid;
            return result;
        }
        const data = output?.data;
        if (output?.type !== type || !data || data.step_index !== step) throw invalid;
        if (type === "cfc_step") {
            if (!Array.isArray(data.proof_bytes) || data.proof_bytes.length !== 2 ||
                !data.proof_bytes.every(isBytes) || data.meta == null || data.baton == null) throw invalid;
        } else if (!isBytes(data.proof)) throw invalid;
        if (type === "ups_start" && (data.meta == null || data.baton == null ||
            data.current_header == null || data.previous_header == null)) throw invalid;
        return result;
    }

    proveCfcJobWithScheduleStep(publicKey: string, trace: Trace, schedule: string, step: number, signal?: AbortSignal) {
        return this.job("cfc_step", [publicKey, serialize(trace), schedule], signal, step);
    }

    proveExternalProofJob(trace: Trace, step: number, signal?: AbortSignal) {
        return this.job("external_proof", [serialize(trace)], signal, step);
    }
}

function isBytes(value: unknown): boolean {
    return Array.isArray(value) && value.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255);
}

function serialize(trace: Trace): string {
    return typeof trace === "string" ? trace : PsyJSON.stringify(trace);
}
