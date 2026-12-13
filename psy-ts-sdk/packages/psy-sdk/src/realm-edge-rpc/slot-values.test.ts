import { RealmEdgeRpcProvider } from "./client";

test("state words preserve all 64 bits and keep small values as numbers", async () => {
    const provider = new RealmEdgeRpcProvider("http://localhost");
    const leaf = "ffffffff000000000020000000000001001fffffffffffff000000000000002a";
    const read = jest.spyOn(provider, "getUserContractStateTreeLeafHash").mockResolvedValue(leaf);
    await expect(provider.getSlotValues(3, 4, 5, [4, 5, 6, 7])).resolves.toEqual([
        42, Number.MAX_SAFE_INTEGER, 9007199254740993n, 0xffffffff00000000n,
    ]);
    expect(read.mock.calls).toEqual(Array(4).fill([3, 4, 5, 1n]));
});
