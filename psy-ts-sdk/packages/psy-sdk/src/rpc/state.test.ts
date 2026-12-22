import { isError } from "../core/errors";
import { JsonRpcProvider } from "./state";
import { RealmRouter } from "../realm-edge-rpc";

const realms = [{ id: 0, rpc_url: ["a"] }, { id: 1, rpc_url: ["b"] }];

test("concurrent reads pin the Realm independently for each storage owner", async () => {
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: realms, users_per_realm: 100 });
    const a = jest.spyOn(provider.getRealmForUser(0), "getSlotValues").mockResolvedValue([11n]);
    const b = jest.spyOn(provider.getRealmForUser(100), "getSlotValues").mockResolvedValue([22n]);
    await expect(Promise.all([
        provider.getContractState(0, 7, 99n, [3]),
        provider.getContractState(1, 8, 100n, [4]),
    ])).resolves.toEqual([[11n], [22n]]);
    expect(a).toHaveBeenCalledWith(0, 99n, 7, [3]);
    expect(b).toHaveBeenCalledWith(1, 100n, 8, [4]);
    await expect(provider.getContractState(0, 7, 200, [3])).rejects.toThrow("id 2");
    expect(a).toHaveBeenCalledTimes(1);
});

test("Realm division preserves bigint boundaries and rejects imprecise numeric IDs", () => {
    const router = new RealmRouter([], 4);
    expect(router.getRealmId(9007199254740995n)).toBe(2251799813685248);
    expect(() => router.getRealmId(Number(9007199254740995n))).toThrow("bigint");
    expect(() => router.getRealmId(-1n)).toThrow();
    expect(() => new RealmRouter([], 0)).toThrow();
});

test("balance and claim helpers preserve large words and read the correct owners", async () => {
    const rpc = new JsonRpcProvider({ coordinator_configs: [], realm_configs: realms, users_per_realm: 100 });
    const a = rpc.getRealmForUser(0);
    const b = rpc.getRealmForUser(100);
    const leaf = (value: bigint) => value.toString(16).padStart(16, "0").repeat(4);
    const readA = jest.spyOn(a, "getUserContractStateTreeLeafHash").mockResolvedValue(leaf(9007199254740992n));
    const readB = jest.spyOn(b, "getUserContractStateTreeLeafHash").mockResolvedValue(leaf(9007199254740993n));
    await expect(rpc.getBalance(100n, 7)).resolves.toBe(9007199254740993n);
    await expect(rpc.getClaimAmount(7, 0n, 100n)).resolves.toBe(1);
    expect(readA).toHaveBeenCalledWith(7, 0n, 0, 51n);
    expect(readB).toHaveBeenCalledWith(7, 100n, 0, 0n);
    await expect(rpc.getClaimAmount(7, 100n, 0n)).rejects.toThrow("greater than");
});


test("missing Realm routes have a stable error code independent of the message", async () => {
    const provider = new JsonRpcProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1 });
    await provider.getBalance(0, 0).then(
        () => { throw new Error("Expected missing Realm"); },
        error => {
            expect(isError(error, "REALM_NOT_FOUND")).toBe(true);
            expect(isError(error, "RPC_ERROR")).toBe(false);
        },
    );
});

test("default balance uses the user's Realm tip and explicit heights stay exact", async () => {
    const rpc = new JsonRpcProvider({ coordinator_configs: [], realm_configs: realms, users_per_realm: 100 });
    const realm = rpc.getRealmForUser(100);
    const tip = jest.spyOn(realm, "getLatestBlockState").mockResolvedValue({ checkpoint_id: 9 } as never);
    const slots = jest.spyOn(realm, "getSlotValues").mockResolvedValue([5]);
    await expect(rpc.getBalance(100)).resolves.toBe(5n);
    await expect(rpc.getBalance(100, 0)).resolves.toBe(5n);
    expect(tip).toHaveBeenCalledTimes(1);
    expect(slots.mock.calls.map(args => args[0])).toEqual([9, 0]);
    rpc.destroy();
});

test("invalid polling intervals allocate no health-check timers", () => {
    jest.useFakeTimers();
    try {
        expect(() => new JsonRpcProvider({
            coordinator_configs: [{ id: 0, rpc_url: ["a", "b"] }], realm_configs: [], users_per_realm: 1,
        }, { pollingInterval: 0, multiProvider: { strategy: "failover" } })).toThrow("polling interval");
        expect(jest.getTimerCount()).toBe(0);
    } finally {
        jest.useRealTimers();
    }
});
