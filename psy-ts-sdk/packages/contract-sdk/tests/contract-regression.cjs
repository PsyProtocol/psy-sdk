const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Contract, SDKGenerator } = require("../src");
const token = require("../abi/contract.abi.json");

test("dynamic and generated bindings honor storage offsets and ABI word boundaries", async (t) => {
    const dir = fs.mkdtempSync(path.join(__dirname, ".generated-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const felt = { kind: "primitive", name: "Felt" };
    const hash = { kind: "primitive", name: "Hash" };
    const bool = { kind: "primitive", name: "Bool" };
    const pair = { kind: "array", item: felt, length: 2, item_felt_size: 1 };
    const hashes = { kind: "array", item: hash, length: 2, item_felt_size: 4 };
    const group = { kind: "struct", name: "Group" };
    const abi = JSON.parse(JSON.stringify(token));
    abi.types.push({ ...group, felt_size: 3, fields: [
        { name: "first", type: felt, offset_within_parent: 0, felt_size: 1 },
        { name: "pair", type: pair, offset_within_parent: 1, felt_size: 2 },
    ] });
    abi.contract.state.push({ name: "group", type: group, offset: 100, felt_size: 3 });
    abi.contract.methods.push({
        name: "read_result", method_id: 1, state_mutability: "view",
        inputs: [{ name: "group", type: group, felt_size: 3 }],
        outputs: [{ name: "root", type: hash, felt_size: 4 }, { name: "flag", type: bool, felt_size: 1 },
            { name: "roots", type: hashes, felt_size: 8 }],
        input_felt_count: 3, output_felt_count: 13,
    });

    abi.contract.methods.push({
        name: "read_number", method_id: 2, state_mutability: "view",
        inputs: [{ name: "serializeArgs", type: hash, felt_size: 4 }, { name: "abiStructs", type: pair, felt_size: 2 }],
        outputs: [{ name: "value", type: felt, felt_size: 1 }],
        input_felt_count: 6, output_felt_count: 1,
    });

    const abiFile = path.join(dir, "abi.json");
    fs.writeFileSync(abiFile, JSON.stringify(abi));
    await new SDKGenerator(dir).generateFromAbiFile(abiFile);
    execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", dir], { stdio: "inherit" });
    const { PsyTokenContract, Group } = require(path.join(dir, "PsyTokenContract.ts"));
    const calls = [];
    const provider = {
        getContractState: async (_cp, _contract, _user, offsets) => offsets,
        sendTransaction: async (_contract, _method, args) => calls.push(args),
        callViewFunction: async (_contract, _method, args) => {
            if (_method === "read_number") {
                assert.deepEqual(args, [1n, 2n, 3n, 4n, 5n, 6n]);
                return [42];
            }
            assert.deepEqual(args, [7n, 8n, 9n]);
            return [11, 12n, 13, 14n, 0, 1, 2, 3, 4, 5, 6, 7, 8];
        },
    };
    const signer = { provider, publicKey: "mock" };
    for (const contract of [
        new Contract(1, abi, signer, { checkpointId: 1, userId: 1 }),
        new PsyTokenContract(1, 1, 1, signer),
    ]) {
        assert.equal(await contract.note_count, 8589934595n);
        assert.deepEqual(await contract.note_root, [8589934596n, 8589934597n, 8589934598n, 8589934599n]);
        assert.equal(await contract.group.pair[1], 102n);
        calls.length = 0;
        await assert.rejects(contract.batch_transfer_2([10], [20, 30, 40]), /recipients/);
        await assert.rejects(contract.read_result({ first: 7, pair: [8] }), /group.pair/);
        assert.equal(calls.length, 0);
        await contract.batch_transfer_2([10, 20], [30, 40]);
        assert.deepEqual(calls, [[10n, 20n, 30n, 40n]]);
        const root = { toFelts: () => [1, 2, 3, 4] };
        const pairValue = { toFelts: () => [5, 6] };
        const result = await contract.read_number(root, pairValue);
        assert.deepEqual(result, contract instanceof PsyTokenContract ? [42n] : 42n);
        await assert.rejects(contract.read_number({ toFelts: () => [1, 2, 3] }, pairValue), /4 felts/);
        await assert.rejects(contract.read_result(new Group(7, [8])), /pair/);
        assert.deepEqual(new Group(7, [8, 9]).toFelts(), [7n, 8n, 9n]);
        assert.deepEqual(await contract.read_result({ first: 99, toFelts: () => [7, 8, 9] }), {
            root: [11n, 12n, 13n, 14n], flag: false, roots: [[1n, 2n, 3n, 4n], [5n, 6n, 7n, 8n]],
        });
    }
});

test("generates and executes PsyTokenContract bindings from psy-genesis/abi/PsyTokenContract.json", async (t) => {
    const genesisAbiPath = path.resolve(__dirname, "../../../../../psy-genesis/abi/PsyTokenContract.json");
    assert.equal(fs.existsSync(genesisAbiPath), true, `missing ${genesisAbiPath}`);

    const dir = fs.mkdtempSync(path.join(__dirname, ".generated-genesis-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    await new SDKGenerator(dir).generateFromAbiFile(genesisAbiPath);
    execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", dir], { stdio: "inherit" });

    const { PsyTokenContract } = require(path.join(dir, "PsyTokenContract.ts"));
    const calls = [];
    const provider = {
        getContractState: async (_cp, _contract, _user, offsets) => offsets,
        sendTransaction: async (_contract, method, args) => calls.push({ method, args }),
    };
    const signer = { provider, publicKey: "mock" };
    const genesisAbi = JSON.parse(fs.readFileSync(genesisAbiPath, "utf8"));

    for (const contract of [
        new Contract(0, genesisAbi, signer, { checkpointId: 1, userId: 1 }),
        new PsyTokenContract(1, 1, 0, signer),
    ]) {
        assert.equal(await contract.note_count, 8589934595n);
        await contract.withdraw(1n, 0xabn, 0x100000002n, 0xcd00000003n, 42n);
    }

    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, "withdraw");
    assert.equal(calls[0].args.length, 33);
    assert.deepEqual(calls[0].args, calls[1].args);
    assert.equal(calls[0].args[0], 1n);
    assert.deepEqual(calls[0].args.slice(1, 9), [0xabn, 0n, 0n, 0n, 0n, 0n, 0n, 0n]);
    assert.deepEqual(calls[0].args.slice(9, 17), [2n, 1n, 0n, 0n, 0n, 0n, 0n, 0n]);
});
