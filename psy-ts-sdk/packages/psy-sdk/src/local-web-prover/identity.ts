import { resolveFingerprint } from "../local-prover-rpc/signature-circuit-version";
import type { SignType } from "../local-prover-rpc/types";
import { preloadProver } from "./init";
import { deriveBuiltinPublicKeyHash } from "./psy_prover";

/** Uses the same Rust key and circuit handling as add_user, with no RPC server. */
export async function derivePublicKey(key: string, type: SignType, version?: string | number) {
    const fingerprint = resolveFingerprint(type, version);
    await preloadProver();
    return deriveBuiltinPublicKeyHash(key, type, fingerprint);
}
