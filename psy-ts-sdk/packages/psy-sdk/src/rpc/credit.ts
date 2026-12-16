import { hashNoPad, hashOutToHex, hexToHashOut } from "poseidon-goldilocks-lite";
import type { Felt } from "../core";
import type { IRealmEdgeRpcProvider } from "../realm-edge-rpc";
import type { PsyUserLeaf } from "../types";

// The RPC returns events_hash in addition to the generated PsyUserLeaf fields.
// Field order follows PQEDUserLeaf::qfhash in psy_data.
function hash(leaf: PsyUserLeaf & { events_hash?: string }, balance = leaf.balance) {
    const { public_key, user_state_tree_root, events_hash } = leaf;
    if (![public_key, user_state_tree_root, events_hash].every(x =>
        typeof x === "string" && /^(0x)?[a-f0-9]{64}$/i.test(x))) return undefined;
    return hashOutToHex(hashNoPad([
        ...hexToHashOut(public_key), ...hexToHashOut(user_state_tree_root),
        ...[balance, leaf.nonce, leaf.last_checkpoint_id, leaf.event_index, leaf.user_id].map(BigInt),
        ...hexToHashOut(events_hash!),
    ])).slice(2);
}

/** A validator can receive a fee credit after its end cap in the same checkpoint. */
export async function matchesBeforeCredit(
    realm: IRealmEdgeRpcProvider, id: Felt, cp: bigint, previous: string,
    observed: string, expected: string, signal: AbortSignal,
) {
    const [before, after] = await Promise.all([
        realm.getUserLeafData(cp - 1n, id, signal),
        realm.getUserLeafData(cp, id, signal),
    ]);
    const balance = BigInt(before.balance);
    return BigInt(before.user_id) === BigInt(id) && BigInt(after.user_id) === BigInt(id)
        && BigInt(after.nonce) === BigInt(before.nonce) + 1n
        && BigInt(after.balance) > balance
        && hash(before) === previous && hash(after) === observed
        && hash(after, balance) === expected;
}
