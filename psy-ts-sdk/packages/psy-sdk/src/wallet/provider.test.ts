import { traceFixture } from "../../scripts/wallet-trace-fixture";
import { describe, expect, it, jest } from "@jest/globals";
import type { ViewCallData, ViewCallResult } from "../local-prover-rpc";

import { Wallet } from "./wallet";
import { SignType } from "../local-prover-rpc";
import { Signer, contractCall } from "../rpc/runner";
import { ContractStateProvider } from "../rpc/state";
import { PsyProvider } from "./provider";

function fixture(networkId: "regtest", coordinator: never, realm: never, accounts: never, prover: never) {
    return new PsyProvider({ coordinator, realm, services: { networkId, accounts, prover } });
}

describe("PsyProvider.callViewFunction", () => {
    it("executes a view through the prover for the requested signer", async () => {
        const callView = jest.fn(async (
            _pkHash: string,
            _callData: ViewCallData,
        ): Promise<ViewCallResult> => ({
            checkpoint_id: 9,
            contract_calls: [{
                contract_id: 7,
                method_name: "get_counter",
                inputs: [3],
                outputs: [42],
            }],
            storage_reads: [],
        }));
        const signerB = { getPublicKeyHex: jest.fn(async () => "pk-b") };
        const getAccount = jest.fn(async (publicKey: string) => {
            if (publicKey === "pk-b") return signerB;
            throw new Error(`Unknown signer ${publicKey}`);
        });
        const provider = fixture(
            "regtest",
            {} as never,
            {} as never,
            {
                getAccount,
            } as never,
            { callView } as never,
        );

        await expect(provider.callViewFunction(7, "get_counter", [3], "pk-b")).resolves.toEqual([42]);
        expect(getAccount).toHaveBeenCalledWith("pk-b");
        expect(callView).toHaveBeenCalledWith("pk-b", {
            contract_calls: [{
                contract_id: 7n,
                method_name: "get_counter",
                inputs: [3n],
            }],
        });
    });

    it("fails clearly when no wallet identity is supplied", async () => {
        const provider = fixture(
            "regtest",
            {} as never,
            {} as never,
            {} as never,
            {} as never,
        );

        await expect(provider.callViewFunction(7, "get_counter", [], "")).rejects.toThrow(
            'Cannot call view function "get_counter": a wallet public key is required',
        );
    });
});

it("binds the requested key and submits one encoded contract call", async () => {
    const { prover, hash } = traceFixture("pk-b", 1);
    const getAccount = jest.fn(async (_key: string) => ({}));
    const provider = fixture(
        "regtest", { getUserId: async () => 1 } as never,
        { getRealmForUser: () => ({ getLatestBlockState: async () => ({ checkpoint_id: 2n }) }) } as never,
        { getAccount } as never, prover as never,
    );
    const signer = provider.getSigner("pk-b");
    expect(signer.provider).toBe(provider);
    expect(prover.generateTxTrace).not.toHaveBeenCalled();
    await expect(signer.sendTransaction(contractCall(3, "write", [1, "2"]))).resolves.toMatchObject({ hash, userId: 1n, fromCheckpoint: 2n });
    expect(getAccount).toHaveBeenCalledWith("pk-b");
    expect(prover.generateTxTrace).toHaveBeenCalledTimes(1);
    expect(prover.generateTxTrace).toHaveBeenCalledWith("pk-b", {
        contract_calls: [{ contract_id: 3n, method_name: "write", inputs: [1n, 2n] }],
        software_defined_call: { inputs: [] },
    });
});

it("reads storage without a wallet or prover", async () => {
    const getSlotValues = jest.fn(async (..._args: unknown[]) => [42n]);
    const getRealmForUser = jest.fn((_id: bigint) => ({ getSlotValues }));
    const provider = new ContractStateProvider(
        { getLatestBlockState: async () => ({ checkpoint_id: 7n }) } as never,
        { getRealmForUser } as never,
    );
    const cp = await provider.getLatestCheckpointId();
    await expect(provider.getContractState(cp, 3n, 2n, [4])).resolves.toEqual([42n]);
    expect(getRealmForUser).toHaveBeenCalledWith(2n);
    expect(getSlotValues).toHaveBeenCalledWith(7n, 2n, 3n, [4]);
});

it("reconnects without changing the original identity", async () => {
    const callViewFunction = jest.fn(async (..._args: unknown[]) => [1n]);
    const sendTransaction = jest.fn(async (..._args: unknown[]) => "submitted");
    const signer = Signer.fromPublicKey("pk-a", { callViewFunction } as never);
    const connected = signer.connect({ sendTransaction } as never);
    await expect(signer.call(contractCall(2, "read", []))).resolves.toEqual([1n]);
    expect(callViewFunction).toHaveBeenCalledWith(2n, "read", [], "pk-a");
    expect(sendTransaction).not.toHaveBeenCalled();
    await expect(connected.sendTransaction(contractCall(3, "write", [1]))).resolves.toBe("submitted");
    expect(sendTransaction).toHaveBeenCalledWith(3n, "write", [1n], "pk-a");
});

it("imports one wallet, resolves account zero, and uses its bound signer", async () => {
    const { prover, hash } = traceFixture("pk0", 0);
    const importPrivateKey = jest.fn(async (_key: string, _type: SignType, _version: number) => ({
        getPublicKeyHex: async () => "pk0",
    }));
    const provider = fixture(
        "regtest",
        { getUserId: async () => 0 } as never,
        { getRealmForUser: () => ({ getSlotValues: async () => [9007199254740993n], getLatestBlockState: async () => ({ checkpoint_id: 0n }) }) } as never,
        { importPrivateKey, getAccount: async () => ({}) } as never, prover as never,
    );
    const wallet = await Wallet.fromPrivateKey("mock-key", provider, SignType.ZKSign, 1);
    expect(importPrivateKey).toHaveBeenCalledWith("mock-key", SignType.ZKSign, 1);
    expect(JSON.parse(JSON.stringify(wallet))).toEqual({ publicKey: "pk0", networkId: "regtest" });
    await expect(wallet.getBalance(0n)).resolves.toBe(9007199254740993n);
    expect(prover.generateTxTrace).not.toHaveBeenCalled();
    const call = contractCall(2, "test", [1]);
    await expect(wallet.sendTransaction(call)).resolves.toMatchObject({ hash, userId: 0n });
    expect(prover.generateTxTrace).toHaveBeenCalledWith("pk0", { contract_calls: [call], software_defined_call: { inputs: [] } });
});

it("accepts a supplied prover without starting the WASM prover", async () => {
    const prover = { addUser: jest.fn() } as never;
    const config = { coordinator_configs: [], realm_configs: [], users_per_realm: 10 } as never;
    const provider = new PsyProvider(config, { networkId: "testnet", prover });
    expect(provider.networkId).toBe("testnet");
    expect((await provider.getWalletServices()).prover).toBe(prover);
});

it("shares RPC clients across account services and keeps public wallets cold", async () => {
    const generateTxTrace = jest.fn(async (..._args: unknown[]) => ({ sig_hash: "trace" }));
    const proveTraceJobsConcurrent = jest.fn(async (..._args: unknown[]) => ({ submitOutputJson: "ok" }));
    const prover = { addUser: async () => "pk", generateTxTrace, proveTraceJobsConcurrent };
    const network = new PsyProvider({
        coordinator_configs: [{ id: 0, rpc_url: ["a"] }],
        realm_configs: [{ id: 0, rpc_url: ["r"] }], users_per_realm: 100,
    }, { networkId: "regtest", prover: prover as never });
    const create = jest.spyOn(network, "getWalletServices");
    jest.spyOn(network.coordinatorEdgeRpcProvider, "getUserId").mockResolvedValue(0);
    jest.spyOn(network.getRealmForUser(0), "getSlotValues").mockResolvedValue([8n]);
    await expect(network.listAccounts()).resolves.toEqual([]);
    const watch = Wallet.fromPublicKey("pk", network);
    await expect(watch.getBalance(0)).resolves.toBe(8n);
    expect(create).not.toHaveBeenCalled();
    const wallet = await Wallet.fromPrivateKey("fixture", network);
    expect(wallet.provider).toBe(network);
    const [listed] = await network.listAccounts();
    expect(listed.publicKey).toBe("pk");
    expect(listed.networkId).toBe("regtest");
    expect(network.coordinatorEdgeRpcProvider.getUserId).toHaveBeenCalledTimes(1);
    const calls = [contractCall(1, "one", []), contractCall(2, "two", [])];
    await wallet.generateTxTrace(calls);
    const realm = network.getRealmForUser(0);
    jest.spyOn(realm, "getLatestBlockState").mockResolvedValue({ checkpoint_id: 0n } as never);
    const read = jest.spyOn(realm, "getUserLeafData").mockResolvedValue({
        user_id: 0n, nonce: 9007199254740993n, balance: 7n,
    } as never);
    const info = await listed.getUserInfo(0n);
    expect(realm.getLatestBlockState).not.toHaveBeenCalled();
    expect(info).toMatchObject({ nonce: "9007199254740993", balance: 7n, userId: 0n });
    await expect(listed.getUserInfo()).resolves.toEqual(info);
    expect(read).toHaveBeenCalledWith(0n, 0);
    read.mockRejectedValueOnce(new Error("offline"));
    await expect(listed.getUserInfo()).rejects.toThrow("offline");
    await listed.generateTxTrace(calls);
    expect(generateTxTrace.mock.calls[0]).toEqual(generateTxTrace.mock.calls[1]);
    await wallet.proveTxTraceConcurrent("trace");
    expect(proveTraceJobsConcurrent).toHaveBeenCalledWith("pk", "trace");
    network.destroy();
});

it("an external signer supplies its own view and submission handlers", async () => {
    const { ExternalSigner } = await import("../rpc/runner");
    const response = { hash: "tx", userId: 1, fromCheckpoint: 0n,
        wait: async () => ({ hash: "tx", userId: 1, checkpointId: 1n }) };
    const sendTransaction = jest.fn(async (..._args: unknown[]) => response);
    const signer = new ExternalSigner("external", { getContractState: async () => [] }, { sendTransaction });
    const call = contractCall(1, "write", [1n]);
    await expect(signer.call(call)).rejects.toThrow("does not support view");
    await expect(signer.simulateTransaction(call)).rejects.toThrow("simulation");
    expect(sendTransaction).not.toHaveBeenCalled();
    await expect(signer.sendTransaction(call)).resolves.toBe(response);
    expect(sendTransaction).toHaveBeenCalledWith(call, "external");
});

it("activates only the requested local identity and shares concurrent activation", async () => {
    const addUser = jest.fn(async (key: string) => {
        if (key === "missing") throw new Error("not registered");
        return "pk-" + key;
    });
    const prover = { derivePublicKey: async (key: string) => "pk-" + key, addUser };
    const provider = new PsyProvider({
        coordinator_configs: [], realm_configs: [], users_per_realm: 10,
    }, { networkId: "regtest", prover: prover as never });
    await Wallet.fromPrivateKey("missing", provider);
    const wallet = await Wallet.fromPrivateKey("active", provider);
    expect((await provider.listAccounts()).map(w => w.publicKey)).toEqual(["pk-missing", "pk-active"]);
    expect(addUser).not.toHaveBeenCalled();
    await Promise.all([provider.getProver(wallet.publicKey), provider.getProver(wallet.publicKey)]);
    expect(addUser).toHaveBeenCalledTimes(1);
    await expect(provider.getProver("pk-missing")).rejects.toThrow("not registered");
    await expect(provider.getProver(wallet.publicKey)).resolves.toBe(prover);
    await provider.destroy();
    await expect(provider.getProver(wallet.publicKey)).rejects.toThrow("destroyed");
});

it("closes a shared wallet session once and rejects access after shutdown", async () => {
    const dispose = jest.fn(async () => undefined);
    const provider = new PsyProvider({
        coordinator: {} as never, realm: {} as never,
        services: {
            networkId: "regtest", dispose, prover: {} as never,
            accounts: { getPublicKeysHex: async () => ["pk"] } as never,
        },
    });
    expect(await provider.listAccounts()).toHaveLength(1);
    await Promise.all([provider.destroy(), provider.destroy()]);
    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(provider.listAccounts()).rejects.toMatchObject({ code: "PROVIDER_DESTROYED" });
    await expect(provider.getWalletServices()).rejects.toMatchObject({ code: "PROVIDER_DESTROYED" });
});

test("known network magic must agree with the declared wallet network", async () => {
    const network = { magic: "0x1337cf514544c169", coordinator_configs: [], realm_configs: [], users_per_realm: 1 };
    expect(() => new PsyProvider(network, { networkId: "mainnet" })).toThrow("networkId conflicts");
    for (const options of [{}, { networkId: "testnet" as const }]) {
        const provider = new PsyProvider(network, options);
        expect(provider.networkId).toBe("testnet");
        await provider.destroy();
    }
});
