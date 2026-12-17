import { CoordinatorEdgeRpcProvider } from "../coord-edge-rpc/client";
import { CoordinatorEdgeRPCCommand } from "../coord-edge-rpc/types";
import { RealmEdgeRpcProvider } from "../realm-edge-rpc/client";
import { RealmEdgeRPCCommand } from "../realm-edge-rpc/types";
import type { IHTTPClient, ISimpleHTTPRequest } from "../http";
import type { ClientConfig, Provider } from "./provider";

type Fixture = {
    name: string;
    method: string;
    result: unknown;
    create: (
        urls: string | string[],
        config: ClientConfig,
        transport: IHTTPClient
    ) => { provider: Provider; read: () => Promise<unknown> };
};
const fixtures: Fixture[] = [
    {
        name: "Coordinator",
        method: CoordinatorEdgeRPCCommand.GetLatestCheckpointId,
        result: 85,
        create: (urls, config, transport) => {
            const provider = new CoordinatorEdgeRpcProvider(urls, config, transport);
            return { provider, read: () => provider.getLatestCheckpointId() };
        },
    },
    {
        name: "Realm",
        method: RealmEdgeRPCCommand.GetLatestBlockState,
        result: { checkpoint_id: 85 },
        create: (urls, config, transport) => {
            const provider = new RealmEdgeRpcProvider(urls, config, transport);
            return { provider, read: () => provider.getLatestBlockState() };
        },
    },
];
const success = (result: unknown) => ({ statusCode: 200, body: JSON.stringify({ jsonrpc: "2.0", id: "1", result }) });
const nativeFetchFailure = (cause: { code: string; message?: string }) =>
    Object.assign(new TypeError("fetch failed"), { cause });
const primary = "https://primary.invalid";
const secondary = "https://secondary.invalid";
const retryConfig: ClientConfig = {
    retry: { maxAttempts: 2, baseDelay: 0, maxDelay: 0, jitter: false },
    multiProvider: { strategy: "failover", maxConsecutiveFailures: 1, healthCheckInterval: 60_000 },
};
afterEach(() => jest.restoreAllMocks());

describe.each(fixtures)("$name cache configuration boundaries", (fixture) => {
    test.each([{}, { ttl: 1000 }])("uses subclass read methods when cache=%j omits enabledMethods", async (cache) => {
        const sendRequest = jest.fn(async () => success(fixture.result));
        const { provider, read } = fixture.create(primary, { cache }, { sendRequest });
        try {
            await expect(read()).resolves.toEqual(fixture.result);
            await expect(read()).resolves.toEqual(fixture.result);
            expect(sendRequest).toHaveBeenCalledTimes(1);
            expect(provider.getCacheStats().size).toBe(1);
        } finally {
            provider.destroy();
        }
    });
    test.each([undefined, new Set<string>(), new Set<string>(["other_read_method"])])(
        "does not cache when omitted entirely or explicitly disabled (%s)",
        async (methods) => {
            const sendRequest = jest.fn(async () => success(fixture.result));
            const config = methods === undefined ? {} : { cache: { enabledMethods: methods } };
            const { provider, read } = fixture.create(primary, config, { sendRequest });
            try {
                await read();
                await read();
                expect(sendRequest).toHaveBeenCalledTimes(2);
                expect(provider.getCacheStats().size).toBe(0);
            } finally {
                provider.destroy();
            }
        }
    );
    test("honors custom TTL while using the default read-method set", async () => {
        const now = jest.spyOn(Date, "now").mockReturnValue(1_000);
        const sendRequest = jest.fn(async () => success(fixture.result));
        const { provider, read } = fixture.create(
            primary,
            { cache: { ttl: 1000, customTtl: new Map([[fixture.method, 5]]) } },
            { sendRequest }
        );
        try {
            await read();
            await read();
            expect(sendRequest).toHaveBeenCalledTimes(1);
            now.mockReturnValue(1_006);
            await read();
            expect(sendRequest).toHaveBeenCalledTimes(2);
        } finally {
            provider.destroy();
        }
    });
    test("preserves explicit enabled methods, cache expiry and clearCache", async () => {
        const now = jest.spyOn(Date, "now").mockReturnValue(1_000);
        const sendRequest = jest.fn(async () => success(fixture.result));
        const { provider, read } = fixture.create(
            primary,
            { cache: { ttl: 1000, enabledMethods: new Set([fixture.method]) } },
            { sendRequest }
        );
        try {
            await read();
            await read();
            expect(sendRequest).toHaveBeenCalledTimes(1);
            now.mockReturnValue(2_001);
            await read();
            expect(sendRequest).toHaveBeenCalledTimes(2);
            provider.clearCache();
            await read();
            expect(sendRequest).toHaveBeenCalledTimes(3);
        } finally {
            provider.destroy();
        }
    });
});

describe.each(fixtures)("$name same-call read failover", (fixture) => {
    test.each([true, false])("tries each endpoint within the default attempt budget with monitoring %s", async (monitor) => {
        const third = "https://third.invalid";
        const requests: string[] = [];
        const sendRequest = async (request: ISimpleHTTPRequest) => {
            requests.push(request.url);
            if (request.url !== third) throw nativeFetchFailure({ code: "ECONNREFUSED" });
            return success(fixture.result);
        };
        const { provider, read } = fixture.create([primary, secondary, third], {
            multiProvider: monitor ? {} : undefined, retry: { baseDelay: 0 },
        }, { sendRequest });
        try {
            await expect(read()).resolves.toEqual(fixture.result);
            expect(requests).toEqual([primary, secondary, third]);
            expect(provider.getProviderHealth().every(endpoint => endpoint.isHealthy)).toBe(true);
            await expect(read()).resolves.toEqual(fixture.result);
            expect(requests.slice(3)).toEqual([primary, secondary, third]);
        } finally {
            provider.destroy();
        }
    });
    test("retries the preferred endpoint after all healthy endpoints have failed once", async () => {
        const requests: string[] = [];
        const sendRequest = async (request: ISimpleHTTPRequest) => {
            requests.push(request.url);
            if (requests.length < 3) throw new Error("ECONNRESET");
            return success(fixture.result);
        };
        const { provider, read } = fixture.create([primary, secondary], {
            multiProvider: {}, retry: { baseDelay: 0 },
        }, { sendRequest });
        try {
            await expect(read()).resolves.toEqual(fixture.result);
            expect(requests).toEqual([primary, secondary, primary]);
        } finally {
            provider.destroy();
        }
    });
    test("reselects a healthy endpoint within the first retry budget", async () => {
        const requests: ISimpleHTTPRequest[] = [];
        const sendRequest = jest.fn(async (request: ISimpleHTTPRequest) => {
            requests.push(request);
            if (request.url === primary) throw new Error("ECONNRESET");
            return success(fixture.result);
        });
        const { provider, read } = fixture.create([primary, secondary], retryConfig, { sendRequest });
        try {
            await expect(read()).resolves.toEqual(fixture.result);
            expect(requests.map((request) => request.url)).toEqual([primary, secondary]);
            expect(requests.map((request) => JSON.parse(String(request.body)))).toEqual([
                { jsonrpc: "2.0", method: fixture.method, params: [], id: "1" },
                { jsonrpc: "2.0", method: fixture.method, params: [], id: "1" },
            ]);
            expect(provider.getProviderHealth().find((health) => health.url === primary)?.isHealthy).toBe(false);
            await expect(read()).resolves.toEqual(fixture.result);
            expect(requests.map((request) => request.url)).toEqual([primary, secondary, secondary]);
        } finally {
            provider.destroy();
        }
    });
    test("combines default caching and same-call failover without another HTTP request on cache hit", async () => {
        const requests: string[] = [];
        const sendRequest = jest.fn(async (request: ISimpleHTTPRequest) => {
            requests.push(request.url);
            if (request.url === primary) throw new Error("ECONNRESET");
            return success(fixture.result);
        });
        const { provider, read } = fixture.create([primary, secondary], { ...retryConfig, cache: {} }, { sendRequest });
        try {
            await expect(read()).resolves.toEqual(fixture.result);
            await expect(read()).resolves.toEqual(fixture.result);
            expect(requests).toEqual([primary, secondary]);
            expect(provider.getCacheStats().size).toBe(1);
        } finally {
            provider.destroy();
        }
    });
    test.each(["ECONNREFUSED", "ECONNRESET"])(
        "fails over within the call when native fetch reports %s only on error.cause",
        async (code) => {
            const requests: string[] = [];
            const sendRequest = jest.fn(async (request: ISimpleHTTPRequest) => {
                requests.push(request.url);
                if (request.url === primary) throw nativeFetchFailure({ code });
                return success(fixture.result);
            });
            const { provider, read } = fixture.create([primary, secondary], retryConfig, { sendRequest });
            try {
                await expect(read()).resolves.toEqual(fixture.result);
                expect(requests).toEqual([primary, secondary]);
            } finally {
                provider.destroy();
            }
        }
    );
    test.each([true, false])("recognizes Bun connection refusal for ordinary reads only when configured: %s", async (enabled) => {
        const requests: string[] = [];
        const sendRequest = jest.fn(async (request: ISimpleHTTPRequest) => {
            requests.push(request.url);
            if (request.url === primary) throw Object.assign(new TypeError("Unable to connect"), { code: "ConnectionRefused" });
            return success(fixture.result);
        });
        const cfg: ClientConfig = { ...retryConfig, retry: { ...retryConfig.retry,
            retryableErrors: enabled ? ["ECONNREFUSED"] : ["ETIMEDOUT"] } };
        const { provider, read } = fixture.create([primary, secondary], cfg, { sendRequest });
        try {
            if (enabled) await expect(read()).resolves.toEqual(fixture.result);
            else await expect(read()).rejects.toThrow("Unable to connect");
            expect(requests).toEqual(enabled ? [primary, secondary] : [primary]);
        } finally { provider.destroy(); }
    });
    test("does not retry a native fetch failure whose cause is not a configured network error", async () => {
        const sendRequest = jest.fn(async (_request: ISimpleHTTPRequest) => {
            throw nativeFetchFailure({ code: "ERR_INVALID_URL", message: "Invalid URL" });
        });
        const { provider, read } = fixture.create([primary, secondary], retryConfig, { sendRequest });
        try {
            await expect(read()).rejects.toThrow("fetch failed");
            expect(sendRequest).toHaveBeenCalledTimes(1);
        } finally {
            provider.destroy();
        }
    });
    test.each([
        { error: "ECONNRESET", attempts: 1 },
        { error: "invalid request parameters", attempts: 2 },
    ])("does not extend retry policy for $error / maxAttempts=$attempts", async ({ error, attempts }) => {
        const sendRequest = jest.fn(async (_request: ISimpleHTTPRequest) => {
            throw new Error(error);
        });
        const { provider, read } = fixture.create(
            [primary, secondary],
            { ...retryConfig, retry: { ...retryConfig.retry, maxAttempts: attempts } },
            { sendRequest }
        );
        try {
            await expect(read()).rejects.toThrow(error);
            expect(sendRequest).toHaveBeenCalledTimes(1);
            expect(sendRequest.mock.calls[0][0].url).toBe(primary);
        } finally {
            provider.destroy();
        }
    });
});

test("does not add endpoint replay or caching to existing write retry behavior (synthetic transport only)", async () => {
    const requests: string[] = [];
    const sendRequest = jest.fn(async (request: ISimpleHTTPRequest) => {
        requests.push(request.url);
        throw new Error("ECONNRESET");
    });
    const provider = new CoordinatorEdgeRpcProvider(
        [primary, secondary],
        {
            ...retryConfig,
            cache: { enabledMethods: new Set([CoordinatorEdgeRPCCommand.RegisterUser]) },
        },
        { sendRequest }
    );
    try {
        // No signer, wallet, funds, or real endpoint: the IHTTPClient rejects all
        // calls and records only synthetic request metadata.
        await expect(
            provider.registerUser({ fingerprint: "synthetic", public_key_param: "synthetic" })
        ).rejects.toThrow("ECONNRESET");
        expect(requests).toEqual([primary, primary]);
        expect(provider.getCacheStats().size).toBe(0);
    } finally {
        provider.destroy();
    }
});

test("does not replay a write when native fetch reports a reset only on error.cause (synthetic transport only)", async () => {
    const requests: string[] = [];
    const sendRequest = jest.fn(async (request: ISimpleHTTPRequest) => {
        requests.push(request.url);
        throw nativeFetchFailure({ code: "ECONNRESET" });
    });
    const provider = new CoordinatorEdgeRpcProvider([primary, secondary], retryConfig, { sendRequest });
    try {
        await expect(
            provider.registerUser({ fingerprint: "synthetic", public_key_param: "synthetic" })
        ).rejects.toThrow("fetch failed");
        expect(requests).toEqual([primary]);
    } finally {
        provider.destroy();
    }
});
