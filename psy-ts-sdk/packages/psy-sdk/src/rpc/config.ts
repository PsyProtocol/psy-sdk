/**
 * Cache configuration interface
 */
export interface CacheConfig {
    /** Cache TTL in milliseconds (default: 60000) */
    ttl?: number;
    /** Maximum cache size (default: 1000) */
    maxSize?: number;
    /** Methods to enable caching for (default: all read methods) */
    enabledMethods?: Set<string>;
    /** Custom TTL for specific methods */
    customTtl?: Map<string, number>;
}

/**
 * Retry configuration interface
 */
export interface RetryConfig {
    /** Maximum retry attempts (default: 3) */
    maxAttempts?: number;
    /** Base delay in milliseconds (default: 1000) */
    baseDelay?: number;
    /** Maximum delay in milliseconds (default: 30000) */
    maxDelay?: number;
    /** Backoff multiplier (default: 2) */
    backoffMultiplier?: number;
    /** Retryable error types (default: network and timeout errors) */
    retryableErrors?: string[];
    /** Enable jitter to prevent thundering herd (default: true) */
    jitter?: boolean;
}

/**
 * Multi-provider configuration interface
 */
export interface MultiProviderConfig {
    /** Load balancing strategy (default: 'failover') */
    strategy?: "failover" | "round-robin" | "fastest" | "parallel-first" | "quorum";
    /** Required agreement for quorum reads. Defaults to a majority of configured weight. */
    quorum?: number;
    /** Positive integer votes by URL. Unlisted endpoints have weight one. */
    weights?: Readonly<Record<string, number>>;
    /** Stagger parallel requests in URL order by this many milliseconds. */
    stallTimeout?: number;
    /** Health check interval in milliseconds (default: 30000) */
    healthCheckInterval?: number;
    /** Health check timeout in milliseconds (default: 5000) */
    healthCheckTimeout?: number;
    /** Per-attempt deadline for non-parallel reads in milliseconds (default: 10000) */
    requestTimeout?: number;
    /** Parallel request timeout in milliseconds (default: 10000) */
    parallelRequestTimeout?: number;
    /** Max consecutive failures before marking unhealthy (default: 3) */
    maxConsecutiveFailures?: number;
}

/**
 * Enhanced client configuration interface
 */
export interface ClientConfig {
    cache?: CacheConfig;
    retry?: RetryConfig;
    multiProvider?: MultiProviderConfig;
}

/**
 * Provider health status interface
 */
export interface ProviderHealth {
    url: string;
    isHealthy: boolean;
    consecutiveFailures: number;
    lastResponseTime: number;
    lastChecked: number;
}
