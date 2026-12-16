import { RealmEdgeRpcProvider } from "./client";

test("state words preserve all 64 bits and keep small values as numbers", async () => {
    const provider = new RealmEdgeRpcProvider("http://localhost");
    const leaf = "ffffffff000000000020000000000001001fffffffffffff000000000000002a";
    const read = jest.spyOn(provider, "getUserContractStateTreeLeafHash").mockResolvedValue(leaf);
    await expect(provider.getSlotValues(3, 4, 5, [4, 5, 6, 7])).resolves.toEqual([
        42, Number.MAX_SAFE_INTEGER, 9007199254740993n, 0xffffffff00000000n,
    ]);
    expect(read.mock.calls).toEqual([[3, 4, 5, 1n]]);
});

test("slot reads preserve order and reuse leaves only within the same batch", async () => {
    const provider = new RealmEdgeRpcProvider("http://localhost");
    const read = jest.spyOn(provider, "getUserContractStateTreeLeafHash")
        .mockImplementation(async (cp, _user, _contract, leaf) =>
            [3, 2, 1, 0].map(i => (Number(cp) + Number(leaf) * 4 + i).toString(16).padStart(16, "0")).join(""));
    await expect(provider.getSlotValues(10, 4, 5, [7n, 0, 6, 7])).resolves.toEqual([17, 10, 16, 17]);
    await expect(provider.getSlotValue(11, 4, 5, 7)).resolves.toBe(18);
    expect(read.mock.calls).toEqual([[10, 4, 5, 1n], [10, 4, 5, 0n], [11, 4, 5, 1n]]);
});
