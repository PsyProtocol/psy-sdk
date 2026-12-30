import { PsyWasmConstantsProvider, PsyWasmWebProverProvider } from "./provider";
import { preloadProver } from "./init";
import { WasmConstants, WasmRpcServer } from "./psy_prover";

const LOCALHOST_MAGIC_HEX = "0x1337CF514544CF69";
const TESTNET_MAGIC_HEX = "0x1337CF514544C169";
const MAINNET_MAGIC_HEX = "0x1337CF514544C069";
const TESTNET_MAGIC_DEC = BigInt(TESTNET_MAGIC_HEX).toString();

jest.mock("./init", () => ({
    preloadProver: jest.fn(async () => undefined),
    SUPPORTED_PROVER_NETWORKS: ["localhost", "mainnet", "testnet"] as const,
    DEFAULT_PROVER_NETWORK: "testnet",
    PROVER_NETWORK_MAGICS: {
        localhost: "0x1337CF514544CF69",
        mainnet: "0x1337CF514544C069",
        testnet: "0x1337CF514544C169",
    },
    getProverNetworkWasmUrl: jest.fn((network: string) => new URL(`file:///mock/psy_prover.${network}.wasm.gz`)),
}));
jest.mock("./psy_prover", () => ({
    deriveBuiltinPublicKeyHash: jest.fn(() => "offline"),
    WasmConstants: {
        checkpoint_tree_height: 32,
        global_user_tree_height: 32,
        coordinator_user_tree_height: 12,
        realm_user_tree_height: 20,
        group_realm_height: 1,
        global_contract_tree_height: 24,
        contract_function_tree_height: 16,
        max_contract_state_tree_height: 32,
        global_deposit_tree_height: 32,
        global_withdrawal_tree_height: 32,
        global_user_event_tree_height: 24,
        getAllConstants: jest.fn(() => `{"psy_network_magic": ${BigInt("0x1337CF514544C169").toString()}}`),
    },
    WasmRpcServer: jest.fn((json: string) => ({ json, free: jest.fn() })),
}));

test("local servers keep distinct queues, drain accepted calls and release exactly once", async () => {
    const a = new PsyWasmWebProverProvider({ magic: TESTNET_MAGIC_HEX, tag: "1" } as never);
    const b = new PsyWasmWebProverProvider({ magic: TESTNET_MAGIC_HEX, tag: "2" } as never);
    expect(preloadProver).not.toHaveBeenCalled();
    await Promise.all([a.ready(), a.ready(), b.ready()]);
    expect(WasmRpcServer).toHaveBeenCalledTimes(2);
    const first = await a.runWasmServerCall(server => server);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const blocked = a.runWasmServerCall(() => gate);
    const second = a.runWasmServerCall(server => server);
    const closing = a.destroy();
    await expect(a.ready()).rejects.toThrow("destroyed");
    await expect(b.runWasmServerCall(server => server)).resolves.not.toBe(first);
    expect(first.free).not.toHaveBeenCalled();
    release();
    await blocked;
    await expect(second).resolves.toBe(first);
    await Promise.all([closing, a.destroy()]);
    expect(first.free).toHaveBeenCalledTimes(1);
    await b.destroy();
});

test("failed boot and failed operations do not poison the session queue", async () => {
    const provider = new PsyWasmWebProverProvider({ magic: TESTNET_MAGIC_HEX } as never);
    jest.mocked(preloadProver).mockRejectedValueOnce(new Error("boot"));
    await expect(provider.ready()).rejects.toThrow("boot");
    await expect(provider.runWasmServerCall(() => { throw new Error("failed"); })).rejects.toThrow("failed");
    await expect(provider.runWasmServerCall(() => 42)).resolves.toBe(42);
    await provider.destroy();
});

test("testnet WASM rejects mainnet config before constructing WasmRpcServer and accepts matching magic", async () => {
    jest.mocked(WasmConstants.getAllConstants).mockReturnValue(`{"psy_network_magic": ${TESTNET_MAGIC_DEC}}`);
    const before = jest.mocked(WasmRpcServer).mock.calls.length;

    const mismatched = new PsyWasmWebProverProvider({ magic: MAINNET_MAGIC_HEX } as never);
    await expect(mismatched.ready()).rejects.toMatchObject({ code: "CHAIN_IDENTITY_MISMATCH" });
    expect(WasmRpcServer).toHaveBeenCalledTimes(before);
    await mismatched.destroy();

    const matching = new PsyWasmWebProverProvider({ magic: TESTNET_MAGIC_HEX } as never);
    await expect(matching.ready()).resolves.toBeUndefined();
    expect(WasmRpcServer).toHaveBeenCalledTimes(before + 1);
    await matching.destroy();

    jest.mocked(WasmConstants.getAllConstants).mockReturnValueOnce(`{}`);
    const missingMagic = new PsyWasmWebProverProvider({ magic: TESTNET_MAGIC_HEX } as never);
    await expect(missingMagic.ready()).rejects.toMatchObject({ code: "CHAIN_IDENTITY_MISMATCH" });
    expect(WasmRpcServer).toHaveBeenCalledTimes(before + 1);
    await missingMagic.destroy();
});

test("PsyWasmWebProverProvider selects matching network prover URL from config.magic", async () => {
    jest.mocked(preloadProver).mockClear();
    jest.mocked(WasmConstants.getAllConstants).mockReturnValue(`{"psy_network_magic": ${BigInt(LOCALHOST_MAGIC_HEX).toString()}}`);
    const local = new PsyWasmWebProverProvider({ magic: LOCALHOST_MAGIC_HEX } as never);
    await expect(local.ready()).resolves.toBeUndefined();
    expect(preloadProver).toHaveBeenLastCalledWith(new URL("file:///mock/psy_prover.localhost.wasm.gz"));
    await local.destroy();
    jest.mocked(WasmConstants.getAllConstants).mockReturnValue(`{"psy_network_magic": ${TESTNET_MAGIC_DEC}}`);
});

test("empty storage layouts fail before building deployment circuits", async () => {
    const provider = new PsyWasmWebProverProvider({} as never);
    const run = jest.spyOn(provider, "runWasmServerCall");
    await expect(provider.getDeployContractCmd(0n, [{} as never], { contract: { state: [] } }))
        .rejects.toMatchObject({ code: "UNSUPPORTED_OPERATION" });
    expect(run).not.toHaveBeenCalled();
    await provider.destroy();
});

test("getDeployContractCmd invokes the authorized deploy export and rejects blank expectedPkHash", async () => {
    const provider = new PsyWasmWebProverProvider({ magic: TESTNET_MAGIC_HEX } as never);
    const preview = jest.fn(async () => "{}");
    const authorized = jest.fn(async () => JSON.stringify({
        deploy_contract: { deployer: 7 },
        canonical_layout_verifier_fingerprint: ["1", "2", "3", "4"],
        canonical_layout_proof: [9, 8, 7],
    }));
    await provider.runWasmServerCall(server => {
        server.get_layout_aware_deploy_contract_cmd_json = preview;
        server.get_authorized_deploy_contract_cmd_json = authorized;
    });
    const defs = [{ name: "set" }] as never;
    const abi = { contract: { state: [{ name: "value" }] } };
    await expect(provider.getDeployContractCmd(7n, defs, abi, "  "))
        .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(authorized).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();

    const pkHash = "0x" + "ab".repeat(32);
    await expect(provider.getDeployContractCmd(7n, defs, abi, pkHash)).resolves.toMatchObject({
        deploy_contract: { deployer: 7 },
        canonical_layout_verifier_fingerprint: ["1", "2", "3", "4"],
    });
    expect(preview).not.toHaveBeenCalled();
    expect(authorized).toHaveBeenCalledWith(7n, JSON.stringify(defs), JSON.stringify(abi), pkHash);
    await provider.destroy();
});

test("optional remote scheduling and UPS start skip local server initialization", async () => {
    const remote = {
        prepareTraceProofSchedule: jest.fn(async () => "schedule"),
        proveUpsStartJob: jest.fn(async () => "proof"),
        proveCfcJobWithScheduleStep: jest.fn(),
        proveExternalProofJob: jest.fn(),
    };
    const provider = new PsyWasmWebProverProvider({} as never, remote);
    const before = jest.mocked(WasmRpcServer).mock.calls.length;
    await expect(provider.prepareTraceProofSchedule("trace")).resolves.toBe("schedule");
    await expect(provider.proveUpsStartJob("pk", "trace")).resolves.toBe("proof");
    expect(remote.proveUpsStartJob).toHaveBeenCalledWith("pk", "trace");
    expect(WasmRpcServer).toHaveBeenCalledTimes(before);
    await provider.destroy();
});

test("WASM pre-storage refusal preserves the structured rejection", async () => {
    const provider = new PsyWasmWebProverProvider({ magic: TESTNET_MAGIC_HEX } as never);
    const rejection = Object.assign(new Error("busy"), { name: "TransactionRejected" });
    await provider.runWasmServerCall(server => { server.submit_endcap_job_json = jest.fn().mockRejectedValue(rejection); });
    await expect(provider.submitEndcapJob("{}", "{}")).rejects.toMatchObject({ code: "TRANSACTION_REJECTED", cause: rejection });
    await provider.destroy();
});

test("PsyWasmConstantsProvider exposes protocol tree heights from WasmConstants", () => {
    expect(PsyWasmConstantsProvider.checkpointTreeHeight).toBe(32);
    expect(PsyWasmConstantsProvider.globalUserTreeHeight).toBe(32);
    expect(PsyWasmConstantsProvider.coordinatorUserTreeHeight).toBe(12);
    expect(PsyWasmConstantsProvider.realmUserTreeHeight).toBe(20);
    expect(PsyWasmConstantsProvider.groupRealmHeight).toBe(1);
    expect(PsyWasmConstantsProvider.globalContractTreeHeight).toBe(24);
    expect(PsyWasmConstantsProvider.contractFunctionTreeHeight).toBe(16);
    expect(PsyWasmConstantsProvider.maxContractStateTreeHeight).toBe(32);
    expect(PsyWasmConstantsProvider.globalDepositTreeHeight).toBe(32);
    expect(PsyWasmConstantsProvider.globalWithdrawalTreeHeight).toBe(32);
    expect(PsyWasmConstantsProvider.globalUserEventTreeHeight).toBe(24);
});
