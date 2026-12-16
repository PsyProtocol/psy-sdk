import { PsyError } from "../core/errors";
import type { IPsyUserProverProvider } from "./types";

/** Generate the signature and proof jobs, then aggregate their outputs into an endcap. */
export async function proveTraceJobs(
    prover: IPsyUserProverProvider, publicKey: string, envelope: string, traceHash: string,
    signatureOutput?: string,
) {
    const [scheduleJson, indices] = await Promise.all([
        prover.prepareTraceProofSchedule(envelope),
        prover.getTraceProofJobStepIndices(envelope),
    ]);
    const firstWaveOutputJsons = await Promise.all([
        signatureOutput ?? prover.proveZkSignJob(publicKey, envelope),
        prover.proveUpsStartJob(publicKey, envelope),
        ...indices.cfc_step_indices.map(step => prover.proveCfcJobWithScheduleStep(publicKey, envelope, scheduleJson, step)),
        ...indices.external_step_indices.map(step => prover.proveExternalProofJob(envelope, step)),
    ]);
    const endcapOutputJson = await prover.proveEndcapJobFromOutputJsons(publicKey, envelope, scheduleJson, firstWaveOutputJsons);
    if (typeof endcapOutputJson !== "string" || !/\S/.test(endcapOutputJson)) {
        throw new PsyError("PROVER_ERROR", "Missing end-cap proof");
    }
    let output;
    try { output = JSON.parse(endcapOutputJson); }
    catch (cause) { throw new PsyError("PROVER_ERROR", "Invalid end-cap JSON", cause); }
    const data = output?.data;
    if (output?.type !== "end_cap" || typeof data?.tx_hash !== "string" ||
        !/^(?:0x)?[a-f0-9]{64}$/i.test(data.tx_hash) ||
        typeof traceHash !== "string" ||
        data.tx_hash.replace(/^0x/i, "").toLowerCase() !== traceHash.replace(/^0x/i, "").toLowerCase() ||
        !Array.isArray(data.proof) || !data.proof.length ||
        !data.proof.every((byte: number) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
        throw new PsyError("PROVER_ERROR", "Invalid end-cap job output for this trace");
    }
    return { scheduleJson, firstWaveOutputJsons, endcapOutputJson };
}
