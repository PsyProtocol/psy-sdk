import { PsyError } from "../core/errors";
import type { RpcConfig, ClientConfig } from "./provider";

export function readMethods(commands: Record<string, string>, ...extra: string[]): Set<string> {
    const queries = Object.values(commands).filter(method => method.startsWith("psy_get_"));
    return new Set([...queries, ...extra]);
}

export function createProviders<T extends { destroy(): void }>(configs: RpcConfig[], Client: new (urls: string[], options?: ClientConfig) => T, options?: ClientConfig): Map<number, T> {
    const providers = new Map<number, T>();
    try {
        for (const { id, rpc_url } of configs) {
            if (providers.has(id)) throw new PsyError("INVALID_ARGUMENT", `Duplicate RPC provider id ${id}`);
            providers.set(id, new Client(rpc_url, options));
        }
        return providers;
    } catch (error) {
        for (const provider of providers.values()) provider.destroy();
        throw error;
    }
}

export function requireProvider<T>(providers: Map<number, T>, id: number, code: "REALM_NOT_FOUND" | "PROVIDER_NOT_FOUND" = "PROVIDER_NOT_FOUND"): T {
    const provider = providers.get(id);
    if (!provider) throw new PsyError(code, `No RPC provider configured for id ${id}`);
    return provider;
}

// Command keys use PascalCase and the public RPC methods use camelCase.
// Install once on the prototype, but resolve the provider on every invocation.
export function forwardCommands<Router, Api extends Record<keyof Api, (...args: never[]) => unknown>>(
    prototype: Router,
    commands: Record<Capitalize<keyof Api & string>, string>,
    select: (router: Router, method: keyof Api, args: unknown[]) => Api
): void {
    for (const command of Object.keys(commands)) {
        const method = (command[0].toLowerCase() + command.slice(1)) as keyof Api;
        Object.defineProperty(prototype, method, {
            configurable: true,
            writable: true,
            value(this: Router, ...args: unknown[]) {
                const provider = select(this, method, args);
                return Reflect.apply(provider[method], provider, args);
            },
        });
    }
}
