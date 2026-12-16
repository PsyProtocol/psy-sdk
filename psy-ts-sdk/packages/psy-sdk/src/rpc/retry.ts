import { PsyError, isError } from "../core/errors";
import type { RetryConfig } from "./config";

const networkErrors = [
    "ECONNREFUSED", "ENOTFOUND", "ECONNRESET", "ETIMEDOUT",
    "NetworkError", "TimeoutError", "AbortError", "fetch failed",
];

export async function withRetry<T>(
    request: () => Promise<T>,
    config: RetryConfig = {},
    signal?: AbortSignal
): Promise<T> {
    const {
        maxAttempts = 3, baseDelay = 1000, maxDelay = 30000,
        backoffMultiplier = 2, retryableErrors = networkErrors, jitter = true,
    } = config;
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new PsyError("INVALID_ARGUMENT", "Invalid retry count");
    for (let attempt = 0; ; attempt++) {
        if (signal?.aborted) {
            if (signal.reason instanceof Error) throw signal.reason;
            throw Object.assign(new Error("Request aborted"), { name: "AbortError" });
        }
        try {
            return await request();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const retryTransport = config.retryableErrors === undefined &&
                (isError(error, "NETWORK_ERROR") || isError(error, "TIMEOUT") || isError(error, "BAD_DATA"));
            if (isError(error, "RPC_ERROR") || signal?.aborted || attempt + 1 >= maxAttempts ||
                (!retryTransport && !retryableErrors.some(code => message.includes(code)))) throw error;

            const delay = Math.min(baseDelay * backoffMultiplier ** attempt, maxDelay);
            const factor = jitter ? 0.75 + Math.random() * 0.5 : 1;
            await sleep(delay * factor, signal);
        }
    }
}

export async function withDeadline<T>(ms: number, parent: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>, lifetime?: AbortSignal) {
    const controller = new AbortController();
    const cancel = () => controller.abort(parent?.reason);
    const destroy = () => controller.abort(lifetime?.reason);
    if (parent?.aborted) throw parent.reason;
    if (lifetime?.aborted) throw lifetime.reason;
    parent?.addEventListener("abort", cancel);
    lifetime?.addEventListener("abort", destroy);
    const timer = setTimeout(() => controller.abort(new PsyError("TIMEOUT", "TimeoutError: RPC deadline exceeded")), ms);
    const { signal } = controller;
    try {
        const aborted = new Promise<never>((_, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
        return await Promise.race([run(signal), aborted]);
    } finally {
        clearTimeout(timer);
        parent?.removeEventListener("abort", cancel);
        lifetime?.removeEventListener("abort", destroy);
        controller.abort();
    }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const cancel = () => {
            clearTimeout(timer);
            reject(signal?.reason ?? new Error("Request aborted"));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", cancel);
            resolve();
        }, ms);
        signal?.addEventListener("abort", cancel, { once: true });
    });
}
