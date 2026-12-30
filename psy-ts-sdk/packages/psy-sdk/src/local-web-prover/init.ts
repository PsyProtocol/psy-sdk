import init, { initSync } from "./psy_prover";
import { wasmInitializer } from "../wasm/loader";
import * as source from "./generated/wasm-binary";
export {
    DEFAULT_PROVER_NETWORK,
    PROVER_NETWORK_MAGICS,
    SUPPORTED_PROVER_NETWORKS,
    getProverNetworkWasmUrl,
    type ProverNetworkName,
} from "./generated/prover-networks";

const { initialize: initWasmSync, preload: preloadProver } = wasmInitializer(source, init, initSync);
export { preloadProver, initWasmSync };
