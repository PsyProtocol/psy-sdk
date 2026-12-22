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

# WASM 的 magic 来自编译期选中的阶段。localhost 与 testnet 同 magic，
# 所以这里出的包两个阶段通用；mainnet 需要单独出包。
PSY_NETWORK ?= testnet
export PSY_NETWORK

wasm-build:
	@cd psy-ts-sdk && pnpm --filter @psy-protocol/psy-sdk run encode:wasm
