import { initSync } from "./psy_prover";
import { getWasmBinary } from "./generated/wasm-binary";

let isWasmInitialized = false;

// Synchronous WASM initialization function
export function initWasmSync(): void {
    if (isWasmInitialized) {
        return;
    }

    try {
        // Initialize synchronously with pre-compiled binary data
        initSync({ module: getWasmBinary() });
        isWasmInitialized = true;

        console.log("WASM initialized synchronously from binary data");
    } catch (error) {
        console.error("Failed to initialize WASM:", error);
        throw error;
    }
}
