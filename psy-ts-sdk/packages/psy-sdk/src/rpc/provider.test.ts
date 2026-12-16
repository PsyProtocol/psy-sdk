import { CoordinatorEdgeRpcProvider, MultiCoordinatorRpcProvider } from "../coord-edge-rpc/client";
import { RealmEdgeRpcProvider, RealmRouter } from "../realm-edge-rpc/client";
import { RpcCache } from "./cache";
import type { ISimpleHTTPRequest } from "../http";

function mockClient() {
    return {
        sendRequest: jest.fn(async (_request: ISimpleHTTPRequest) => ({
            statusCode: 200,
            body: JSON.stringify({ result: 42 }),
        })),
    };
}

afterEach(() => { jest.useRealTimers(); });

test("Coordinator defaults to caching reads only when configured", async () => {
    const client = mockClient();
    const uncached = new CoordinatorEdgeRpcProvider("a", client);
    const cached = new CoordinatorEdgeRpcProvider("a", { cache: {} }, client);
    await uncached.getLatestCheckpointId();
    await uncached.getLatestCheckpointId();
    await cached.getLatestCheckpointId();
    await expect(cached.getLatestCheckpointId()).resolves.toBe(42);
    expect(client.sendRequest).toHaveBeenCalledTimes(3);
    cached.clearCache();
    expect(cached.getCacheStats().size).toBe(0);
});

test("Realm cache distinguishes bigint parameters, evicts and expires entries", async () => {
    jest.useFakeTimers();
    const client = mockClient();
    const rpc = new RealmEdgeRpcProvider("a", { cache: { maxSize: 1, ttl: 10 } }, client);
    for (const id of [1n, 1n, 2n, 1n]) await rpc.checkUserIdInRealm(id);
    expect(client.sendRequest).toHaveBeenCalledTimes(3);
    jest.advanceTimersByTime(11);
    await rpc.checkUserIdInRealm(1n);
    expect(client.sendRequest).toHaveBeenCalledTimes(4);
    rpc.destroy();
    expect(rpc.getCacheStats()).toEqual({ size: 0, maxSize: 1 });
});

test("retryable failures back off, other errors propagate immediately", async () => {
    jest.useFakeTimers();
    const client = mockClient();
    const rpc = new CoordinatorEdgeRpcProvider("a", { retry: { baseDelay: 10, jitter: false } }, client);
    client.sendRequest.mockRejectedValueOnce(new Error("ETIMEDOUT"));
    const pending = rpc.getLatestCheckpointId();
    await jest.advanceTimersByTimeAsync(9);
    expect(client.sendRequest).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe(42);
    client.sendRequest.mockResolvedValueOnce({ statusCode: 200, body: JSON.stringify({ error: { message: "invalid params" } }) });
    await expect(rpc.getLatestCheckpointId()).rejects.toThrow("invalid params");
    expect(client.sendRequest).toHaveBeenCalledTimes(3);
});

test("round-robin skips unhealthy nodes until the next successful probe", async () => {
    jest.useFakeTimers();
    const client = mockClient();
    const rpc = new CoordinatorEdgeRpcProvider(["a", "b"], {
        retry: { maxAttempts: 1 },
        multiProvider: { strategy: "round-robin", maxConsecutiveFailures: 1, healthCheckInterval: 100 },
    }, client);
    client.sendRequest.mockRejectedValueOnce(new Error("offline"));
    await expect(rpc.getLatestCheckpointId()).rejects.toThrow("offline");
    await rpc.getLatestCheckpointId();
    await rpc.getLatestCheckpointId();
    expect(client.sendRequest.mock.calls.map(([request]) => request.url)).toEqual(["a", "b", "b"]);
    expect(rpc.getProviderHealth()[0].isHealthy).toBe(false);
    await jest.advanceTimersByTimeAsync(100);
    expect(rpc.getProviderHealth()[0].isHealthy).toBe(true);
    rpc.destroy();
    expect(jest.getTimerCount()).toBe(0);
});

test("write requests always bypass the cache", async () => {
    const client = mockClient();
    const rpc = new CoordinatorEdgeRpcProvider("a", { cache: {} }, client);
    await rpc.buildBlock();
    await rpc.buildBlock();
    expect(client.sendRequest).toHaveBeenCalledTimes(2);
    expect(rpc.getCacheStats().size).toBe(0);
});

test("multi-provider calls resolve the active coordinator and the correct Realm", async () => {
    const configs = [{ id: 0, rpc_url: ["a"] }, { id: 1, rpc_url: ["b"] }];
    const coord = new MultiCoordinatorRpcProvider(configs);
    const realm = new RealmRouter(configs, 100);
    jest.spyOn(coord, "getCurrentCoordinatorId").mockReturnValue(1);
    jest.spyOn(coord.rpcs.get(1)!, "getLatestCheckpointId").mockResolvedValue(7);
    await expect(coord.getLatestCheckpointId()).resolves.toBe(7);

    const current = jest.spyOn(realm.rpcs.get(1)!, "getBlockState").mockRejectedValue(new Error("realm one"));
    const explicit = jest.spyOn(realm.rpcs.get(0)!, "checkUserIdInRealm").mockResolvedValue(true);
    await expect(realm.getRealmForUser(150).getBlockState(7)).rejects.toThrow("realm one");
    await expect(realm.getRealmForUser(99n).checkUserIdInRealm(99n)).resolves.toBe(true);
    expect(current).toHaveBeenCalledWith(7);
    expect(explicit).toHaveBeenCalledWith(99n);
    expect(() => realm.getRealmForUser(200).checkUserIdInRealm(200)).toThrow("No RPC provider configured for id 2");
});

test("parallel requests release the timeout after success", async () => {
    jest.useFakeTimers();
    const client = mockClient();
    const rpc = new CoordinatorEdgeRpcProvider(["a", "b"], {
        multiProvider: { strategy: "parallel-first" },
    }, client);
    await expect(rpc.getLatestCheckpointId()).resolves.toBe(42);
    expect(client.sendRequest).toHaveBeenCalledTimes(2);
    rpc.destroy();
    expect(jest.getTimerCount()).toBe(0);
});

test("failover selects a healthy URL on the next request", async () => {
    const client = mockClient();
    const provider = new CoordinatorEdgeRpcProvider(["a", "b"], {
        retry: { maxAttempts: 1 },
        multiProvider: { strategy: "failover", maxConsecutiveFailures: 1 },
    }, client);
    try {
        client.sendRequest.mockRejectedValueOnce(new Error("offline"));
        await expect(provider.getLatestCheckpointId()).rejects.toThrow("offline");
        await expect(provider.getLatestCheckpointId()).resolves.toBe(42);
        expect(client.sendRequest.mock.calls.map(([req]) => req.url)).toEqual(["a", "b"]);
    } finally {
        provider.destroy();
    }
});

test("fastest uses the measured probe latency", async () => {
    jest.useFakeTimers();
    const client = mockClient();
    const provider = new CoordinatorEdgeRpcProvider(["slow", "fast"], {
        multiProvider: { strategy: "fastest", healthCheckInterval: 100 },
    }, client);
    client.sendRequest.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
        return { statusCode: 200, body: '{"result":42}' };
    });
    await jest.advanceTimersByTimeAsync(125);
    await provider.getLatestCheckpointId();
    expect(client.sendRequest.mock.calls.map(([req]) => req.url)).toEqual(["slow", "fast", "fast"]);
    provider.destroy();
});

test("Realm tree queries route by their explicit user", async () => {
    const realms = new RealmRouter([{ id: 0, rpc_url: ["a"] }, { id: 1, rpc_url: ["b"] }], 100);
    const current = jest.spyOn(realms.rpcs.get(1)!, "getUserTreeLeafHash").mockResolvedValue("a");
    const explicit = jest.spyOn(realms.rpcs.get(1)!, "getUserContractTreeRoot").mockResolvedValue("b");
    await expect(realms.getRealmForUser(100n).getUserTreeLeafHash(5, 100n)).resolves.toBe("a");
    await expect(realms.getRealmForUser(100n).getUserContractTreeRoot(5, 100n)).resolves.toBe("b");
    expect(current).toHaveBeenCalledWith(5, 100n);
    expect(explicit).toHaveBeenCalledWith(5, 100n);
});

test("retries rotate URLs, while failed writes are never replayed or broadcast", async () => {
    for (const strategy of ["parallel-first", "failover"] as const) {
        const client = mockClient();
        const rpc = new CoordinatorEdgeRpcProvider(["a", "b"], {
            multiProvider: { strategy }, retry: { baseDelay: 0 },
        }, client);
        try {
            client.sendRequest.mockRejectedValueOnce(new TypeError("Failed to fetch"));
            await expect(rpc.getLatestCheckpointId()).resolves.toBe(42);
            expect(client.sendRequest.mock.calls.map(([req]) => req.url)).toEqual(["a", "b"]);
            expect(rpc.getProviderHealth().map(h => h.consecutiveFailures)).toEqual([1, 0]);
            client.sendRequest.mockRejectedValueOnce(new TypeError("Failed to fetch"));
            await expect(rpc.buildBlock()).rejects.toThrow("Failed to fetch");
            expect(client.sendRequest).toHaveBeenCalledTimes(3);
        } finally {
            rpc.destroy();
        }
    }
});

test("parallel timeout aborts in-flight requests even if a transport ignores cancellation", async () => {
    jest.useFakeTimers();
    const client = mockClient();
    client.sendRequest.mockImplementation(() => new Promise(() => {}));
    const rpc = new CoordinatorEdgeRpcProvider(["a", "b"], {
        multiProvider: { strategy: "parallel-first", parallelRequestTimeout: 20 }, retry: { maxAttempts: 1 },
    }, client);
    const result = expect(rpc.getLatestCheckpointId()).rejects.toThrow("TimeoutError");
    await jest.advanceTimersByTimeAsync(20);
    await result;
    expect(client.sendRequest.mock.calls.every(([req]) => req.signal?.aborted)).toBe(true);
    expect(rpc.getProviderHealth().map(h => h.consecutiveFailures)).toEqual([1, 1]);
    rpc.destroy();
    expect(jest.getTimerCount()).toBe(0);
});

test("RPC domain errors do not mark an endpoint offline or retry on error message text", async () => {
    const client = mockClient();
    client.sendRequest.mockResolvedValue({ statusCode: 200, body: '{"error":{"message":"ETIMEDOUT"}}' });
    const rpc = new CoordinatorEdgeRpcProvider("a", { retry: { baseDelay: 0 } }, client);
    await expect(rpc.getLatestCheckpointId()).rejects.toThrow("RPC error");
    expect(client.sendRequest).toHaveBeenCalledTimes(1);
    expect(rpc.getProviderHealth()[0].consecutiveFailures).toBe(0);
});

test("quorum counts configured weights, canonicalizes keys, and preserves large words", async () => {
    const client = mockClient();
    const rpc = new CoordinatorEdgeRpcProvider(["a", "b", "c"], {
        multiProvider: { strategy: "quorum", weights: { a: 2, b: 1, c: 2 } },
    }, client);
    const reply = (result: string) => ({ statusCode: 200, body: '{"result":' + result + '}' });
    try {
        client.sendRequest.mockResolvedValueOnce(reply('{"x":9007199254740992,"y":1}'))
            .mockResolvedValueOnce(reply('{"x":9007199254740993,"y":1}'))
            .mockResolvedValueOnce(reply('{"y":1,"x":9007199254740993}'));
        await expect(rpc.getLatestBlockState()).resolves.toEqual({ x: 9007199254740993n, y: 1 });
        for (const n of [1, 2, 3]) client.sendRequest.mockResolvedValueOnce(reply(String(n)));
        await expect(rpc.getLatestCheckpointId()).rejects.toThrow("quorum");
        await rpc.buildBlock();
        expect(client.sendRequest).toHaveBeenCalledTimes(7);
    } finally {
        rpc.destroy();
    }
});

test("staggered reads cancel unused endpoints after a fast success", async () => {
    jest.useFakeTimers();
    const client = mockClient();
    const rpc = new CoordinatorEdgeRpcProvider(["a", "b"], {
        multiProvider: { strategy: "parallel-first", stallTimeout: 20 },
    }, client);
    await expect(rpc.getLatestCheckpointId()).resolves.toBe(42);
    rpc.destroy();
    expect(client.sendRequest).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
});

test("transport exposes typed failures and preserves network causes", async () => {
    const client = mockClient();
    const rpc = new CoordinatorEdgeRpcProvider("a", { retry: { maxAttempts: 1 } }, client);
    const cause = new Error("offline");
    client.sendRequest.mockRejectedValueOnce(cause).mockResolvedValueOnce({ statusCode: 200, body: "{" });
    await expect(rpc.getLatestCheckpointId()).rejects.toMatchObject({ code: "NETWORK_ERROR", cause });
    await expect(rpc.getLatestCheckpointId()).rejects.toMatchObject({ code: "BAD_DATA" });
    rpc.destroy();
});

test("late cache loads cannot overwrite newer reads or undo a clear", async () => {
    for (const clear of [false, true]) {
        const cache = new RpcCache({});
        let finish!: (value: number) => void;
        const older = cache.read("tip", [], () => new Promise<number>(resolve => { finish = resolve; }));
        if (clear) cache.clear();
        await cache.read("tip", [], async () => 11);
        finish(10);
        expect(await older).toBe(10);
        expect(await cache.read("tip", [], async () => 12)).toBe(11);
    }
    const cache = new RpcCache({});
    const pending = cache.read("tip", [], async () => 10);
    cache.clear();
    await pending;
    expect(cache.size).toBe(0);
});

test.each(["{", '{"id":"wrong","result":77}', '{"id":null,"error":{"message":"invalid"}}', '{}'])(
    "invalid RPC response %s fails over for reads and never replays a write", async body => {
        const client = mockClient();
        const rpc = new CoordinatorEdgeRpcProvider(["a", "b"], {
            retry: { baseDelay: 0 }, multiProvider: { strategy: "failover" },
        }, client);
        try {
            client.sendRequest.mockResolvedValueOnce({ statusCode: 200, body });
            await expect(rpc.getLatestCheckpointId()).resolves.toBe(42);
            expect(client.sendRequest.mock.calls.map(([r]) => r.url)).toEqual(["a", "b"]);
            expect(rpc.getProviderHealth()[0].consecutiveFailures).toBe(1);
            client.sendRequest.mockResolvedValueOnce({ statusCode: 200, body });
            await expect(rpc.buildBlock()).rejects.toMatchObject({ code: "BAD_DATA" });
            expect(client.sendRequest).toHaveBeenCalledTimes(3);
        } finally {
            rpc.destroy();
        }
    }
);
