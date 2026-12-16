import { waitForLeaf } from "./transaction";
import type { IRealmEdgeRpcProvider } from "../realm-edge-rpc";

// Local DevNet claim at checkpoint 278. The validator also received 2000 in fees.
const initial = "cbda87113f9943a71ed331bf9f1e3793186c8338d2d198c14d4b40eb5b46da75";
const submitted = "ddeda3682cb41868eb04f31fef18be7eda03e4ca77812bae1d7fafb3e4ebe30e";
const observed = "84b6ab2696ca0988114e8888373e969f7c1d3410a0bb8539dd2f0e01065e0a35";
const before = {
    public_key: "505e89636153db9071b1089549adf85a658581f6aee4b4d044d9c18c69e82590",
    user_state_tree_root: "8e5554b1c3b98bd4650a27bb7b2d5db34feedc78464f15a3c06495b603a50c93",
    user_id: 1048576, balance: 0, nonce: 0, last_checkpoint_id: 0, event_index: 0, events_hash: "00".repeat(32),
};
const after = {
    ...before, balance: 2000, nonce: 1, last_checkpoint_id: 273, event_index: 1,
    user_state_tree_root: "a7b530bff2f085d67f8b0e48d179bbbaf7d49ea7af3fa7068a069c60dddf9289",
    events_hash: "4f579979af6ef55e59d5e1e89084498f140c7241ffbaed434cb5dccc4531654e",
};

function replay(target = submitted, credit = true, leaf = after) {
    const realm = {
        getLatestBlockState: async () => ({ checkpoint_id: 279 }),
        getUserTreeLeafHash: async (cp: bigint) => {
            if (cp === 279n) throw new Error("No match");
            return cp === 277n ? initial : observed;
        },
        getUserLeafData: async (cp: bigint) => cp === 277n ? before : leaf,
    };
    return waitForLeaf(realm as unknown as IRealmEdgeRpcProvider, before.user_id, target, 277, { allowBalanceCredit: credit });
}

test("a same-checkpoint fee credit preserves the submitted hash and reports the final leaf", async () => {
    await expect(replay()).resolves.toEqual({
        hash: submitted, userId: before.user_id, checkpointId: 278n, observedLeafHash: observed,
    });
    await expect(replay(submitted, false)).rejects.toThrow("No match");
    await expect(replay("ab".repeat(32))).rejects.toThrow("No match");
    await expect(replay(submitted, true, { ...after, nonce: 0 })).rejects.toThrow("No match");
    await expect(replay(submitted, true, { ...after, balance: 1 })).rejects.toThrow("No match");
    await expect(replay(submitted, true, { ...after, events_hash: before.events_hash })).rejects.toThrow("No match");
});

test("wait does not infer a match when spending and receiving a fee in one checkpoint", async () => {
    const { hashNoPad, hashOutToHex, hexToHashOut } = await import("poseidon-goldilocks-lite");
    function digest(leaf: typeof before) {
        return hashOutToHex(hashNoPad([...hexToHashOut(leaf.public_key), ...hexToHashOut(leaf.user_state_tree_root),
            ...[leaf.balance, leaf.nonce, leaf.last_checkpoint_id, leaf.event_index, leaf.user_id].map(BigInt),
            ...hexToHashOut(leaf.events_hash)])).slice(2);
    }
    const start = { ...before, balance: 100 };
    const end = { ...after, balance: 92 };
    const sent = digest({ ...end, balance: 90 });
    const leaf = (cp: bigint) => cp === 7n ? start : end;
    const realm = { getLatestBlockState: async () => ({ checkpoint_id: 9 }),
        getUserLeafData: async (cp: bigint) => leaf(cp),
        getUserTreeLeafHash: async (cp: bigint) => {
            if (cp === 9n) throw new Error("No match");
            return digest(leaf(cp));
        } };
    await expect(waitForLeaf(realm as unknown as IRealmEdgeRpcProvider, start.user_id, sent, 7,
        { allowBalanceCredit: true })).rejects.toThrow("No match");
});
