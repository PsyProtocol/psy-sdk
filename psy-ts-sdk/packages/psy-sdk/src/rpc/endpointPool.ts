/// <reference lib="es2021.promise" />
import { PsyError, isError } from "../core/errors";
import type { MultiProviderConfig, ProviderHealth } from "./config";
import { PsyJSON } from "../utils/json";
import { sleep, withDeadline } from "./retry";

type Send<T> = (url: string, signal?: AbortSignal) => Promise<T>;

// JSON object order may differ across nodes. Preserve array order and integer precision.
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical);
    if (!value || typeof value !== "object") return value;
    const fields = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(fields).sort().map(key => [key, canonical(fields[key])]));
}

export class EndpointPool {
    private readonly weights = new Map<string, number>();
    private readonly quorum: number;
    private readonly health = new Map<string, ProviderHealth>();
    private readonly probes = new Map<string, AbortController>();
    private index = 0;
    private timer?: ReturnType<typeof setInterval>;

    constructor(private readonly urls: string[], private readonly config: MultiProviderConfig | undefined, probe: Send<unknown>) {
        if (!urls.length) throw new PsyError("INVALID_ARGUMENT", "At least one RPC URL is required");
        let total = 0;
        for (const url of urls) {
            const weight = config?.weights?.[url] ?? 1;
            if (!Number.isSafeInteger(weight) || weight < 1) throw new PsyError("INVALID_ARGUMENT", "Invalid provider weight");
            this.weights.set(url, weight);
            total += weight;
            this.health.set(url, { url, isHealthy: true, consecutiveFailures: 0, lastResponseTime: 0, lastChecked: 0 });
        }
        this.quorum = config?.strategy === "quorum" ? config.quorum ?? Math.floor(total / 2) + 1 : 1;
        if (!Number.isSafeInteger(total) || !Number.isSafeInteger(this.quorum) || this.quorum < 1 || this.quorum > total) {
            throw new PsyError("INVALID_ARGUMENT", "Invalid provider quorum for configured endpoints");
        }
        if (config && urls.length > 1) {
            this.timer = setInterval(() => {
                for (const url of urls) {
                    if (this.probes.has(url)) continue;
                    const controller = new AbortController();
                    this.probes.set(url, controller);
                    void this.track(url, () => withDeadline(config.healthCheckTimeout ?? 5000, controller.signal,
                        signal => probe(url, signal)), controller.signal)
                        .catch(() => {}).finally(() => this.probes.delete(url));
                }
            }, config.healthCheckInterval ?? 30000);
            this.timer.unref?.();
        }
    }

    private async track<T>(url: string, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
        const health = this.health.get(url)!;
        const start = Date.now();
        try {
            const result = await run();
            if (!signal?.aborted) {
                health.lastChecked = Date.now();
                health.lastResponseTime = health.lastChecked - start;
                health.consecutiveFailures = 0;
                health.isHealthy = true;
            }
            return result;
        } catch (error) {
            if (!signal?.aborted && !isError(error, "RPC_ERROR")) {
                health.lastChecked = Date.now();
                if (++health.consecutiveFailures >= (this.config?.maxConsecutiveFailures ?? 3)) health.isHealthy = false;
            }
            throw error;
        }
    }

    private candidates(): string[] {
        const healthy = this.urls.filter(url => this.health.get(url)!.isHealthy);
        return healthy.length ? healthy : this.urls;
    }

    selectProvider(tried = new Set<string>()): string {
        if (!this.config) return this.urls[0];
        let urls = this.candidates();
        const fresh = urls.filter(url => !tried.has(url));
        if (fresh.length) urls = fresh;
        else tried.clear();
        switch (this.config.strategy) {
            case "round-robin": return urls[this.index++ % urls.length];
            case "fastest": return urls.reduce((a, b) =>
                this.health.get(a)!.lastResponseTime <= this.health.get(b)!.lastResponseTime ? a : b);
            default: return urls[0];
        }
    }

    async request<T>(url: string, send: Send<T>, signal?: AbortSignal, readOnly = true): Promise<T> {
        if (!readOnly || !this.config) return this.track(url, () => send(url, signal), signal);
        const run = (endpoint: string, timeout: number, parent?: AbortSignal) =>
            this.track(endpoint, () => withDeadline(timeout, parent, child => send(endpoint, child)), parent);
        if (this.config.strategy !== "parallel-first" && this.config.strategy !== "quorum") {
            return run(url, this.config.requestTimeout ?? 10000, signal);
        }
        const timeout = this.config.parallelRequestTimeout ?? 10000;
        const group = new AbortController();
        const cancel = () => group.abort(signal?.reason);
        if (signal?.aborted) throw signal.reason;
        signal?.addEventListener("abort", cancel);
        const votes = new Map<string, number>();
        const stagger = this.config.stallTimeout ?? 0;
        const disagreement = new PsyError("QUORUM_NOT_REACHED", "RPC providers did not reach quorum");
        try {
            return await Promise.any(this.candidates().map(async (endpoint, index) => {
                if (index && stagger > 0) await sleep(index * stagger, group.signal);
                const value = await run(endpoint, timeout, group.signal);
                if (this.quorum === 1) return value;
                const key = PsyJSON.stringify(canonical(value));
                const weight = (votes.get(key) ?? 0) + this.weights.get(endpoint)!;
                votes.set(key, weight);
                if (weight < this.quorum) throw disagreement;
                return value;
            }));
        } catch (error) {
            if (signal?.aborted) throw signal.reason;
            if (error instanceof AggregateError) {
                const errors = error.errors.filter(e => e !== disagreement);
                throw errors.find(e => isError(e, "RPC_ERROR")) ?? errors[0] ?? disagreement;
            }
            throw error;
        } finally {
            signal?.removeEventListener("abort", cancel);
            group.abort();
        }
    }

    getProviderHealth(): ProviderHealth[] {
        return Array.from(this.health.values(), entry => ({ ...entry }));
    }

    destroy(): void {
        clearInterval(this.timer);
        for (const probe of this.probes.values()) probe.abort();
    }
}
