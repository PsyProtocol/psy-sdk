import { RemoteProver } from "./remote";
import { PsyJSON } from "../utils/json";

test("remote jobs preserve integer words in the trace and reject malformed output", async () => {
    const result = JSON.stringify({ type: "cfc_step", data: { step_index: 0, proof_bytes: [[1], [2]], meta: {}, baton: {} } });
    const sendRequest = jest.fn(async () => ({ statusCode: 200, body: JSON.stringify({ result }) }));
    const prover = new RemoteProver("https://example.invalid", { sendRequest });
    const trace = { checkpoint_id: 9007199254740993n };
    await expect(prover.proveCfcJobWithScheduleStep("pk", trace as never, "schedule", 0)).resolves.toBe(result);
    expect(sendRequest).toHaveBeenCalledWith(expect.objectContaining({
        body: PsyJSON.stringify({ method: "prove_cfc_job_with_schedule_step_json",
            params: ["pk", '{"checkpoint_id":9007199254740993}', "schedule", 0], id: "1", jsonrpc: "2.0" }),
    }));
    sendRequest.mockResolvedValueOnce({ statusCode: 200, body: '{"result":null}' });
    await expect(prover.proveExternalProofJob("trace", 1)).rejects.toThrow("Invalid proof job");
});

test("remote output must match the requested job and step before aggregation", async () => {
    const output = { type: "external_proof", data: { step_index: 2, proof: [0, 255] } };
    const sendRequest = jest.fn(async () => ({
        statusCode: 200, body: JSON.stringify({ result: JSON.stringify(output) }),
    }));
    const prover = new RemoteProver("https://example.invalid", { sendRequest });
    await expect(prover.proveExternalProofJob("trace", 2)).resolves.toBe(JSON.stringify(output));
    await expect(prover.proveExternalProofJob("trace", 1)).rejects.toThrow("Invalid proof job");
    await expect(prover.proveCfcJobWithScheduleStep("pk", "trace", "schedule", 2)).rejects.toThrow("Invalid proof job");
    output.data.proof = [256];
    await expect(prover.proveExternalProofJob("trace", 2)).rejects.toThrow("Invalid proof job");
    await expect(prover.proveExternalProofJob("trace", -1)).rejects.toThrow("u32");
    expect(sendRequest).toHaveBeenCalledTimes(4);
});

test("schedule and UPS start are opt-in and validate the native wire format", async () => {
    const schedule = '{"seeds":[],"final_meta":{"value":9007199254740993},"final_baton":{}}';
    const ups = JSON.stringify({ type: "ups_start", data: {
        proof: [1], meta: {}, baton: {}, current_header: {}, previous_header: {},
    } });
    const sendRequest = jest.fn(async () => ({ statusCode: 200, body: JSON.stringify({ result: schedule }) }));
    const basic = new RemoteProver("https://example.invalid", { sendRequest });
    expect(basic.prepareTraceProofSchedule).toBeUndefined();
    expect(basic.proveUpsStartJob).toBeUndefined();
    const remote = new RemoteProver("https://example.invalid", { sendRequest }, { schedule: true, upsStart: true });
    await expect(remote.prepareTraceProofSchedule!("trace")).resolves.toBe(schedule);
    await expect(remote.proveUpsStartJob!("pk", "trace")).rejects.toMatchObject({ code: "PROVER_ERROR" });
    sendRequest.mockResolvedValue({ statusCode: 200, body: JSON.stringify({ result: ups }) });
    await expect(remote.proveUpsStartJob!("pk", "trace")).resolves.toBe(ups);
    expect(sendRequest).toHaveBeenLastCalledWith(expect.objectContaining({
        body: JSON.stringify({ method: "prove_ups_start_job_json", params: ["pk", "trace"], id: "3", jsonrpc: "2.0" }),
    }));
    await expect(remote.prepareTraceProofSchedule!("trace")).rejects.toMatchObject({ code: "PROVER_ERROR" });
});
