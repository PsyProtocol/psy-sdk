const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { AbiConverter, Contract, Interface, SDKGenerator } = require("../src");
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
    abi.contract.name = "BaseContract";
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

    const matrix = { kind: "array", item: pair, length: 3, item_felt_size: 2 };
    abi.contract.state.push({ name: "single_rows", offset: 110, felt_size: 2,
        type: { kind: "array", length: 2, item_felt_size: 1, item: { ...pair, length: 1 } } });
    abi.contract.state.push({ name: "matrix", type: matrix, offset: 120, felt_size: 6 });
    abi.contract.state.push({
        name: "groups", offset: 130, felt_size: 6,
        type: { kind: "array", item: group, length: 2, item_felt_size: 3 },
    });

    abi.contract.state.push({
        name: "roots_by_block", offset: 200, felt_size: 24,
        type: { kind: "array", item: hashes, length: 3, item_felt_size: 8 },
    });

    for (const name of ["target", "connect", "balance"]) {
        abi.contract.methods.push({ name, method_id: 100 + abi.contract.methods.length, state_mutability: "view",
            inputs: [], outputs: [], input_felt_count: 0, output_felt_count: 0 });
    }
    abi.contract.state.push({ name: "empty_rows", offset: 250, felt_size: 0,
        type: { kind: "array", item: { ...pair, length: 0 }, length: 2, item_felt_size: 0 } });
    abi.contract.state.push({ name: "target", type: felt, offset: 250, felt_size: 1 });
    const abiFile = path.join(dir, "abi.json");
    fs.writeFileSync(abiFile, JSON.stringify(abi));
    await new SDKGenerator(dir).generateFromAbiFile(abiFile);
    execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", dir], { stdio: "inherit" });
    const { BaseContract: PsyTokenContract, Group } = require(path.join(dir, "BaseContract.ts"));
    const { Signer } = require("@psy-protocol/psy-sdk");
    assert.equal(require("../src").Signer, undefined);
    assert.equal(typeof require(path.join(dir, "index.ts")).ContractFactory, "function");
    const iface = new Interface(abi);
    assert.deepEqual(iface.encodeFunctionData("batch_transfer_2", [[1, 2], [3, 4]]), [1n, 2n, 3n, 4n]);
    for (const words of [[], [1n, 2n], [undefined], [Number("9007199254740993")], [1.5]]) {
        assert.throws(() => iface.decodeFunctionResult("read_number", words), { code: "BAD_DATA" });
    }
    assert.equal(iface.decodeFunctionResult("read_number", [42]), 42n);
    assert.equal(iface.decodeFunctionResult("read_number", [9007199254740993n]), 9007199254740993n);
    assert.throws(() => iface.getFunction("missing"), /Unknown function/);
    assert.equal(Array.prototype.toFelts, undefined);
    const calls = [];
    const reads = [];
    const provider = {
        getContractState: async (cp, contract, user, offsets) => {
            reads.push([cp, contract, user, offsets]);
            return offsets;
        },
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
    const offline = new Contract(0, iface, provider);
    assert.equal(offline.attach(1).interface, iface);
    let lookups = 0;
    provider.getLatestCheckpointId = async () => { lookups++; return 0n; };
    provider.getUserId = async key => key === "mock" ? 0n : 12n;
    const signer = Signer.fromPublicKey("mock", provider);
    for (const instance of [new Contract(1, abi, signer), new PsyTokenContract(1, signer)]) {
        assert.equal(instance.target, 1);
        for (const name of ["target", "connect", "balance"]) {
            assert.equal((await instance.getFunction(name).populateTransaction()).method_name, name);
        }
        const before = lookups;
        await instance.getFunction("read_number").populateTransaction([1n, 2n, 3n, 4n], [5n, 6n]);
        assert.equal(lookups, before);
        await instance.note_root;
        assert.equal(lookups, before + 1);
        assert.deepEqual(reads[0].slice(0, 3), [0n, 1, 0n]);
        await instance.connect(new Signer("next", provider)).note_count;
        assert.equal(reads.at(-1)[2], 12n);
        reads.length = 0;
    }
    let attempts = 0;
    const flaky = new PsyTokenContract(1, { async getContractState() {
        if (++attempts === 1) throw new Error("temporary");
        return [8n];
    } }, { checkpointId: 1, userId: 1 });
    const row = flaky.matrix[0];
    await assert.rejects(Promise.resolve(row), /temporary/);
    assert.deepEqual(await Promise.all([row, row]), [[8n, 8n], [8n, 8n]]);
    assert.equal(attempts, 4);
    for (const contract of [
        new Contract(1, abi, signer, { checkpointId: 1, userId: 1 }),
        new PsyTokenContract(1, signer, { checkpointId: 1, userId: 1 }),
    ]) {
        assert.equal(reads.length, 0);
        assert.equal(await contract.note_count, 8589934595n);
        assert.equal(await contract.note_count, 8589934595n);
        assert.equal(reads.length, 1);
        contract.updateCheckpoint(8n);
        assert.equal(reads.length, 1);
        assert.equal(await contract.note_count, 8589934595n);
        assert.equal(reads[1][0], 8n);
        assert.deepEqual(await contract.note_root, [8589934596n, 8589934597n, 8589934598n, 8589934599n]);
        assert.equal(contract.target, 1);
        assert.equal(await contract.getState("target"), 250n);
        assert.equal((await contract.getFunction("target").populateTransaction()).method_name, "target");
        assert.throws(() => contract.getState("missing"), { code: "INVALID_ARGUMENT" });
        assert.deepEqual(await contract.single_rows[0], [110n]);
        assert.equal(await contract.single_rows[0][0], 110n);
        const beforeEmpty = reads.length;
        assert.deepEqual(await contract.empty_rows[0], []);
        assert.deepEqual(await contract.empty_rows[1], []);
        const readGroup = async () => contract.getState("group");
        const resolved = await readGroup();
        assert.equal(reads.length, beforeEmpty);
        assert.equal(await resolved.pair[1], 102n);
        assert.equal(contract.matrix.length, 3);
        assert.equal(contract.matrix[1].length, 2);
        const before = reads.length;
        for (const read of [() => contract.matrix[-1], () => contract.matrix[3],
            () => contract.matrix[0][-1], () => contract.matrix[0][2]]) {
            assert.throws(read, { code: "INVALID_ARGUMENT" });
        }
        assert.equal(reads.length, before);
        assert.equal(await contract.matrix[2][1], 125n);
        assert.equal(reads.length, before + 1);
        const row = contract.matrix[1];
        assert.deepEqual(await row, [122n, 123n]);
        assert.deepEqual(await row, [122n, 123n]);
        assert.equal(reads.length, before + 3);
        assert.equal(await contract.groups[1].pair[1], 135n);
        const hashStart = reads.length;
        assert.deepEqual(await contract.roots_by_block[2][1], [220n, 221n, 222n, 223n]);
        assert.equal(reads.length, hashStart + 4);
        calls.length = 0;
        reads.length = 0;
        const reader = contract.connect(provider);
        const next = reader.attach(0n).withCheckpoint(5n);
        assert.equal(next.target, 0n);
        assert.equal(contract.target, 1);
        assert.equal(next.checkpointId, 5n);
        const args = [[10, 20], [30, 40]];
        assert.deepEqual(await next.batch_transfer_2.populateTransaction(...args), {
            contract_id: 0n, method_name: "batch_transfer_2", inputs: [10n, 20n, 30n, 40n],
        });
        assert.equal(reads.length, 0);
        await assert.rejects(next.batch_transfer_2.send(...args), /Signer required/);
        await assert.rejects(contract.batch_transfer_2.staticCall(...args), /simulation/);
        const simulation = { metadata: { contract_call_data: { contract_calls: [{
            contract_id: 1, method_name: "batch_transfer_2", outputs: [],
        }] } } };
        const simulated = contract.connect({
            provider, simulateTransaction: async () => simulation,
            sendTransaction: async () => assert.fail("simulation submitted a transaction"),
        });
        assert.equal(await simulated.batch_transfer_2.simulate(...args), simulation);
        await simulated.batch_transfer_2.staticCall(...args);
        simulation.metadata.contract_call_data.contract_calls[0].contract_id = 9;
        await assert.rejects(simulated.batch_transfer_2.staticCall(...args), /mismatched/);
        assert.equal(simulated.batch_transfer_2.sendTracked, undefined);
        await assert.rejects(contract.read_number.send(), /view function/);
        assert.equal(calls.length, 0);
        const bound = next.connect(signer);
        assert.equal(await bound.getFunction("batch_transfer_2").send(...args), 1);
        assert.equal(next.runner, provider);
        assert.equal(next.connect(signer).runner, signer);
        calls.length = 0;
        await assert.rejects(contract.batch_transfer_2([10], [20, 30, 40]), /recipients/);
        await assert.rejects(contract.read_result({ first: 7, pair: [8] }), /group.pair/);
        assert.equal(calls.length, 0);
        await contract.batch_transfer_2([10, 20], [30, 40]);
        assert.deepEqual(calls, [[10n, 20n, 30n, 40n]]);
        const root = { toFelts: () => [1, 2, 3, 4] };
        const pairValue = { toFelts: () => [5, 6] };
        const result = await contract.read_number(root, pairValue);
        const viewRunner = {
            provider, publicKey: "view-only",
            async call(request) {
                assert.equal(this, viewRunner);
                assert.equal(request.method_name, "read_number");
                return [42n];
            },
        };
        const readOnly = contract.connect(viewRunner);
        assert.deepEqual(await readOnly.read_number(root, pairValue), result);
        await assert.rejects(readOnly.batch_transfer_2.send(...args), /Signer required/);
        const writeOnly = contract.connect({ provider, sendTransaction: async call => call.method_name });
        await assert.rejects(writeOnly.read_number(root, pairValue), /Signer required/);
        assert.equal(await writeOnly.batch_transfer_2.send(...args), "batch_transfer_2");
        assert.equal(calls.length, 1);
        assert.deepEqual(await contract.read_number.staticCall(root, pairValue), result);
        assert.deepEqual(result, 42n);
        await assert.rejects(contract.read_number({ toFelts: () => [1, 2, 3] }, pairValue), /4 felts/);
        await assert.rejects(contract.read_result(new Group(7, [8])), /pair/);
        assert.deepEqual(new Group(7, [8, 9]).toFelts(), [7n, 8n, 9n]);
        assert.deepEqual(await contract.read_result({ first: 99, toFelts: () => [7, 8, 9] }), {
            root: [11n, 12n, 13n, 14n], flag: false, roots: [[1n, 2n, 3n, 4n], [5n, 6n, 7n, 8n]],
        });
    }
});

test("each conversion has an independent type registry", () => {
    const converter = new AbiConverter();
    const first = converter.convert(token);
    const empty = {
        schema_version: token.schema_version,
        contract: { name: "Empty", state_tree_height: 0, state: [], methods: [] },
        types: [],
    };
    assert.deepEqual(converter.convert(empty), new AbiConverter().convert(empty));
    assert.deepEqual(converter.convert(token), first);
});

test("a connected wallet simulates and tracks one submission through the selected Realm", async () => {
    const { PsyProvider, Wallet } = require("@psy-protocol/psy-sdk");
    const hash = "31".repeat(32);
    let sends = 0;
    const prover = {
        addUser: async () => "pk",
        generateTxTrace: async () => ({ pk_hash: "pk", user_id: "10", tx_hash: hash,
            trace: { encoding: "json", payload: JSON.stringify({ finalization: { submit_end_cap_input: {
                core: { state_transition: { end_user_leaf_hash: hash } },
            } } }) } }),
        proveZkSignJob: async () => JSON.stringify({ type: "zk_sign", data: { proof: [1] } }),
        prepareTraceProofSchedule: async () => "schedule",
        getTraceProofJobStepIndices: async () => ({ cfc_step_indices: [], external_step_indices: [] }),
        proveUpsStartJob: async () => "ups",
        proveEndcapJobFromOutputJsons: async () => JSON.stringify({ type: "end_cap", data: { tx_hash: hash, proof: [1] } }),
        submitEndcapJob: async () => { sends++; return JSON.stringify({ type: "submit", data: { tx_hash: hash } }); },
        simulateContractCall: async (key, data) => {
            assert.equal(key, "pk");
            const [call] = data.contract_calls;
            assert.deepEqual(call.inputs, [2n, 3n, 4n, 5n]);
            return { metadata: { contract_call_data: { contract_calls: [{ ...call, outputs: [] }] } } };
        },
    };
    const provider = new PsyProvider({
        coordinator_configs: [], realm_configs: [{ id: 1, rpc_url: ["r"] }], users_per_realm: 10,
    }, { networkId: "regtest", prover });
    provider.getUserId = async () => 10;
    const realm = provider.getRealmForUser(10);
    realm.getLatestBlockState = async () => ({ checkpoint_id: sends ? 4 : 3 });
    realm.getUserTreeLeafHash = async cp => cp === 4n ? hash : "00".repeat(32);
    await Wallet.fromPrivateKey("fixture", provider);
    const contract = new Contract(0, token, provider.getSigner("pk"));
    const method = contract.getFunction("batch_transfer_2");
    await method.staticCall([2, 3], [4, 5]);
    assert.equal(sends, 0);
    const tx = await method([2, 3], [4, 5]);
    assert.deepEqual(await tx.wait({ timeoutMs: 500 }), { userId: 10n, hash, checkpointId: 4n });
    assert.equal(sends, 1);
    provider.destroy();
});

test("factory builds a layout-aware command for the connected user and submits only on deploy", async t => {
    const { ContractFactory } = require("../src");
    const { Wallet, PsyProvider } = require("@psy-protocol/psy-sdk");
    const definitions = [{}], built = [], sent = [];
    const prover = {
        addUser: async key => key,
        getDeployContractCmd: async (...args) => { built.push(args); return { deploy_contract: {} }; },
    };
    const provider = new PsyProvider({ coordinator_configs: [], realm_configs: [], users_per_realm: 1 },
        { networkId: "regtest", prover });
    t.after(() => provider.destroy());
    provider.getUserId = async key => key === "zero" ? 0 : 2;
    provider.coordinatorEdgeRpcProvider.deployContract = async cmd => { sent.push(cmd); return "de".repeat(32); };
    const wallet = await Wallet.fromPrivateKey("zero", provider);
    const factory = ContractFactory.fromCompileResult({ success: true, abi: token, compile_results: definitions }, wallet);
    assert.throws(() => new ContractFactory(token, [], wallet), { code: "INVALID_ARGUMENT" });
    await factory.getDeployTransaction();
    assert.deepEqual(built, [[0n, definitions, token, wallet.publicKey]]);
    assert.equal(sent.length, 0);
    const nextWallet = await Wallet.fromPrivateKey("other", provider);
    const next = factory.connect(nextWallet);
    const deployment = await next.deploy();
    assert.equal(deployment.contentHash, "de".repeat(32));
    provider.waitForDeployment = async hash => {
        assert.equal(hash, deployment.contentHash);
        return 1578n;
    };
    const contract = await deployment.waitForDeployment();
    assert.equal(contract.target, 1578n);
    assert.equal(contract.runner, next.runner);
    assert.deepEqual(built[1], [2n, definitions, token, nextWallet.publicKey]);
    assert.deepEqual(sent, [{ deploy_contract: {} }]);
    assert.equal(factory.attach(4).runner, wallet);
    assert.equal(next.attach(5).interface, next.interface);
});

test("real compiler output supplies the factory ABI and circuits", async () => {
    const { loadCompiler } = await import("@psy-protocol/psy-sdk");
    const { ContractFactory } = require("../src");
    const { compileSource } = await loadCompiler();
    const result = compileSource(`
        #[contract]
        #[derive(Storage)]
        pub struct Counter { pub value: Felt, }
        #[contract::write_method]
        pub fn set_value(value: Felt) {
            let c = CounterRef::new(ContractMetadata::current());
            c.value = value;
        }
    `);
    const factory = ContractFactory.fromCompileResult(result, { provider: {} });
    assert.deepEqual(factory.interface.encodeFunctionData("set_value", [2]), [2n]);
    assert.throws(() => factory.interface.encodeFunctionData("set_value", [Number.MAX_SAFE_INTEGER + 1]),
        { code: "INVALID_ARGUMENT" });
});

test("README TypeScript helpers resolve the built SDK packages under NodeNext", t => {
    const readme = fs.readFileSync(path.resolve(__dirname, "../../../../README.md"), "utf8");
    const dir = fs.mkdtempSync(path.join(__dirname, ".readme-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const scope = path.join(dir, "node_modules/@psy-protocol");
    fs.mkdirSync(scope, { recursive: true });
    fs.symlinkSync(path.resolve(__dirname, ".."), path.join(scope, "contract-sdk"), "junction");
    const helpers = ["previewTransfer", "compileForDeployment", "advance", "lookupDeposit"];
    const blocks = [...readme.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map(match => match[1]);
    for (const name of helpers) {
        const source = blocks.find(block => block.includes("export async function " + name + "("));
        assert.ok(source, "Missing README example for " + name);
        fs.writeFileSync(path.join(dir, name + ".mts"), source);
    }
    fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({
        compilerOptions: { module: "NodeNext", target: "ES2022", types: [], strict: true, noEmit: true },
        include: ["*.mts"],
    }));
    execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", dir], { stdio: "inherit" });
});

test("scalar reads retry after a transient failure and share successful reads", async () => {
    let calls = 0;
    const contract = new Contract(0, token, {
        async getContractState() {
            if (++calls === 1) throw new Error("temporary");
            return [8n];
        },
    }, { checkpointId: 1, userId: 0 });
    await assert.rejects(contract.balance, /temporary/);
    assert.deepEqual(await Promise.all([contract.balance, contract.balance]), [8n, 8n]);
    assert.equal(calls, 2);
});

test("single-slot storage rejects malformed responses and preserves zero", async () => {
    for (const words of [[], [1n, 2n], [undefined], [NaN], [0], [0n]]) {
        const contract = new Contract(0, token, { getContractState: async () => words }, { userId: 0, checkpointId: 0 });
        if (words.length === 1 && (words[0] === 0 || words[0] === 0n)) {
            assert.equal(await contract.balance, words[0]);
        } else {
            await assert.rejects(contract.balance, { code: "BAD_DATA" });
        }
    }
});

test("reserved entry names and zero-width view outputs compile and resolve", async t => {
    const { compileSource } = await (await import("@psy-protocol/psy-sdk")).loadCompiler();
    const result = compileSource(`
        #[contract] #[derive(Storage)]
        pub struct Counter { pub value: Felt, }
        #[contract::view_method]
        pub fn empty() -> [Felt; 0] { [0; 0] }
    `);
    assert.equal(result.success, true, result.error);
    for (const [name, exported] of [["Interface", "InterfaceContract"], ["index", "index"], ["types", "types"]]) {
        const dir = fs.mkdtempSync(path.join(__dirname, ".generated-"));
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
        const abi = structuredClone(result.abi);
        abi.contract.name = name;
        const file = path.join(dir, "abi.json");
        fs.writeFileSync(file, require("@psy-protocol/psy-sdk/rpc").PsyJSON.stringify(abi));
        await new SDKGenerator(dir).generateFromAbiFile(file);
        fs.writeFileSync(path.join(dir, "usage.ts"), `import { ${exported} } from "./index";
            export function call(contract: ${exported}): Promise<[]> { return contract.empty(); }`);
        execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", dir], { stdio: "inherit" });
        const entry = require(path.join(dir, "index.ts"));
        const contract = new entry[exported](1, { provider: {}, call: async () => [] });
        assert.deepEqual(await contract.empty(), []);
        assert.deepEqual(new entry.Interface(abi).decodeFunctionResult("empty", []), []);
    }
});

test("generates and executes PsyTokenContract bindings from psy-genesis/abi/PsyTokenContract.json", async (t) => {
    const genesisAbiPath = path.resolve(__dirname, "../../../../psy-genesis/abi/PsyTokenContract.json");
    assert.equal(fs.existsSync(genesisAbiPath), true, `missing ${genesisAbiPath}`);

    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "generated-genesis-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    await new SDKGenerator(dir).generateFromAbiFile(genesisAbiPath);
    const { dependencies } = require(path.join(dir, "package.json"));
    assert.deepEqual(Object.keys(dependencies).sort(), ["@psy-protocol/psy-sdk", "ethers"]);
    for (const [name, version] of Object.entries(dependencies)) {
        assert.ok(version && !version.startsWith("workspace:"));
        const dest = path.join(dir, "node_modules", name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.symlinkSync(path.resolve(__dirname, "../node_modules", name), dest, "junction");
    }
    execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", dir], { stdio: "inherit" });

    const { PsyTokenContract } = require(path.join(dir, "PsyTokenContract.ts"));
    const calls = [];
    const provider = {
        getContractState: async (_cp, _contract, _user, offsets) => offsets,
        sendTransaction: async (_contract, method, args) => calls.push({ method, args }),
    };
    const signer = require("@psy-protocol/psy-sdk").Signer.fromPublicKey("mock", provider);
    const genesisAbi = JSON.parse(fs.readFileSync(genesisAbiPath, "utf8"));

    const tokenAddress = [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0xabn];
    const amount = [0n, 0n, 0n, 0n, 0n, 0n, 1n, 2n];
    const recipient = [0n, 0n, 0n, 0n, 0n, 0n, 0xcdn, 3n];
    const nonce = [0n, 0n, 0n, 0n, 0n, 0n, 0n, 42n];
    for (const contract of [
        new Contract(0, genesisAbi, signer, { checkpointId: 1, userId: 1 }),
        new PsyTokenContract(0, signer, { checkpointId: 1, userId: 1 }),
    ]) {
        assert.equal(await contract.note_count, 8589934595n);
        await contract.withdraw(1n, tokenAddress, amount, recipient, nonce);
    }

    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, "withdraw");
    assert.equal(calls[0].args.length, 33);
    assert.deepEqual(calls[0].args, calls[1].args);
    assert.equal(calls[0].args[0], 1n);
    assert.deepEqual(calls[0].args.slice(1, 9), tokenAddress);
    assert.deepEqual(calls[0].args.slice(9, 17), amount);
    assert.deepEqual(calls[0].args.slice(17, 25), recipient);
    assert.deepEqual(calls[0].args.slice(25, 33), nonce);
});

test("rejects unsafe ABI identifiers and sizes before writing SDK files", async (t) => {
    const dir = fs.mkdtempSync(path.join(__dirname, ".generated-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const input = path.join(dir, "abi.json");
    const output = path.join(dir, "sdk");
    const generator = new SDKGenerator(output);
    for (const change of [
        ({ contract }) => contract.name = "default",
        ({ contract }) => contract.name = "class",
        ({ contract }) => contract.name = "number",
        ...["globalThis", "Promise", "exports", "require"].flatMap(name => [
            ({ contract }) => contract.name = name,
            ({ types }) => types[0].name = name,
        ]),
        ({ types }) => types[0].name = "export",
        ({ contract }) => contract.name = "../outside",
        ({ contract }) => contract.name = "bad\\name",
        ({ contract }) => contract.name = ["Token"],
        ({ contract }) => contract.methods[0].name = "bad'name",
        ({ contract }) => contract.state[0].name = "bad\nname",
        ({ contract }) => contract.methods[0].inputs[0].name = "0arg",
        ({ contract }) => contract.methods[0].outputs.push({ name: "bad-name", type: contract.state[0].type }),
        ({ types }) => types[0].name = "bad type",
        ({ types }) => types[0].fields[0].name = "bad.field",
        ({ contract }) => contract.methods[0].inputs[0].type.item.name = "bad type",
        ({ contract }) => contract.methods[0].inputs[0].type.length = "two",
    ]) {
        const abi = structuredClone(token);
        change(abi);
        fs.writeFileSync(input, JSON.stringify(abi));
        await assert.rejects(generator.generateFromAbiFile(input), /Invalid ABI (identifier|size)/);
        assert.deepEqual(fs.readdirSync(dir), ["abi.json"]);
    }
});

test("SDK writer confines files to the output directory and rejects links", (t) => {
    const dir = fs.mkdtempSync(path.join(__dirname, ".generated-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const output = path.join(dir, "sdk");
    const sibling = path.join(dir, "sdk-other");
    fs.mkdirSync(output);
    fs.mkdirSync(sibling);
    const target = path.join(sibling, "keep.ts");
    fs.writeFileSync(target, "original");
    const generator = new SDKGenerator(output);
    for (const name of ["../sdk-other/keep.ts", "..\\sdk-other\\keep.ts", target]) {
        assert.throws(() => generator.writeFile(name, "replacement"), /Invalid SDK output path/);
    }
    fs.symlinkSync(sibling, path.join(output, "runtime"), "junction");
    fs.linkSync(target, path.join(output, "linked.ts"));
    assert.throws(() => generator.writeFile("runtime/keep.ts", "replacement"), /Unsafe SDK output directory/);
    assert.throws(() => generator.writeFile("linked.ts", "replacement"), /Unsafe SDK output file/);
    assert.equal(fs.readFileSync(target, "utf8"), "original");
});

test("layout serialization distinguishes bigint literals from strings and escaped quotes", () => {
    const { OriginalFormatContractGenerator } = require("../src/generator/original-format-generator");
    const [contract] = new AbiConverter().convert(token).contracts;
    contract.user_variable_positions[0].offset = -5n;
    for (const text of ['quoted "123n', "5n", "-5n", "0n", "0005n"]) {
        contract.functions[0].state_mutability = text;
        const source = new OriginalFormatContractGenerator(contract).generate();
        assert.ok(source.includes('"state_mutability":' + JSON.stringify(text)));
        assert.ok(source.includes('"offset":-5n'));
    }
});

test("reserved property names survive generation without becoming invalid bindings", async t => {
    const dir = fs.mkdtempSync(path.join(__dirname, ".generated-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const abi = structuredClone(token);
    abi.contract.name = "KeywordExample";
    abi.contract.methods[1].name = "require";
    abi.contract.state[1].name = "Promise";
    abi.types[0].fields[1].name = "globalThis";
    abi.types[0].fields[2].name = "exports";
    abi.contract.methods[0].name = "default";
    abi.contract.methods[0].inputs[0].name = "class";
    abi.contract.state[0].name = "export";
    abi.types[0].fields[0].name = "return";
    const file = path.join(dir, "abi.json");
    fs.writeFileSync(file, JSON.stringify(abi));
    await new SDKGenerator(dir).generateFromAbiFile(file);
    // CommonJS binding conflicts are only diagnosed when TypeScript emits JavaScript.
    execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", dir, "--noEmit", "false"], { stdio: "inherit" });
    const bindings = require(path.join(dir, "KeywordExample.js"));
    const event = new bindings[abi.types[0].name](1n, 2n, 3n);
    assert.equal(event.return, 1n);
    assert.deepEqual(event.toFelts(), [1n, 2n, 3n]);
    const prototype = bindings.KeywordExample.prototype;
    for (const key of ["default", "export", "require", "Promise"]) assert.equal(typeof Object.getOwnPropertyDescriptor(prototype, key).get, "function");
});
