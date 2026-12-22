export function traceFixture(key: string, userId: number) {
    const hash = "ab".repeat(32);
    const other = "01".repeat(32);
    const trace = {
        pk_hash: key, user_id: String(userId), tx_hash: other,
        trace: { encoding: "json", payload: JSON.stringify({ finalization: {
            submit_end_cap_input: { core: { new_user_leaf: { balance: "9007199254740993" }, state_transition: { end_user_leaf_hash: hash } } },
        } }) },
    };
    const prover = {
        addUser: jest.fn(async () => key),
        generateTxTrace: jest.fn(async (_key: string, _calls: unknown) => trace),
        proveZkSignJob: jest.fn(async () => JSON.stringify({ type: "zk_sign", data: { proof: [1] } })),
        prepareTraceProofSchedule: jest.fn(async () => "schedule"),
        getTraceProofJobStepIndices: async () => ({ cfc_step_indices: [2], external_step_indices: [1] }),
        proveUpsStartJob: async () => "ups",
        proveCfcJobWithScheduleStep: async () => "cfc",
        proveExternalProofJob: async () => "external",
        proveEndcapJobFromOutputJsons: jest.fn(async () => JSON.stringify({ type: "end_cap", data: { tx_hash: other, proof: [1] } })),
        submitEndcapJob: jest.fn(async () => JSON.stringify({ type: "submit", data: { tx_hash: other } })),
    };
    return { prover, trace, hash };
}
