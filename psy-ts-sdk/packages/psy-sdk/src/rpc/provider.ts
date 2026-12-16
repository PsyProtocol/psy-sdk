import { FetchHTTPClient, IHTTPClient } from "../http";
import { sendRpc } from "./transport";
import { RpcCache } from "./cache";
import type { ClientConfig, ProviderHealth } from "./config";
import { EndpointPool } from "./endpointPool";
import { withRetry } from "./retry";

export type { CacheConfig, ClientConfig, MultiProviderConfig, ProviderHealth, RetryConfig } from "./config";

export class RpcConfig {
    constructor(public id: number, public rpc_url: string[]) {}
}

export abstract class Provider {
    protected httpClient: IHTTPClient;
    protected urls: string[];
    protected config: ClientConfig;

    private readonly cache?: RpcCache;
    private readonly pool: EndpointPool;

    protected abstract getReadOnlyMethods(): Set<string>;

    protected abstract getHealthCheckMethod(): string;

    constructor(
        urlOrUrls: string | string[],
        configOrHttpClient?: ClientConfig | IHTTPClient,
        httpClient?: IHTTPClient
    ) {
        this.urls = typeof urlOrUrls === "string" ? [urlOrUrls] : [...new Set(urlOrUrls)];
        if (configOrHttpClient && "sendRequest" in configOrHttpClient) {
            this.httpClient = configOrHttpClient;
            this.config = {};
        } else {
            this.config = configOrHttpClient ?? {};
            this.httpClient = httpClient ?? new FetchHTTPClient();
        }
        if (this.config.cache) this.cache = new RpcCache(this.config.cache);
        this.pool = new EndpointPool(this.urls, this.config.multiProvider, (url, signal) =>
            this.directRpc(url, this.getHealthCheckMethod(), [], "1", "2.0", signal)
        );
    }

    protected async directRpc<T>(url: string, method: string, params: any, id = "1", jsonrpc = "2.0", signal?: AbortSignal): Promise<T> {
        return sendRpc(this.httpClient, url, { method, params, id, jsonrpc }, { signal });
    }

    protected async rpc<T>(
        method: string,
        params: unknown,
        id = "1",
        jsonrpc = "2.0",
        headers?: Record<string, string>,
        signal?: AbortSignal
    ): Promise<T> {
        return this.rpc_with_url<T>(this.pool.selectProvider(), method, params, id, jsonrpc, headers, signal);
    }

    protected async rpc_with_url<T>(
        url: string,
        method: string,
        params: unknown,
        id = "1",
        jsonrpc = "2.0",
        headers?: Record<string, string>,
        signal?: AbortSignal
    ): Promise<T> {
        const send = (endpoint: string, signal?: AbortSignal) => headers
            ? sendRpc<T>(this.httpClient, endpoint, { method, params, id, jsonrpc }, { headers, signal })
            : this.directRpc<T>(endpoint, method, params, id, jsonrpc, signal);
        const readOnly = this.getReadOnlyMethods().has(method);
        const tried = new Set<string>();
        const load = () => withRetry(() => {
            if (tried.size) url = this.pool.selectProvider(tried);
            tried.add(url);
            return this.pool.request(url, send, signal, readOnly);
        }, readOnly ? this.config.retry : { maxAttempts: 1 }, signal);
        // Abortable polling must observe fresh state even when normal reads are cached.
        return this.cache && readOnly && !signal
            ? this.cache.read(method, params, load)
            : load();
    }

    public clearCache(): void {
        this.cache?.clear();
    }

    public getCacheStats(): { size: number; maxSize: number; hitRate?: number } {
        return { size: this.cache?.size ?? 0, maxSize: this.cache?.maxSize ?? 1000 };
    }

    public getProviderHealth(): ProviderHealth[] {
        return this.pool.getProviderHealth();
    }

    public destroy(): void {
        this.pool.destroy();
        this.clearCache();
    }
}
