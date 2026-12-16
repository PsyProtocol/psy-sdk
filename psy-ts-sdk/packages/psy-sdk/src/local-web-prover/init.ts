import init, { initSync } from "./psy_prover";
import { wasmInitializer } from "../wasm/loader";
import * as source from "./generated/wasm-binary";

const { initialize: initWasmSync, preload: preloadProver } = wasmInitializer(source, init, initSync);
export { preloadProver, initWasmSync };
