import os from "os";
import { realpathSync } from "fs";
import path from "path";

/**
 * Producer-side path privacy for the published WASM binaries.
 *
 * rustc embeds absolute source paths (panic locations, panic messages) into
 * the wasm artifacts. On build machines these are the user's home directory
 * contents — cargo registry sources (`$HOME/.cargo`), rustup toolchain
 * sysroot files (`$HOME/.rustup`) — plus the crate checkout itself when it
 * lives under home. Without remapping they leak into the published SDK
 * bundle. The standard fix is rustc's `--remap-path-prefix`.
 *
 * This module is build tooling only: it lives next to the two wasm-pack
 * producer scripts, is outside every barrel directory, and is never bundled
 * into dist.
 */

const CARGO_ENCODED_RUSTFLAGS_SEPARATOR = "\x1f";
const CRATE_PLACEHOLDER = "<crate>";
const HOME_PLACEHOLDER = "<home>";
const SYSROOT_PLACEHOLDER = "<rust-sysroot>";
const MINIMUM_REMAPPABLE_ROOT_LENGTH = 2;

function normalizeRoot(candidate: string): string {
    return path.resolve(candidate).replace(/[/\\]+$/, "");
}

// Path-boundary-aware prefix check; naive startsWith(root) false-positives on siblings.
function isInsideRoot(candidate: string, root: string): boolean {
    return candidate === root || candidate.startsWith(root + path.sep);
}

export interface WasmPathRemapPlan {
    /** rustc flag strings, ordered longest-source-first so nested roots remap correctly. */
    remapFlags: string[];
    /**
     * Actual host absolute roots that must never appear in a published artifact.
     * Ordered longest-first; nested roots are subsumed by their ancestors.
     */
    forbiddenRoots: string[];
}

/**
 * Computes the remap plan for one wasm-pack producer invocation. All inputs
 * are dynamic — derived from the machine at build time; nothing is hardcoded
 * to a particular host.
 *
 * `crateRoots` are the actual Rust crate directories being compiled. They are
 * remapped even when they live outside the home directory; crates inside home
 * are already covered by the home rule.
 */
export function planWasmPathRemap(crateRoots: string[]): WasmPathRemapPlan {
    const homeRoot = normalizeRoot(os.homedir());
    const sources: { actual: string; placeholder: string }[] = [];
    const seen = new Set<string>();

    const pushRoot = (actual: string, placeholder: string) => {
        if (!path.isAbsolute(actual) || actual.length <= MINIMUM_REMAPPABLE_ROOT_LENGTH || seen.has(actual)) {
            return;
        }
        seen.add(actual);
        sources.push({ actual, placeholder });
        // rustc may record the physical directory rather than the spelling passed by
        // the build runner (e.g. macOS /tmp vs /private/tmp). Remap and scan both.
        try {
            const physical = normalizeRoot(realpathSync.native(actual));
            if (physical.length > MINIMUM_REMAPPABLE_ROOT_LENGTH && !seen.has(physical)) {
                seen.add(physical);
                sources.push({ actual: physical, placeholder });
            }
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
        }
    };

    for (const crateRoot of crateRoots) {
        const actual = normalizeRoot(crateRoot);
        if (!isInsideRoot(actual, homeRoot)) {
            pushRoot(actual, CRATE_PLACEHOLDER);
        }
    }
    pushRoot(homeRoot, HOME_PLACEHOLDER);

    // Registry dependency sources ($CARGO_HOME/registry/src/...) embed via
    // panic locations inlined from dependencies. The default `$HOME/.cargo`
    // is already covered by the home rule; a custom CARGO_HOME outside home
    // is not, so remap it explicitly. Same reasoning for a custom RUSTUP_HOME
    // whose toolchain sysroot files embed from std/core.
    if (process.env.CARGO_HOME && !isInsideRoot(normalizeRoot(process.env.CARGO_HOME), homeRoot)) {
        pushRoot(normalizeRoot(process.env.CARGO_HOME), "<cargo-home>");
    }
    if (process.env.RUSTUP_HOME && !isInsideRoot(normalizeRoot(process.env.RUSTUP_HOME), homeRoot)) {
        pushRoot(normalizeRoot(process.env.RUSTUP_HOME), SYSROOT_PLACEHOLDER);
    }

    // rustc applies the first matching `--remap-path-prefix` rule; ordering
    // longest-first guarantees nested roots land in their own placeholder.
    sources.sort((left, right) => right.actual.length - left.actual.length);

    return {
        remapFlags: sources.map((source) => `--remap-path-prefix=${source.actual}=${source.placeholder}`),
        forbiddenRoots: sources.map((source) => source.actual),
    };
}

/**
 * Builds the child-process environment for a wasm-pack invocation, preserving
 * any pre-existing rustflags. Delivered exclusively through
 * `CARGO_ENCODED_RUSTFLAGS` (Cargo's `\x1f`-joined form, supported since Cargo
 * 1.55 and taking precedence over plain `RUSTFLAGS`) because remap paths may
 * contain whitespace, which the unencoded form cannot represent.
 *
 * Existing `CARGO_ENCODED_RUSTFLAGS` entries are kept verbatim. A plain
 * `RUSTFLAGS` value is split on whitespace — exactly how Cargo itself parses
 * the unencoded form (plain ASCII whitespace splitting, not quote-aware;
 * verified empirically against cargo 1.94) — and re-encoded, so no user flag
 * is dropped when the encoded form takes precedence.
 */
export function wasmPackEnvWithPathRemap(
    baseEnv: NodeJS.ProcessEnv,
    plan: WasmPathRemapPlan,
): NodeJS.ProcessEnv {
    const existingFlags: string[] = [];
    const existingEncoded = baseEnv.CARGO_ENCODED_RUSTFLAGS;
    if (existingEncoded !== undefined && existingEncoded.length > 0) {
        existingFlags.push(...existingEncoded.split(CARGO_ENCODED_RUSTFLAGS_SEPARATOR).filter((flag) => flag.length > 0));
    } else if (baseEnv.RUSTFLAGS && baseEnv.RUSTFLAGS.trim().length > 0) {
        // Matches Cargo's own whitespace-splitting of the unencoded form.
        existingFlags.push(...baseEnv.RUSTFLAGS.split(/\s+/).filter((flag) => flag.length > 0));
    }

    const encoded = [...existingFlags, ...plan.remapFlags].join(CARGO_ENCODED_RUSTFLAGS_SEPARATOR);
    return { ...baseEnv, CARGO_ENCODED_RUSTFLAGS: encoded };
}

/**
 * Cargo gives RUSTFLAGS / CARGO_ENCODED_RUSTFLAGS precedence over workspace
 * target flags. Without a caller override, append our remaps at the target
 * configuration layer so the published prover keeps its atomics/link flags.
 */
export function proverWasmPackCargoOptions(baseEnv: NodeJS.ProcessEnv, plan: WasmPathRemapPlan) {
    if (baseEnv.CARGO_ENCODED_RUSTFLAGS !== undefined || baseEnv.RUSTFLAGS !== undefined) {
        return { args: [] as string[], env: wasmPackEnvWithPathRemap(baseEnv, plan) };
    }
    return {
        args: ["--config", "target.wasm32-unknown-unknown.rustflags=" + JSON.stringify(plan.remapFlags)],
        env: baseEnv,
    };
}

/**
 * Fail-closed artifact gate: scans an already-loaded wasm buffer for the
 * actual host roots. rustc embeds panic-location paths both as contiguous
 * strings and with NUL-separated components, so both byte renderings are
 * tested. Throws before the artifact is embedded/encoded if anything
 * survived, so a remap regression can never ship in the bundle. Error
 * messages deliberately omit the matched path text.
 */
export function assertWasmHasNoHostPaths(wasmBuffer: Buffer, forbiddenRoots: string[]): void {
    for (const root of forbiddenRoots) {
        if (!path.isAbsolute(root) || root.length <= MINIMUM_REMAPPABLE_ROOT_LENGTH) {
            continue;
        }
        const nulSeparated = Buffer.from(root.split("/").filter((part) => part.length > 0).join("\0"), "utf8");
        if (wasmBuffer.includes(root) || (nulSeparated.length > 0 && wasmBuffer.includes(nulSeparated))) {
            throw new Error(
                "Refusing to embed WASM artifact: an un-remapped build-machine absolute path is still present. " +
                "The rustc --remap-path-prefix wiring must be fixed before this artifact can be published.",
            );
        }
    }
}
