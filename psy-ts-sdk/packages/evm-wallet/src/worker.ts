/**
 * @psy-protocol/evm-wallet/worker — the prover Web Worker module.
 *
 * Keep expensive proving off the main thread. Raw WASM calls and SDK methods
 * for the same configuration must use the same wallet session.
 */
import { PsyJSON } from "@psy-protocol/psy-sdk/rpc";
import { PsyWasmWebProverProvider } from "@psy-protocol/psy-sdk/prover";
import {
  deserializeWasmValue,
  serializeWasmValue,
  type SerializedWasmValue,
  type WasmWorkerRequest,
} from "./prover/wasm-codec";

const providers = new Map<string, PsyWasmWebProverProvider>();

function getProvider(configJson: string): PsyWasmWebProverProvider {
  let provider = providers.get(configJson);
  if (!provider) {
    provider = new PsyWasmWebProverProvider(PsyJSON.parse(configJson));
    providers.set(configJson, provider);
  }
  return provider;
}

const STATIC_WASM_METHODS = new Set(["prove_private_note_inclusion_json"]);

async function runRequest(
  message: WasmWorkerRequest,
): Promise<SerializedWasmValue> {
  const provider = getProvider(message.configJson);
  const args = (message.args ?? []).map(deserializeWasmValue);
  let result: unknown;
  if (message.mode === "static" || STATIC_WASM_METHODS.has(message.method)) {
    result = await provider.runWasmServerCall((server) => {
      const fn = ((server as unknown) as Record<string, unknown>)[message.method];
      if (typeof fn !== "function") {
        throw new Error(`WASM static server does not expose ${message.method}`);
      }
      return (fn as (...a: unknown[]) => unknown).apply(server, args);
    });
  } else {
    const fn = (provider as unknown as Record<string, unknown>)[message.method];
    if (typeof fn !== "function") {
      const methods = Object.getOwnPropertyNames(
        Object.getPrototypeOf(provider),
      )
        .filter((m) => m !== "constructor")
        .slice(0, 30)
        .join(",");
      throw new Error(
        `WASM provider does not expose ${message.method} (surface: ${methods})`,
      );
    }
    result = await (fn as (...a: unknown[]) => unknown).apply(provider, args);
  }
  return serializeWasmValue(result);
}

self.onmessage = (event: MessageEvent<WasmWorkerRequest>) => {
  const message = event.data;
  void (async () => {
    try {
      const result = await runRequest(message);
      (self as unknown as Worker).postMessage({ id: message.id, ok: true, result });
    } catch (error) {
      console.error(
        `[psy-diag] FAILED req id=${message.id} method=${message.method}`,
        error,
      );
      (self as unknown as Worker).postMessage({
        id: message.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();
};

export {};
