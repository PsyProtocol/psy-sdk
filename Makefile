check:
	@cargo check --workspace --all-targets --tests --benches --examples --bins
	@cd psy-ts-sdk && pnpm install && pnpm --filter @psy-protocol/psy-sdk run type-check

build:
	@cd psy-ts-sdk && pnpm install && pnpm --filter @psy-protocol/psy-sdk run build

# Incremental prover compilation and faster Brotli for local SDK builds.
.PHONY: build-fast
build-fast: export PSY_WASM_BROTLI_FAST = 1
build-fast: export PSY_WASM_INCREMENTAL = 1
build-fast: build

# Each stage has its own compile-time network magic (localhost=CF69, testnet=C169, mainnet=C069),
# so WASM bundles must be built with the target PSY_NETWORK.
PSY_NETWORK ?= testnet
export PSY_NETWORK

wasm-build:
	@cd psy-ts-sdk && pnpm --filter @psy-protocol/psy-sdk run encode:wasm
