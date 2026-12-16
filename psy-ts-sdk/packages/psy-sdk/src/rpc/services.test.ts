import { submitTransaction } from "./transaction";
import { JsonRpcProvider } from "./state";
import { PsyServices } from "./services";

const hash = "ab".repeat(32);
const services = new PsyServices("https://index.invalid/");
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }));

afterEach(() => { jest.restoreAllMocks(); });

test("deployment tracking waits through indexing lag and accepts contract ID zero", async () => {
    const tx = { content_hash: hash, tx_type: "DeployContract" };
    const request = jest.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response("", { status: 404 }))
        .mockResolvedValueOnce(response({ ...tx, status: "pending" }))
        .mockResolvedValueOnce(response({ ...tx, status: "included", included_checkpoint_id: 2, result: { contract_id: 0 } }));
    await expect(services.waitForDeployment("0x" + hash, { pollIntervalMs: 1 })).resolves.toBe(0n);
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls.every(([url]) => url === "https://index.invalid/api/v1/transaction/hash/" + hash)).toBe(true);
});

test("deployment tracking rejects unrelated transaction records", async () => {
    jest.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(response({ content_hash: hash, tx_type: "UserEndcap", status: "included" }))
        .mockResolvedValueOnce(response({ content_hash: "00".repeat(32) }));
    await expect(services.waitForDeployment(hash)).rejects.toMatchObject({ code: "TRANSACTION_MISMATCH" });
    await expect(services.getTransaction(hash)).rejects.toMatchObject({ code: "TRANSACTION_MISMATCH" });
});

test("event pages preserve zero filters and large topics, even if total is capped", async () => {
    const events = Array.from({ length: 1001 }, (_, id) => ({ id, contract_id: 0, checkpoint_id: 7 }));
    const request = jest.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(response({ events: events.slice(0, 1000), total: 1000 }))
        .mockResolvedValueOnce(response({ events: events.slice(1000), total: 1000 }));
    await expect(services.queryFilter({ contractId: 0, userId: 0n, topic1: 9007199254740993n }, 7, 7))
        .resolves.toEqual(events);
    const query = new URL(String(request.mock.calls[1][0])).searchParams;
    expect(query.get("offset")).toBe("1000");
    expect(query.get("user_ids")).toBe("0");
    expect(query.get("topic1")).toBe("9007199254740993");
});

test("destroy cancels deployment polling and in-flight indexer reads", async () => {
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1,
        api_services_url: ["https://index.invalid"] });
    const request = jest.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(response({ content_hash: hash, tx_type: "DeployContract", status: "pending" }))
        .mockImplementation(() => new Promise<Response>(() => {}));
    const deployment = provider.waitForDeployment(hash, { pollIntervalMs: 60000 });
    await new Promise(resolve => setTimeout(resolve, 0));
    const events = provider.queryFilter({ contractId: 0 }, 0, 1);
    provider.destroy();
    for (const pending of [deployment, events, provider.getTransaction(hash)]) {
        await expect(pending).rejects.toMatchObject({ code: "PROVIDER_DESTROYED" });
    }
    expect(request.mock.calls[1][1]?.signal?.aborted).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
});

test("destroy closes a watch while the indexer is behind the requested checkpoint", async () => {
    const request = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(response({ checkpoint_id: 3 }));
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1,
        api_services_url: ["https://index.invalid"] });
    const pending = provider.watchEvents({ contractId: 0 }, 4).next();
    await new Promise(resolve => setTimeout(resolve, 0));
    await provider.destroy();
    await expect(pending).resolves.toMatchObject({ done: true });
    expect(request).toHaveBeenCalledTimes(1);
});

test("watch revisits a checkpoint for late events without repeating deliveries", async () => {
    const tip = { checkpoint_id: 7 };
    const event = { id: 1, checkpoint_id: 7, contract_id: 0 };
    const late = { ...event, id: 2 };
    jest.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(response(tip))
        .mockResolvedValueOnce(response({ events: [event] }))
        .mockResolvedValueOnce(response(tip))
        .mockResolvedValueOnce(response({ events: [event, late] }));
    const watch = services.watchEvents({ contractId: 0 }, 7, 1, new AbortController().signal);
    expect((await watch.next()).value).toEqual(event);
    expect((await watch.next()).value).toEqual(late);
    await watch.return();
});

test("a large historical backlog does not block live events or skip older ranges", async () => {
    let tip = 1000000;
    jest.spyOn(globalThis, "fetch").mockImplementation(async () => response({ checkpoint_id: tip++ }));
    const read = jest.spyOn(services, "queryFilter").mockImplementation(async (_, _from, to) =>
        [{ id: to, checkpoint_id: to, contract_id: 0 } as never]);
    const watch = services.watchEvents({ contractId: 0 }, 0, 1, new AbortController().signal);
    for (const id of [1000000n, 999n, 1000001n, 1999n]) {
        expect((await watch.next()).value).toMatchObject({ id });
    }
    expect(read.mock.calls.map(([, from, to]) => [from, to])).toEqual([
        [999001n, 1000000n], [0n, 999n], [1000001n, 1000001n], [1000n, 1999n],
    ]);
    await watch.return();
});

test("wait finds the indexed endcap while the Realm stalls and cancels its read", async () => {
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1,
        api_services_url: ["https://index.invalid"] });
    jest.spyOn(provider, "getRealmForUser").mockReturnValue({ getLatestBlockState: async () => ({ checkpoint_id: 10 }) } as never);
    const traceHash = "45" + "23".repeat(30) + "01";
    const submitted = await submitTransaction(provider, 7, hash, async () => {}, traceHash);
    let realmSignal: AbortSignal | undefined;
    jest.spyOn(provider, "getRealmForUser").mockReturnValue({
        getLatestBlockState(signal: AbortSignal) {
            realmSignal = signal;
            return new Promise(() => {});
        },
    } as never);
    const contentHash = "01" + "23".repeat(30) + "45";
    const tx = { content_hash: contentHash, tx_type: "UserEndcap", owner_user_id: 7, included_checkpoint_id: 12 };
    const request = jest.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response("", { status: 404 }))
        .mockResolvedValueOnce(response({ ...tx, status: "pending" }))
        .mockResolvedValueOnce(response({ ...tx, status: "included" }));
    await expect(submitted.wait({ pollIntervalMs: 1 }))
        .resolves.toEqual({ userId: 7, hash, checkpointId: 12n });
    expect(request.mock.calls.map(([url]) => url)).toEqual(Array(3).fill("https://index.invalid/api/v1/transaction/hash/" + contentHash));
    expect(realmSignal?.aborted).toBe(true);
    provider.destroy();
});

test.each([{ owner_user_id: 2 }, { tx_type: "DeployContract" }, { included_checkpoint_id: 3 }])(
    "unrelated indexed inclusion cannot confirm a transaction (%j)", async invalid => {
        const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1,
            api_services_url: ["https://index.invalid"] });
        jest.spyOn(provider, "getRealmForUser").mockReturnValue({
            getLatestBlockState: async () => ({ checkpoint_id: 10 }),
            getUserTreeLeafHash: async () => "01".repeat(32),
        } as never);
        jest.spyOn(globalThis, "fetch").mockResolvedValue(response({ content_hash: hash, tx_type: "UserEndcap",
            owner_user_id: 1, included_checkpoint_id: 10, status: "included", ...invalid }));
        const submitted = await submitTransaction(provider, 1, "02".repeat(32), async () => {}, hash);
        await expect(submitted.wait({ timeoutMs: 50 }))
            .rejects.toMatchObject({ code: "TIMEOUT" });
        provider.destroy();
    });

test("Realm inclusion completes wait while the indexer request is stalled", async () => {
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1,
        api_services_url: ["https://index.invalid"] });
    jest.spyOn(provider, "getRealmForUser").mockReturnValue({
        getLatestBlockState: async () => ({ checkpoint_id: 10 }),
        getUserTreeLeafHash: async () => hash,
    } as never);
    let requestSignal: AbortSignal | null | undefined;
    jest.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
        requestSignal = init?.signal;
        return new Promise(() => {});
    });
    const submitted = await submitTransaction(provider, 1, hash, async () => {}, hash);
    await expect(submitted.wait())
        .resolves.toEqual({ userId: 1, hash, checkpointId: 10n });
    expect(requestSignal?.aborted).toBe(true);
    provider.destroy();
});

test("manual recovery for B cannot use A's indexed inclusion", async () => {
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1,
        api_services_url: ["https://index.invalid"] });
    jest.spyOn(provider, "getRealmForUser").mockReturnValue({
        getLatestBlockState: async () => ({ checkpoint_id: 12 }), getUserTreeLeafHash: async () => hash,
    } as never);
    const lookup = jest.spyOn(globalThis, "fetch").mockResolvedValue(response({ content_hash: hash, tx_type: "UserEndcap",
        owner_user_id: 7, status: "included", included_checkpoint_id: 12 }));
    // JavaScript callers may still supply the removed option.
    const legacyOptions = { traceHash: hash, timeoutMs: 40 };
    await expect(provider.waitForTransaction(7, "bb".repeat(32), 12, legacyOptions)).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(lookup).not.toHaveBeenCalled();
    provider.destroy();
});

test.each(["404", "pending"])("destroy stops both transaction wait paths while index status is %s", async status => {
    jest.useFakeTimers();
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1,
        api_services_url: ["https://index.invalid"] });
    try {
        let realmSignal: AbortSignal | undefined;
        const latest = jest.fn(async (signal?: AbortSignal) => {
            realmSignal = signal;
            return new Promise(() => {});
        }).mockResolvedValueOnce({ checkpoint_id: 10 });
        jest.spyOn(provider, "getRealmForUser").mockReturnValue({ getLatestBlockState: latest } as never);
        const request = jest.spyOn(globalThis, "fetch").mockResolvedValue(status === "404"
            ? new Response("", { status: 404 }) : response({ content_hash: hash, status: "pending" }));
        const tx = await submitTransaction(provider, 7, hash, async () => {}, hash);
        const result = expect(tx.wait()).rejects.toMatchObject({ code: "PROVIDER_DESTROYED" });
        await jest.advanceTimersByTimeAsync(0);
        expect(request).toHaveBeenCalledTimes(1);
        provider.destroy();
        await result;
        expect(realmSignal?.aborted).toBe(true);
        await expect(tx.wait()).rejects.toMatchObject({ code: "PROVIDER_DESTROYED" });
        await expect(provider.waitForTransaction(7, hash, 10)).rejects.toMatchObject({ code: "PROVIDER_DESTROYED" });
        await jest.advanceTimersByTimeAsync(5000);
        expect(request).toHaveBeenCalledTimes(1);
        expect(latest).toHaveBeenCalledTimes(2);
        expect(jest.getTimerCount()).toBe(0);
    } finally {
        provider.destroy();
        jest.useRealTimers();
    }
});
