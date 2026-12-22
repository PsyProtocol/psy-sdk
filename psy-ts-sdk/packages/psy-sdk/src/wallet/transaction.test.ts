import { isError, PsyError } from "../core/errors";
import { traceFixture } from "../../scripts/wallet-trace-fixture";
import { PsyProvider } from "./provider";
import { contractCall } from "../rpc/runner";
import { Wallet } from "./wallet";

const hash = "ab".repeat(32);
const other = "01".repeat(32);
const config = {
    coordinator_configs: [{ id: 0, rpc_url: ["a"] }],
    realm_configs: [{ id: 1, rpc_url: ["b"] }],
    users_per_realm: 10,
};

function fixture() {
    const { prover } = traceFixture("pk", 10);
    const send = prover.submitEndcapJob;
    const simulate = jest.fn(async () => ({ metadata: {} }));
    const provider = new PsyProvider(config, {
        networkId: "regtest",
        prover: { ...prover, simulateContractCall: simulate } as never,
    });
    jest.spyOn(provider, "getUserId").mockResolvedValue(10);
    const realm = provider.getRealmForUser(10);
    const latest = jest.spyOn(realm, "getLatestBlockState").mockResolvedValue({ checkpoint_id: 8 } as never);
    const read = jest.spyOn(realm, "getUserTreeLeafHash").mockResolvedValue(other);
    return { provider, latest, read, send, simulate };
}

afterEach(() => { jest.useRealTimers(); });

test("wallet reconnects to target services and tracks the exact intermediate checkpoint once", async () => {
    const a = fixture();
    const b = fixture();
    const wallet = await Wallet.fromPrivateKey("mock", a.provider);
    const connected = wallet.connect(b.provider);
    expect(connected).toBeInstanceOf(Wallet);
    const call = contractCall(3, "transfer", [1]);
    await expect(connected.sendTransaction(call)).rejects.toThrow("Signer not found");
    await Wallet.fromPrivateKey("mock", b.provider);
    await connected.simulateTransaction(call);
    expect(b.simulate).toHaveBeenCalledTimes(1);
    expect(b.send).not.toHaveBeenCalled();
    const tx = await connected.sendTransaction(call);
    expect(tx.hash).toBe(hash);
    b.latest.mockResolvedValue({ checkpoint_id: 12 } as never);
    b.read.mockImplementation(async cp => cp === 10n ? hash.toUpperCase() : other);
    await expect(tx.wait()).resolves.toEqual({ hash, userId: 10n, checkpointId: 10n });
    expect(b.read.mock.calls.map(([id]) => id)).toEqual([8n, 9n, 10n]);
    expect(a.send).not.toHaveBeenCalled();
    expect(b.send).toHaveBeenCalledTimes(1);
    expect(wallet.provider).toBe(a.provider);
});

test("waiting is abortable and times out even for a stalled RPC", async () => {
    jest.useFakeTimers();
    const { provider, latest, read } = fixture();
    const controller = new AbortController();
    const waiting = provider.waitForTransaction(10, hash, 8, { signal: controller.signal });
    await jest.advanceTimersByTimeAsync(1);
    controller.abort(new Error("stop"));
    await expect(waiting).rejects.toThrow("stop");
    expect(read).toHaveBeenCalledTimes(1);
    latest.mockImplementation(() => new Promise(() => {}));
    const timeout = expect(provider.waitForTransaction(10, hash, 8, { timeoutMs: 20 })).rejects.toThrow("TimeoutError");
    await jest.advanceTimersByTimeAsync(20);
    await timeout;
    expect(jest.getTimerCount()).toBe(0);
});

function staged() {
    const { trace, prover } = traceFixture("pk", 10);
    const provider = new PsyProvider(config, { networkId: "regtest", prover: prover as never });
    const realm = provider.getRealmForUser(10);
    const latest = jest.spyOn(realm, "getLatestBlockState").mockResolvedValue({ checkpoint_id: 8 } as never);
    jest.spyOn(realm, "getUserTreeLeafHash").mockResolvedValue(hash);
    return { provider, prover, latest, trace };
}

test("detached import is lazy and staged transactions use one trace, signature and submission", async () => {
    const { provider, prover, trace } = staged();
    const detached = await Wallet.fromPrivateKey("secret");
    expect(JSON.stringify(detached)).not.toContain("secret");
    expect(prover.addUser).not.toHaveBeenCalled();
    const wallet = await detached.connect(provider);
    expect(JSON.stringify(await provider.getAccount("pk"))).not.toContain("secret");
    const tx = await wallet.prepareTransaction(contractCall(0, "transfer", [2, 4]));
    expect(prover.proveZkSignJob).not.toHaveBeenCalled();
    await expect(provider.getSigner("other").signTransaction(tx)).rejects.toThrow("another provider or signer");
    await expect(wallet.signTransaction({ ...tx })).rejects.toThrow("another provider or signer");
    trace.trace.payload = "mutated";
    const signed = await wallet.signTransaction(tx);
    expect(prover.proveEndcapJobFromOutputJsons).not.toHaveBeenCalled();
    const proven = await wallet.proveTransaction(signed);
    expect(prover.generateTxTrace).toHaveBeenCalledTimes(1);
    expect(prover.proveZkSignJob).toHaveBeenCalledTimes(1);
    expect(prover.proveEndcapJobFromOutputJsons).toHaveBeenCalledWith("pk", tx.envelope, "schedule",
        [JSON.stringify({ type: "zk_sign", data: { proof: [1] } }), "ups", "cfc", "external"]);
    await expect(staged().provider.broadcastTransaction(proven)).rejects.toThrow("another provider");
    expect(prover.submitEndcapJob).not.toHaveBeenCalled();
    const [a, b] = await Promise.all([provider.broadcastTransaction(proven), provider.broadcastTransaction(proven)]);
    expect(a).toBe(b);
    expect(a.traceHash).toBe(other);
    expect(prover.submitEndcapJob).toHaveBeenCalledWith(tx.envelope, proven.endcap);
    expect(prover.submitEndcapJob).toHaveBeenCalledTimes(1);
    await expect(a.wait()).resolves.toEqual({ hash, userId: 10n, checkpointId: 8n });
});

test.each(["", "  \n"])("proveTransaction rejects an empty endcap before broadcast (%j)", async endcap => {
    const { provider, prover } = staged();
    const wallet = await Wallet.fromPrivateKey("mock", provider);
    const prepared = await wallet.prepareTransaction(contractCall(0, "transfer", [2, 4]));
    prover.proveEndcapJobFromOutputJsons.mockResolvedValueOnce(endcap);
    await expect(wallet.proveTransaction(await wallet.signTransaction(prepared))).rejects.toMatchObject({
        code: "PROVER_ERROR", message: "Missing end-cap proof",
    });
    expect(prover.submitEndcapJob).not.toHaveBeenCalled();
});

test.each(["endcap", "{}", JSON.stringify({ type: "submit", data: { tx_hash: other, proof: [1] } }),
    ...[[], [256], [-1], [1.5]].map(proof => JSON.stringify({ type: "end_cap", data: { tx_hash: other, proof } })),
    JSON.stringify({ type: "end_cap", data: { tx_hash: hash, proof: [1] } }),
])("malformed aggregation output fails before submitting (%s)", async output => {
    const { provider, prover } = staged();
    const wallet = await Wallet.fromPrivateKey("mock", provider);
    prover.proveEndcapJobFromOutputJsons.mockResolvedValueOnce(output);
    await expect(wallet.sendTransaction(contractCall(0, "transfer", [2, 4]))).rejects.toMatchObject({ code: "PROVER_ERROR" });
    expect(prover.submitEndcapJob).not.toHaveBeenCalled();
});

test("failed preflight permits retry but ambiguous submission never replays the proof", async () => {
    const { provider, prover, latest } = staged();
    const wallet = await Wallet.fromPrivateKey("mock", provider);
    const prepared = await wallet.prepareTransaction(contractCall(0, "transfer", [2, 4]));
    const proven = await wallet.proveTransaction(await wallet.signTransaction(prepared));
    latest.mockRejectedValueOnce(new Error("offline"));
    await expect(provider.broadcastTransaction(proven)).rejects.toThrow("offline");
    expect(prover.submitEndcapJob).not.toHaveBeenCalled();
    prover.submitEndcapJob.mockRejectedValueOnce(new Error("timeout"));
    await expect(provider.broadcastTransaction(proven)).rejects.toMatchObject({ code: "SUBMISSION_UNKNOWN" });
    await expect(provider.broadcastTransaction(proven)).rejects.toMatchObject({ code: "SUBMISSION_UNKNOWN" });
    expect(prover.submitEndcapJob).toHaveBeenCalledTimes(1);
});

test("sendTransaction prepares one batch trace and submits its endcap once", async () => {
    const { provider, prover } = staged();
    const wallet = await Wallet.fromPrivateKey("mock", provider);
    const calls = [contractCall(3, "transfer", [1]), contractCall(4, "mint", [2])];
    const tx = await wallet.sendTransaction(calls);
    expect(prover.generateTxTrace).toHaveBeenCalledTimes(1);
    expect(prover.generateTxTrace).toHaveBeenCalledWith("pk", { contract_calls: calls, software_defined_call: { inputs: [] } });
    expect(prover.proveZkSignJob).toHaveBeenCalledTimes(1);
    expect(prover.proveEndcapJobFromOutputJsons).toHaveBeenCalledTimes(1);
    expect(prover.submitEndcapJob).toHaveBeenCalledTimes(1);
    expect(tx).toMatchObject({ hash, traceHash: other });
});

test.each(["disconnect", "invalid JSON", "mismatched hash"])("sendTransaction can recover inclusion after %s", async failure => {
    const { provider, prover, latest } = staged();
    const cause = new Error("connection closed after dispatch");
    if (failure === "disconnect") prover.submitEndcapJob.mockRejectedValueOnce(cause);
    else prover.submitEndcapJob.mockResolvedValueOnce(failure === "invalid JSON" ? "{" :
        JSON.stringify({ type: "submit", data: { tx_hash: hash } }));
    const wallet = await Wallet.fromPrivateKey("mock", provider);
    const error = await wallet.sendTransaction(contractCall(0, "transfer", [2, 4])).catch(e => e);
    if (!isError(error, "SUBMISSION_UNKNOWN") || !error.recovery) throw new Error("Missing submission recovery");
    expect(error.recovery).toMatchObject({ userId: 10n, hash, fromCheckpoint: 8n, traceHash: other });
    if (failure === "disconnect") expect(error.cause).toBe(cause);
    latest.mockResolvedValue({ checkpoint_id: 9 } as never);
    jest.spyOn(provider.getRealmForUser(10), "getUserTreeLeafHash").mockImplementation(async cp => cp === 9n ? hash : other);
    await expect(error.recovery.wait()).resolves.toMatchObject({ hash, checkpointId: 9n });
    expect(prover.submitEndcapJob).toHaveBeenCalledTimes(1);
});

test("sendTransaction preserves an explicit rejection", async () => {
    const { provider, prover } = staged();
    const rejection = new PsyError("TRANSACTION_REJECTED", "Node rejected the endcap");
    prover.submitEndcapJob.mockRejectedValueOnce(rejection);
    const wallet = await Wallet.fromPrivateKey("mock", provider);
    await expect(wallet.sendTransaction(contractCall(0, "transfer", [2, 4]))).rejects.toBe(rejection);
    expect(prover.submitEndcapJob).toHaveBeenCalledTimes(1);
});

test("an external ZkSign job output can feed Endcap without invoking local signing", async () => {
    const { provider, prover } = staged();
    const wallet = await Wallet.fromPrivateKey("mock", provider);
    const prepared = await wallet.prepareTransaction(contractCall(0, "transfer", [2, 4]));
    expect(() => wallet.attachSignature(prepared, '{"type":"zk_sign","data":{"proof":[]}}')).toThrow();
    const output = JSON.stringify({ type: "zk_sign", data: { proof: [42] } });
    const signed = wallet.attachSignature(prepared, output);
    const proven = await wallet.proveTransaction(signed);
    expect(() => wallet.attachSignature(proven, output)).toThrow("original prepared transaction");
    expect(prover.proveZkSignJob).not.toHaveBeenCalled();
    expect(prover.proveEndcapJobFromOutputJsons).toHaveBeenCalledWith("pk", prepared.envelope,
        "schedule", [output, "ups", "cfc", "external"]);
});
