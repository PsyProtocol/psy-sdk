import { JsonRpcProvider } from "./state";

const config = { coordinator_configs: [], realm_configs: [], users_per_realm: 1 };
afterEach(() => { jest.useRealTimers(); });

test("listeners share polls, recover from errors and ignore duplicate tips", async () => {
    jest.useFakeTimers();
    const provider = new JsonRpcProvider(config, { pollingInterval: 10 });
    const poll = jest.spyOn(provider, "getLatestCheckpointId").mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0n).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(4);
    const tips = jest.fn(), first = jest.fn(), errors = jest.fn();
    provider.on("checkpoint", tips).once("checkpoint", first).on("error", errors);
    await jest.advanceTimersByTimeAsync(30);
    expect(poll).toHaveBeenCalledTimes(4);
    expect(tips.mock.calls).toEqual([[0n], [4n]]);
    expect(first.mock.calls).toEqual([[0n]]);
    expect(errors.mock.calls[0][0].message).toBe("offline");
    provider.off("checkpoint", tips);
    await jest.advanceTimersByTimeAsync(50);
    expect(poll).toHaveBeenCalledTimes(4);
    await provider.destroy();
});

test("destroy aborts a pending read and suppresses late events", async () => {
    jest.useFakeTimers();
    const provider = new JsonRpcProvider(config);
    const poll = jest.spyOn(provider, "getLatestCheckpointId").mockResolvedValue(5);
    const listener = jest.fn();
    provider.on("checkpoint", listener);
    await provider.destroy();
    expect(poll.mock.calls[0][0]?.aborted).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(() => provider.on("checkpoint", listener)).toThrow("destroyed");
    expect(jest.getTimerCount()).toBe(0);
});
