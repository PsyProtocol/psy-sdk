import type { CacheConfig } from "./config";
import { PsyJSON } from "../utils/json";

export class RpcCache {
    private readonly entries = new Map<string, { value: unknown; expires: number }>();
    private readonly latestRead = new Map<string, symbol>();
    readonly maxSize: number;

    constructor(private readonly config: CacheConfig) {
        this.maxSize = config.maxSize ?? 1000;
    }

    async read<T>(method: string, params: unknown, load: () => Promise<T>): Promise<T> {
        const { enabledMethods, customTtl, ttl = 60000 } = this.config;
        if (this.maxSize <= 0 || (enabledMethods && !enabledMethods.has(method))) return load();

        const key = `${method}:${PsyJSON.stringify(params)}`;
        const entry = this.entries.get(key);
        if (entry && Date.now() <= entry.expires) return entry.value as T;
        this.entries.delete(key);

        const token = Symbol();
        this.latestRead.set(key, token);
        try {
            const value = await load();
            if (this.latestRead.get(key) !== token) return value;
            if (this.entries.size >= this.maxSize && !this.entries.has(key)) {
                const oldest = this.entries.keys().next().value;
                if (oldest !== undefined) this.entries.delete(oldest);
            }
            this.entries.set(key, { value, expires: Date.now() + (customTtl?.get(method) ?? ttl) });
            return value;
        } finally {
            if (this.latestRead.get(key) === token) this.latestRead.delete(key);
        }
    }

    get size(): number {
        return this.entries.size;
    }

    clear(): void {
        this.entries.clear();
        this.latestRead.clear();
    }
}
