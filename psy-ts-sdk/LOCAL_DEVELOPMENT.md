# Local Development Setup

This guide covers how to build and use `psy-sdk` with local dependencies (compiler, prover, downstream consumers).

## Workspace packages

| Package | Name | Purpose |
|---|---|---|
| `packages/psy-sdk` | `@psy-protocol/psy-sdk` | Main SDK: RPC clients, wallet provider, local web prover, local web compiler WASM |
| `packages/contract-sdk` | `@psy-protocol/contract-sdk` | Contract codegen + runtime (`AbiConverter`, `Contract`, `SDKGenerator`) |

## WASM binary sources

The prover lives in this repository’s `psy-rust-sdk`. The compiler lives in the sibling `psy-compiler/psy-wasm`. Set `PSY_COMPILER_DIR` to the compiler repository root to change its location. Compiler source changes must be committed for the provenance check.

From `psy-ts-sdk`, run either producer independently or use the full SDK build below.

```bash
pnpm --filter @psy-protocol/psy-sdk run build:wasm
pnpm --filter @psy-protocol/psy-sdk run build:wasm-compiler
```

Use `make build-fast` for local SDK iteration. It enables release incremental compilation for the `psy_rust_sdk` crate and packages raw WASM plus quality-4 Brotli assets. `make build` uses standard release compilation and Brotli quality 11. Each quality has its own cache entry, so switching between the two builds preserves both caches.

Both producers use Cargo’s incremental checks and generate web bindings shared by browsers and Node.js. `make wasm-build` from the repository root runs both after pnpm dependencies are installed. A full build also caches Brotli output. The package’s `.cache/psy-wasm` directory survives `pnpm run clean`. Remove it to force binding generation and compression. Cargo still manages its own target directory.

### Incremental Rust builds

For repeated edits to the Rust prover, enable Cargo’s incremental compilation for the local crate. Run the same command after each edit so Cargo can reuse its cache.

```sh
# From psy-ts-sdk, rebuild only the prover bindings
CARGO_INCREMENTAL=1 pnpm --filter @psy-protocol/psy-sdk run build:wasm

# Or rebuild the complete SDK including dist
CARGO_INCREMENTAL=1 pnpm --filter @psy-protocol/psy-sdk run build
```

The first run creates additional files under the Cargo target directory. Changing this setting can trigger a rebuild and change the resulting WASM bytes. Leave it unset for release builds. A change to the WASM bytes also requires fresh bindings and compression. This setting does not skip Rust build scripts when their inputs change.

### Full SDK build

```bash
# Build WASM binaries + TypeScript (from local sources):
pnpm --filter @psy-protocol/psy-sdk run build

# Then rebuild contract-sdk:
pnpm --filter @psy-protocol/contract-sdk run build

# Or build everything:
pnpm run build
```

## Using local psy-sdk in downstream repos

### psy-wallet

```bash
# Option 1: file: dependency in psy-wallet/package.json
"@psy-protocol/psy-sdk": "file:../psy-sdk/psy-ts-sdk/packages/psy-sdk",
"@psy-protocol/contract-sdk": "file:../psy-sdk/psy-ts-sdk/packages/contract-sdk",

# Option 2: pnpm link
cd $HOME/Projects/psy-sdk/psy-ts-sdk/packages/psy-sdk
pnpm link --global

cd $HOME/Projects/psy-wallet
pnpm link --global @psy-protocol/psy-sdk
pnpm run build:dev
```

### psy-explorer (in parth-generic-v1)

```bash
# In parth-generic-v1/client_prover/psy_explorer/package.json:
"@psy-protocol/psy-sdk": "file:../../psy-sdk/psy-ts-sdk/packages/psy-sdk",
"@psy-protocol/contract-sdk": "file:../../psy-sdk/psy-ts-sdk/packages/contract-sdk",
```

Or use pnpm link as above, then `pnpm install` in the explorer directory.

### psy-ide (in parth-generic-v1)

```bash
# In parth-generic-v1/client_prover/psy_ide/frontend/package.json:
"@psy-protocol/psy-sdk": "file:../../../../psy-sdk/psy-ts-sdk/packages/psy-sdk",
"@psy-protocol/contract-sdk": "file:../../../../psy-sdk/psy-ts-sdk/packages/contract-sdk",
```

## Quick local development workflow

```bash
# 1. Build the SDK including both WASM modules
cd $HOME/Projects/psy-sdk/psy-ts-sdk
pnpm --filter @psy-protocol/psy-sdk run build

# 2. Rebuild contract-sdk:
pnpm --filter @psy-protocol/contract-sdk run build

# 3. Rebuild downstream:
cd $HOME/Projects/psy-wallet && pnpm run build:dev
# or
cd $HOME/Projects/parth-generic-v1/client_prover/psy_explorer && pnpm run build
cd $HOME/Projects/parth-generic-v1/client_prover/psy_ide/frontend && bun run build
```

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PSY_COMPILER_DIR` | (auto-detected) | Override path to the compiler crate directory |

## Common pitfalls

1. **Stale WASM**: `pnpm run compile` only builds TypeScript and packages existing assets. Use `pnpm run build` after Rust or configuration changes. Leave `SKIP_WASM_PACK` unset for automatic checks.
2. **pnpm install after link**: After `pnpm link --global @psy-protocol/psy-sdk`, downstream repos need `pnpm install` to resolve the link.
3. **TypeScript version mismatch**: psy-sdk and contract-sdk use `typescript ~4.9.5`. If you see type errors across packages, ensure the right TS version is active per workspace.
4. **wasm-pack auto-install disabled**: `--mode no-install` is passed to wasm-pack. The wasm-bindgen CLI version required by Cargo.lock must already be available from the wasm-pack cache or as a matching `wasm-bindgen` on PATH; the flag stops automatic binary installation and `cargo install` on a miss. It does not affect wasm-pack's self-update check.
5. **Missing generated modules**: Run `pnpm --filter @psy-protocol/psy-sdk run encode:wasm` to regenerate both sets of bindings and loaders.
6. **Build-machine path privacy**: rustc embeds absolute source paths into the wasm artifacts through panic locations. Both wasm-pack producer builds pass rustc `--remap-path-prefix` mappings via `CARGO_ENCODED_RUSTFLAGS` (Cargo's unit-separator encoding, which also preserves any pre-existing `RUSTFLAGS`/`CARGO_ENCODED_RUSTFLAGS` entries): the machine's home directory is always remapped to `<home>`, which covers the default `$HOME/.cargo` registry sources, `$HOME/.rustup` toolchain sysroot, and crate checkouts inside home; `<crate>`, `<cargo-home>`, and `<rust-sysroot>` mappings are added only when those roots live outside the home directory. Both builds use `--mode no-install`, `--locked` and `--no-opt`. Before embedding, the build scripts scan the wasm bytes for contiguous and NUL-separated host paths and fail closed if any survive — so artifacts built before this change, which still contain host paths, cannot be re-embedded; rebuilding regenerates them clean. No local absolute paths appear in the published bundle.
