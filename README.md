# Psy SDK User Guide

Start with [your first read](#your-first-read). All you need is the Coordinator RPC URL for your network. Once you can read a checkpoint, choose the Realm, contract, or wallet APIs your application needs. This guide covers version 2.1.0 of the TypeScript SDK and contract package, with source build instructions and Rust entry points at the end.

| Task | Start here |
| --- | --- |
| Query chain state from a browser, script, or backend | [Your first read](#your-first-read) · [Read account and contract state](#read-account-and-contract-state) |
| Connect an existing EVM wallet to sign in and authorize transfers | [Browser wallet](#browser-wallet) |
| Manage a Psy signing key, send tokens, or claim a transfer | [In-memory wallet](#in-memory-wallet) · [Public transfers and claims](#public-transfers-and-claims) |
| Read and write contracts using an ABI, or compile a contract | [Contracts and compiler](#contracts-and-compiler) |
| Save a transaction trace and resume proving later | [Step-by-step proving](#step-by-step-proving) |
| Receive a private transfer, deposit, or withdraw | [Private transfers and batch claims](#private-transfers-and-batch-claims) · [Cross-chain bridge](#cross-chain-bridge) |
| Claim worker rewards on L1 | [Worker reward claims](#worker-reward-claims) |
| Build a modified SDK or diagnose a problem | [Source builds and Rust](#source-builds-and-rust) · [Troubleshooting](#troubleshooting) |

## Your first read

Install the main package in your application directory. These examples use pnpm and a Node.js runtime with ES modules, global `fetch`, and `BigInt`. Browser projects can use the same imports.

```sh
pnpm add @psy-protocol/psy-sdk@2.1.0
```

Save examples marked `js` as `.mjs` files. Examples marked `ts` include type annotations and belong in a TypeScript project.

Create `checkpoint.mjs` and pass your network’s **Coordinator Edge JSON-RPC** URL on the command line. The localhost configuration uses `http://127.0.0.1:1337`. Start the local network before running this example.

```js
import { CoordinatorEdgeRpcProvider, PsyJSON } from "@psy-protocol/psy-sdk";

const url = process.argv[2];
if (!url) throw new Error("Pass a Coordinator RPC URL");
const coord = new CoordinatorEdgeRpcProvider(url);
const checkpoint = await coord.getLatestCheckpointId();
const state = await coord.getBlockState(checkpoint);
console.log("checkpoint =", checkpoint);
console.log(PsyJSON.stringify(state, 2));
```

```sh
node checkpoint.mjs http://127.0.0.1:1337
```

The first line prints the latest checkpoint ID. The remaining output shows the state at that checkpoint. Reuse the ID for related reads so that all values on a page come from the same snapshot. Fetch a new ID when you refresh the page.

### Numbers and identifiers

| Field | How to use it |
| --- | --- |
| userId | Numeric Psy account ID. Use the recipient’s ID for a public transfer. |
| pkHash / publicKeyHex | Identifies the Psy signing identity. The Coordinator uses it to look up the user ID and the signer provider uses it to select an account. Pass through the value returned by the SDK. |
| evmAddress | EVM wallet address used for connection and signing requests. A withdrawal also takes a destination-chain recipient address. |
| shieldAddress | Private receiving address. An EVM wallet session returns four colon-separated hexadecimal values or null. Check availability before building a transaction. |
| contract_id | ID of a contract deployed on the selected network. Look up the token in that deployment before building a call. |
| amount | Integer in the token’s smallest unit. Format it using that token’s decimals for display. The network’s native_currency_decimal applies to the native currency. |
| checkpoint_id | State height used for reads, indexing, or proofs. Store the height and network alongside a saved proof. |

Keep large integers from forms or APIs as decimal strings until you can convert them with `BigInt(text)`. Set your TypeScript target to ES2020 or later for bigint literals such as `1n`. The SDK’s JSON codec preserves integers beyond JavaScript’s safe integer range.

```js
import { PsyJSON } from "@psy-protocol/psy-sdk";
const text = PsyJSON.stringify({ amount: 9007199254740993n });
const data = PsyJSON.parse(text);
console.log(data.amount === 9007199254740993n); // true
```

Safe integers can still parse as `number`. Convert operands to `bigint` before integer arithmetic, and use `.toString()` for claim fields declared as strings.

## Read account and contract state

The Coordinator provides the global checkpoint height and account index. A Realm serves user leaves, contract storage slots, and their Merkle proofs. Take `coordinator_configs`, `realm_configs`, and `users_per_realm` from the same deployment. See the [example configuration](psy-genesis/config.json) and [configuration types](psy-ts-sdk/packages/psy-sdk/src/config/index.ts).

Save the example as `token.mjs` and copy `psy-genesis/config.json` next to it. The CLI uses `import.meta.main` on Node.js 24.10. Importing the module exposes the query function. The configuration path is relative to the script, so adjust `configUrl` if you keep the file elsewhere.

```js
import { readFile } from "node:fs/promises";
import { MultiCoordinatorRpcProvider, MultiRealmRpcProvider, PsyJSON } from "@psy-protocol/psy-sdk";

export async function readAccount(network, pkHash, contractId, slots) {
  const coord = new MultiCoordinatorRpcProvider(network.coordinator_configs);
  const realms = new MultiRealmRpcProvider(network.realm_configs, network.users_per_realm);
  const userId = await coord.getUserId(pkHash);
  const realmId = realms.getRealmId(userId);
  if (!network.realm_configs.some(r => r.id === realmId)) {
    throw new Error(`Network configuration is missing realm ${realmId}`);
  }
  const realm = realms.getRpcProviderByUserId(userId);
  const cp = await coord.getLatestCheckpointId();
  const [user, values] = await Promise.all([
    realm.getUserLeafData(cp, userId),
    realm.getSlotValues(cp, userId, contractId, slots),
  ]);
  return { checkpoint: cp, userId, user, values };
}

if (import.meta.main) {
  const [stage, pkHash, contract, ...slots] = process.argv.slice(2);
  if (!stage || !pkHash || !contract || !slots.length) {
    console.error("Usage: node token.mjs <network> <pkHash> <contract-id> <slot> [more-slots...]");
    process.exitCode = 1;
  } else {
    const configUrl = new URL("./config.json", import.meta.url);
    const { networks } = PsyJSON.parse(await readFile(configUrl, "utf8"));
    if (!Object.hasOwn(networks, stage)) throw new Error(`Unknown network ${stage}`);
    const result = await readAccount(networks[stage], pkHash, BigInt(contract), slots.map(BigInt));
    console.log(PsyJSON.stringify(result, 2));
  }
}
```

Run this command from the directory containing the script. Substitute a registered account’s Psy public key hash and a deployed token contract ID from the same network. The final argument selects slot 0. Append more slot numbers to read them in the same call.

```sh
node ./token.mjs localhost 'your-account-pkHash' 'your-token-contract-id' 0
```

The script prints `checkpoint`, `userId`, the user leaf (`user`), and the slot values (`values`). If you request only slot 0, `values[0]` is its value for that user, contract, and checkpoint.

- The Realm ID is `Math.floor(userId / users_per_realm)`. The current router can fall back to the first configured node when the target Realm is missing, so the example checks the ID first.
- `user.balance` and `user.nonce` belong to the user leaf. To read a token balance, look up the balance slot in the token ABI and read it for the account at the selected height.
- `slots` is an array of slot numbers. Check argument order: the wallet provider takes `getContractState(checkpointId, contractId, userId, slots)`, while the Realm takes `getSlotValues(checkpointId, userId, contractId, slots)`.
- Use the Realm’s `getUserContractStateTreeMerkleProof` to fetch a state proof. Record the checkpoint, user ID, contract ID, slot, and corresponding root so you can associate the proof with the state it represents.
- If the Coordinator has advanced beyond the state the Realm can serve, retry the same height later. Keep the read height with displayed data so a new user leaf and an older storage value cannot appear as one snapshot.

The [Coordinator RPC guide](psy-ts-sdk/packages/psy-sdk/src/coord-edge-rpc/README.md) and [Realm RPC guide](psy-ts-sdk/packages/psy-sdk/src/realm-edge-rpc/README.md) cover caching, retries, multiple endpoints, and lower-level calls. Account for the latest-height cache TTL when checking a recent registration or transaction.

## Browser wallet

For a dApp that already uses wagmi, share its wagmi configuration with the SDK and provide a prover Worker. The SDK manages the session, requests wallet signatures, and generates proofs locally. Install the wallet package and its runtime dependencies:

```sh
pnpm add @psy-protocol/evm-wallet @psy-protocol/psy-sdk@2.1.0 'wagmi@^2.12' 'viem@^2.21' 'ethers@^6.13'
```

Create `prover.worker.ts` in the browser project:

```ts
import "@psy-protocol/evm-wallet/worker";
```

Create `wallet.ts` alongside the Worker. Pass the wagmi configuration your app already uses for wallet connections. The bundler must support module Workers and `new URL(..., import.meta.url)`.

```ts
import { createPsyWallet, type PsyWalletConfig } from "@psy-protocol/evm-wallet";

export function openWallet(wagmiConfig: PsyWalletConfig["wagmiConfig"]) {
  return createPsyWallet({
    network: "testnet",
    wagmiConfig,
    createWorker: () => new Worker(new URL("./prover.worker.ts", import.meta.url), {
      type: "module",
    }),
  });
}
```

1. Create one client at application startup and reuse it. Select the built-in `testnet` or `localhost` preset, pass a custom configuration created with `definePsyNetwork`, or use `overrides` to change preset fields.
2. Subscribe with `wallet.session.onChange(({ phase }) => renderPhase(phase))` and keep the unsubscribe function it returns. Read the initial state with `getState()`.
3. Call `await wallet.session.login()` when the user clicks **Sign in**. Disable the button while login is in progress because a second call throws. The phases are `connecting`, `preparing-prover`, and `finishing-registration`, followed by `authed` on success.
4. Use the returned `userId`, `pkHash`, `evmAddress`, and `shieldAddress`. Use the original `authVersion` when restoring an account because the login signature contributes to privacy identity derivation. The session contains private randomness and a Nostr private key. Log only the public fields your UI needs.
5. Read the current session for each operation. Recheck whether the user can send after an account switch or logout. Call `wallet.session.logout()` to sign out. On teardown, unsubscribe and call `wallet.dispose()` to release listeners and the Worker.

The React entry point in this version exports a marker constant. React applications can subscribe to the headless client from a component or Context and unsubscribe in the cleanup function. See the [wallet client](psy-ts-sdk/packages/evm-wallet/src/client.ts) and [session lifecycle](psy-ts-sdk/packages/evm-wallet/src/session/controller.ts).

## In-memory wallet

Applications that manage Psy keys can use `createMemoryWalletProvider(networkConfig)`. The factory currently sets its internal network ID to `regtest`. The example assumes a local chain with the matching network magic. For another deployment, check the network ID, configuration, and prover build stage before assembling a `PsyUserWalletProvider`.

Save this helper as `account.mjs` in your application directory. It accepts the deployment configuration and the private key of an existing ZKSign account.

```js
import { createMemoryWalletProvider, SignType } from "@psy-protocol/psy-sdk";

export async function loadLocalAccount(network, privateKeyHex) {
  const provider = await createMemoryWalletProvider(network);
  const keys = provider.signerProvider;
  if (!keys.importPrivateKey) throw new Error("This signer provider cannot import keys");
  const signer = await keys.importPrivateKey(privateKeyHex, SignType.ZKSign);
  const pkHash = await signer.getPublicKeyHex();
  const wallets = await provider.getUserWallets();
  for (const wallet of wallets) {
    if (await wallet.signer.getPublicKeyHex() === pkHash) return { provider, wallet, pkHash };
  }
  throw new Error("Imported signer missing from wallet list");
}
```

- **Existing account.** Import the key with its original signing type and circuit version or fingerprint. This example uses ZKSign. Importing adds the signer to the in-memory list. Calling `addUser` or `registerUser` alone forwards the request to the prover. Restore the signer through your application’s key management flow after a page reload.
- **New account.** After the user confirms registration, call `provider.signerProvider.registerUser(privateKeyHex, signType, fingerprint)` and import the same identity. Check `getUserId(pkHash)` on the Coordinator before fetching the wallet list again. Investigate RPC connectivity if the lookup fails before deciding whether to register.
- **Balance.** Call `await wallet.getUserInfo()` or `await wallet.getBalance()`. A refresh error sets `wallet.status = false` and returns zero values. Check the status before displaying the balance. For a specific checkpoint, read directly from the Realm.
- **Transactions.** Submit with `await wallet.execContractCall(pkHash, calls)`. Use `execContractCallWithTrace` when you need execution metadata. Keep private keys in the trusted local signing environment and out of source code, logs, and telemetry.

### Register a new account and wait for its ID

Registration submits a request to the Coordinator. The returned public key hash lets you track it across page reloads. Keep it with the network identifier as soon as the call returns. Once `getUserId` succeeds, use that user ID to route to the Realm. Zero is a valid ID.

```js
import { SignType } from "@psy-protocol/psy-sdk";

// Call once, after the owner approves registration.
export async function register(provider, privateKeyHex) {
  return provider.signerProvider.registerUser(privateKeyHex, SignType.ZKSign);
}

// This helper only reads state. It can also resume a previous registration.
export async function waitForUserId(provider, pkHash, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  do {
    try {
      return await provider.coordinatorEdgeRpcProvider.getUserId(pkHash);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
  } while (Date.now() < deadline);
  throw new Error("User ID lookup timed out; check the Coordinator and retry the lookup", {
    cause: lastError,
  });
}
```

The timeout and polling interval are application choices. If a lookup times out, keep the original pkHash and inspect the last RPC error. After registration becomes visible, use `loadLocalAccount` with the same key and signing type. For an existing account, start with key import. See the node's [TypeScript SDK registration guide](https://github.com/PsyProtocol/psy-node/blob/b560dd071bc289bba2031e3a6066a04bcd9d6103/docs/src/sdk/typescript.md#4-user-registration).

## Public transfers and claims

Save the two functions below in `payments.mjs` alongside `account.mjs`. Both operations use the main `@psy-protocol/psy-sdk` package. The sender and recipient each obtain their own `wallet` from [loadLocalAccount](#in-memory-wallet). Each runs the corresponding function in their own signing environment.

```js
export async function transfer(senderWallet, tokenId, recipientUserId, amount) {
  const units = BigInt(amount);
  if (units <= 0n) throw new Error("Amount must be positive");
  const pkHash = await senderWallet.signer.getPublicKeyHex();
  return senderWallet.execContractCall(pkHash, {
    contract_id: BigInt(tokenId),
    method_name: "transfer",
    inputs: [BigInt(recipientUserId), units],
  });
}

export async function claim(recipientWallet, tokenId, senderUserId) {
  const pkHash = await recipientWallet.signer.getPublicKeyHex();
  return recipientWallet.execContractCall(pkHash, {
    contract_id: BigInt(tokenId),
    method_name: "claim",
    inputs: [BigInt(senderUserId)],
  });
}
```

The sender checks the token contract ID, recipient’s Psy user ID, and amount in the token’s smallest unit, then calls `transfer`. After inclusion, the recipient calls `claim` on the same token contract with the original sender’s Psy user ID. Each function returns its own submission hash. If submission times out, check the original transaction and account state before retrying. See the [token ABI](psy-genesis/abi/PsyTokenContract.json).

### Run a transfer and claim on localhost

Use two registered ZKSign accounts. Each account holder runs the following script in their own environment with their own `PSY_PRIVATE_KEY`. The sender needs a spendable balance in the chosen token. Save the script as `send-or-claim.mjs` next to `account.mjs`, `payments.mjs`, and the copy of `config.json` used above.

```js
import config from "./config.json" with { type: "json" };
import { loadLocalAccount } from "./account.mjs";
import { transfer, claim } from "./payments.mjs";

const [action, otherUserId, amount, ...extra] = process.argv.slice(2);
if (!["transfer", "claim"].includes(action) || !/^\d+$/.test(otherUserId ?? "") ||
    extra.length || (action === "transfer" ? !/^\d+$/.test(amount ?? "") : amount !== undefined)) {
  throw new Error("Usage: node send-or-claim.mjs transfer USER_ID AMOUNT | claim USER_ID");
}
const key = process.env.PSY_PRIVATE_KEY;
if (!key) throw new Error("Set PSY_PRIVATE_KEY for the account signing this operation");
const { wallet } = await loadLocalAccount(config.networks.localhost, key);
if (!wallet.status) throw new Error("Check the account registration and localhost RPC connection");

const tokenId = 0n; // PsyTokenContract in the repository genesis
const txHash = action === "transfer"
  ? await transfer(wallet, tokenId, otherUserId, amount)
  : await claim(wallet, tokenId, otherUserId);
console.log(action, "submitted:", txHash);
```

For example, suppose user 7 wants to send 100 base units to user 12. Replace these illustrative IDs with the IDs of your accounts. Each command submits a transaction.

| Who runs it | When | Command |
| --- | --- | --- |
| User 7 | After reviewing the recipient, token, and amount | `node send-or-claim.mjs transfer 12 100` |
| User 12 | After the sender’s transfer is included | `node send-or-claim.mjs claim 7` |

Record both transaction hashes. To check the resulting token balance, run the ABI read below for user 12 at a checkpoint that includes the claim. A checkpoint advancing on its own does not establish that a specific transaction was included.

The ABI also provides `batch_transfer_2` and `batch_transfer_5`. For two transfers, the flattened inputs are `[recipientA, recipientB, amountA, amountB]`, corresponding to two fixed-length arrays. To call several contract methods, pass the signer a nonempty array of calls in execution order.

## Contracts and compiler

Install the ABI runtime and obtain the deployed contract ID, its ABI, the user ID, and a checkpoint. Multiple deployments can share an ABI. Pass the intended deployment’s contract ID to the constructor.

```sh
pnpm add @psy-protocol/contract-sdk@2.1.0
```

### Read user 0’s token balance without a signing key

This example works with public RPC endpoints. Copy the [token ABI](psy-genesis/abi/PsyTokenContract.json) alongside the network configuration and save the code as `balance.mjs` in the same directory. Run `node balance.mjs` using Node.js 24.10. To inspect another account, change `userId`. For another token, use its deployed contract ID and matching ABI. The `precompiles` list in [circuits.json](psy-genesis/circuits.json) maps each precompiled contract to its `contract_id` and `abi_file` under `psy-genesis/abi/<ContractName>.json`.

```js
import { Contract } from "@psy-protocol/contract-sdk";
import { MultiCoordinatorRpcProvider, MultiRealmRpcProvider } from "@psy-protocol/psy-sdk";
import config from "./config.json" with { type: "json" };
import abi from "./PsyTokenContract.json" with { type: "json" };

const network = config.networks.localhost;
const userId = 0n;
const tokenId = 0n;
const coordinator = new MultiCoordinatorRpcProvider(network.coordinator_configs);
const realms = new MultiRealmRpcProvider(network.realm_configs, network.users_per_realm);
const realm = realms.getRpcProviderByUserId(userId);
const checkpointId = await coordinator.getLatestCheckpointId();
const reader = {
  getContractState: (cp, contract, user, slots) => realm.getSlotValues(cp, user, contract, slots),
};
const token = new Contract(tokenId, abi, reader, { userId, checkpointId });
console.log("checkpoint =", checkpointId, "balance (base units) =", String(await token.balance));
```

Here the two zeroes select different things: `userId` selects whose storage to read, and `tokenId` selects PsyTokenContract. The runtime uses the ABI to resolve `balance` to slot 0. A value of zero is a valid balance. If the RPC call fails, propagate the error so the UI can distinguish a failed read from an empty balance. To repeat the read at a historical checkpoint, supply that checkpoint explicitly when constructing the contract.

### Bind a signer for contract methods

```ts
import { Contract, Signer, type AbiInput, type IContractProvider } from "@psy-protocol/contract-sdk";

export function openToken(
  abi: AbiInput, provider: IContractProvider, pkHash: string,
  tokenId: bigint, userId: bigint, checkpointId: bigint,
) {
  const signer = Signer.fromPublicKey(pkHash, provider);
  return new Contract(tokenId, abi, signer, { userId, checkpointId });
}
```

- **Read storage.** Implement `IContractStateReader.getContractState` and pass the reader as the third constructor argument to read ABI-defined state. For historical reads, retain the user ID and checkpoint. `withCheckpoint(cp)` creates another snapshot, while `updateCheckpoint(cp)` updates the existing instance.
- **Call a method.** Bind a Signer. `Signer.fromPublicKey` references an existing identity and the provider resolves its signer. For example, `await token.callMethod("transfer", recipientId, amount)` serializes arguments according to the ABI, including arrays and structs. Methods without an ABI return value resolve to undefined. Use the preceding section’s wallet interface when you need the transaction hash.
- **Execute a view.** The runtime calls `provider.callViewFunction` with the wallet identity and returns the outputs. The constructor’s checkpoint applies to storage reads. The view provider call has no height parameter, so use a slot read for historical values.
- **Select or generate bindings.** For an ABI containing multiple contracts, set `contractName` in the options. Follow the deployed ABI’s method names, array lengths, and field order. From the contract package directory, run `pnpm exec tsx src/cli.ts -i <abi-file> -o <output-directory>` to generate bindings. See the [contract runtime](psy-ts-sdk/packages/contract-sdk/src/runtime/contract.ts) and [generator CLI](psy-ts-sdk/packages/contract-sdk/src/cli.ts).

### Generate bindings from a deployment ABI

From the SDK repository root, this command reads the genesis token ABI and generates bindings in a separate output directory. Substitute the ABI produced for your deployment when working with a custom contract.

```sh
cd psy-ts-sdk/packages/contract-sdk
pnpm exec tsx src/cli.ts -i ../../../psy-genesis/abi/PsyTokenContract.json -o ./generated
```

The package’s `pnpm generate` shortcut instead reads `./abi/contract.abi.json`. Its basic demo imports the bindings from `generated`, uses its own network configuration, and performs registration and contract operations. Review the demo account and network before running `pnpm example:basic` from the `demo` directory. Use the read-only balance example above when all you need is a storage query. See the [generator CLI](psy-ts-sdk/packages/contract-sdk/src/cli.ts) and [basic demo source](psy-ts-sdk/packages/contract-sdk/demo/src/examples/basic-usage.ts).

The compiler entry point can compile a single source file or an in-memory, multi-file project synchronously. This function returns the function circuit definitions used for deployment:

```ts
import { compileSource } from "@psy-protocol/psy-sdk/local-web-compiler";
export function compileForDeployment(source: string) {
  const result = compileSource(source);
  if (!result.success || !result.compile_results) {
    throw new Error(`${result.error ?? "Compilation failed"} at offset ${result.error_offset ?? "unknown"}`);
  }
  return result.compile_results;
}
```

For multiple files, use `compileProject({ entry, files })`. The entry is an array of path components. Each item in files pairs a path-component array with the file contents. To debug execution, call `interpretSource(source, request)` or `interpretProject(project, request)` with `method_name`, `inputs`, `execution_context`, and `initial_state` as needed. Inspect `execution_result` on success. Deploy with the bound `wallet.signer.deployContract(deployer, circuitDefs)`, save the submission result, then look up the assigned contract ID in the deployment record and store it with the ABI. See the [compiler inputs and results](psy-ts-sdk/packages/psy-sdk/src/local-web-compiler/compiler.ts).

## Step-by-step proving

To support progress reporting, interruption, or resumption, call `wallet.generateTxTrace(pkHash, calls)` first. The returned trace envelope contains a `sig_hash` that can identify a local proving job. Proving and submission follow separately. For claims, use `generateBatchClaimTxTrace(pkHash, claims)` to obtain the same kind of envelope.

```ts
import type { IPsyUserWallet, GeneratedTxTraceJson, ProvingStateBlobJson,
  ProvingProofBlobJson } from "@psy-protocol/psy-sdk";

export async function advance(
  wallet: IPsyUserWallet, pkHash: string, envelope: GeneratedTxTraceJson,
  state?: ProvingStateBlobJson, proofs?: ProvingProofBlobJson[],
) {
  const step = await wallet.proveTxTraceStep(pkHash, envelope, state, proofs);
  if (step.done) return { status: "submitted" as const, txHash: step.tx_hash };
  if ("error" in step) throw new Error(step.error);
  return { status: "pending" as const, state: step.state, proofs: step.proofs };
}
```

Omit state and proofs on the first call. After a pending step, save the envelope, returned state, and proofs. Resume with the proofs required by the same job, keeping earlier proofs available for later steps. Stop advancing when you receive a transaction hash. Key saved progress by network, account, and sig_hash. For parallel jobs, use `proveTxTraceConcurrent(pkHash, envelope)`. See the [wallet interface](psy-ts-sdk/packages/psy-sdk/src/wallet/types.ts) and [proof data types](psy-ts-sdk/packages/psy-sdk/src/local-prover-rpc/types.ts).

## Private transfers and batch claims

1. Obtain the recipient’s shieldAddress and the token contract ID. Build `private_transfer(receiver, value, note_commitment)` according to the token ABI. The repository ABI expects four receiver limbs, one amount, and four commitment limbs in that order. Construct the note according to the protocol, deliver the claim material to the recipient, and save the transaction identifier.
2. Once the transfer is included in a checkpoint, the recipient obtains the note’s inclusion proof. Keep its checkpoint, user_tree_root, note_root_slot, and token_contract_id together. Use the snapshot associated with the proof and keep the claim pending until the proof becomes available.
3. Build a ClaimBatchItem from the received material. For private_transfer, both the outer contract_id and claim.token_contract_id must match the token in the proof. The raw claim also includes owner, nullifier, note_commitment, amount, random0, random1, and either raw proof bytes or Base64-encoded bincode. Preserve the producer’s encoding and any verifier metadata.
4. After the recipient confirms, load the claiming account with `loadLocalAccount` from the [in-memory wallet example](#in-memory-wallet). Pass the prepared, nonempty claims array to that provider’s prover. Save the returned transaction hash, then refresh the balance once the target checkpoint is visible.

```js
const { provider, pkHash } = await loadLocalAccount(network, privateKeyHex);
if (!claims.length) throw new Error("Provide at least one claim item");
const txHash = await provider.prover.claimBatch(pkHash, claims);
console.log("Claim submitted", txHash);
```

| ClaimBatchItem.type | Shape of data | Source |
| --- | --- | --- |
| public | ContractCallArgs | A public contract call, such as a recipient’s claim |
| private_transfer | { contract_id, claim } | Verified private note and inclusion proof |
| claim_shield_deposit | DepositInclusionClaimRaw | Source-chain deposit inclusion proof, deposit record, and recipient’s private claim material |

### Recover a private transfer from the inbox

The sender generates the note inclusion proof. The recipient needs both that proof and the encrypted note-opening material to claim. In the Nostr delivery flow, the sender publishes two events with the same `backup_id` (the note commitment). Services verifies and indexes the proof event tagged `psy_private_transfer_proof`. The event tagged `psy_private_transfer_secrets` carries the encrypted secrets for the recipient.

Query the Services endpoint with the recipient's identifiers and the token contracts your wallet supports:

```js
import { PsyJSON } from "@psy-protocol/psy-sdk";

export async function listPrivateClaims(servicesUrl, npub, shieldAddress, tokenIds) {
  const url = new URL("/api/v1/wallet/private-claimable", servicesUrl);
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: PsyJSON.stringify({
      nostr_pubkeys: [npub],
      shield_addresses: [shieldAddress],
      token_contract_ids: tokenIds.map(id => BigInt(id)),
    }),
  });
  if (!response.ok) throw new Error(`Private inbox request failed: HTTP ${response.status}`);
  return PsyJSON.parse(await response.text());
}
```

Treat an inbox entry as a candidate. Match the proof and secret event by commitment, decrypt the secret material in the recipient wallet, and check that the token identity and shield address agree with the verified note. Keep a partially delivered pair pending until both parts are available. The recipient needs sufficient PSY for the claim fee. After submitting, associate the claim transaction with the note's nullifier so refreshing the inbox can recover its state. See the [private transfer protocol and delivery format](https://github.com/PsyProtocol/psy-node/blob/b560dd071bc289bba2031e3a6066a04bcd9d6103/docs/src/dev/private-transfer.md).

## Cross-chain bridge

A bridge operation spans L1 transactions, indexing, Psy transactions, and proof generation. Record the source chain, destination chain, asset, and transaction identifier for each stage. `PoseidonBridgeClient` queries proofs and requests Groth16 proofs. The application handles L1 wallet authorization, contract transaction broadcasts, and receipt tracking.

**Deposit (L1 → Psy).** Once the L1 deposit is confirmed, obtain the global deposit index, source chain index, and proven snapshot’s leaf count for that chain from the indexer. Query the Services endpoint:

```ts
import { PoseidonBridgeClient, type DepositClaimProofQuery } from "@psy-protocol/psy-sdk";
export async function lookupDeposit(servicesUrl: string, query: DepositClaimProofQuery) {
  const bridge = new PoseidonBridgeClient();
  const result = await bridge.getDepositClaimProof(servicesUrl, query);
  if (!result.found) return null;
  return result;
}
```

Pass `depositIndex`, `sourceChainIndex`, and `snapshotDepositCount`. The response’s `deposit_index` identifies the deposit globally. Use `chain_local_deposit_index` for its position in the source chain’s tree when constructing the claim path. After obtaining the siblings and deposit_root, build the corresponding deposit inclusion claim and submit it as described above. Use `proveDepositBatchAppend(proveProxyUrl, witnessInput)` to prove a batch append to the deposit tree.

**Withdraw (Psy → L1).** Submit withdraw using the token’s ABI. PsyTokenContract takes destination_chain_index, token_address, amount, recipient, and nonce. Each of the last four arguments occupies eight words. Once the withdrawal is indexed, call `getWithdrawalClaimProof(servicesUrl, query)` with recipient, tokenAddress, amount, nonce, destinationChainIndex, senderUserId, and tokenContractId. Use decimal strings for amount and nonce. Take senderUserId from the original transaction and tokenContractId from the contract that emitted the event.

The client recomputes the nullifier from the complete withdrawal leaf and checks the service’s echoed nullifier and optional leaf_hash. A response missing the echoed nullifier can throw an exception, so handle query errors as well. Once you have the path and witness, call `proveWithdrawalClaim(proveProxyUrl, witnessInput)`. Pass the proof to the destination L1 bridge contract’s claim flow. Confirm completion using the L1 receipt and on-chain claim state. See the [bridge types](psy-ts-sdk/packages/psy-sdk/src/bridge/types.ts) and [bridge implementation](psy-ts-sdk/packages/psy-sdk/src/bridge/client.ts).

### Track the bridge operation through settlement

| Operation | What the application can observe | Next action |
| --- | --- | --- |
| L1 deposit recorded | Successful deposit receipt, source chain and deposit record | Preserve the claim material, including the private opening data, and watch the relayer. |
| Deposit ready for a Psy claim | The proved source-chain snapshot covers the chain-local leaf and Services returns its path | Build the deposit inclusion claim and submit it from the receiving Psy account. |
| Deposit claimed | The L2 claim is included and the indexed deposit becomes claimed | Refresh the receiving token balance at the confirmed checkpoint. |
| L2 withdrawal included | The withdrawal event identifies the token contract, sender, recipient, amount and nonce | Keep the event while the relayer appends, finalizes and registers the withdrawal on L1. |
| Withdrawal registered on L1 | The bridge has consumed the L1 withdrawal key; the batch receipt can also create a pending payout | Inspect the per-item event and pending entry to determine whether settlement is still due. |
| Withdrawal settled | The settlement event and recipient balance reflect the payout, and the pending amount has cleared | Record the settlement transaction and the amount actually received after applicable fees. |

Small withdrawals can settle during registration. A failed direct payout can leave a pending entry. Delayed payouts expose a claimable time, and governed withdrawals follow the deployment's approval flow. The Services Poseidon leaf hash and the L1 bridge mapping key have different encodings. Use the key defined by the deployed bridge when querying its pending or claimed mappings. See the [bridge operations guide and observable-state matrix](https://github.com/PsyProtocol/psy-node/blob/b560dd071bc289bba2031e3a6066a04bcd9d6103/docs/src/dev/bridge-common-operations.md#12-observable-state-matrix).

## Worker reward claims

Use the worker's preserved job selection (`realmJobs` and `coordinatorJobs`), its registered Psy signing identity, the L1 reward-token contract, and a recipient L1 address. Use a proof proxy that serves **user** requests. Preparation reads L1 state, proves the selected work, and can return an unsigned transaction for an external Ethereum wallet.

```js
// provider and pkHash come from loadLocalAccount. jobs comes from the worker backup.
const prepared = await provider.signerProvider.prepareRewardClaim(pkHash, {
  rewardToken, userId, recipient, jobs, l1RpcUrl, proveProxyUrl,
});
```

| prepared.status | How to handle the result |
| --- | --- |
| `nothing_to_claim` | Inspect `alreadyClaimedCheckpointIds`. No L1 transaction is available. |
| `proof_only` | Save `remainingJobs`, `aggregateCaches`, and `deferredCheckpoints`. Use the remaining selection and cached aggregates when resuming preparation. |
| `ready` | Review `claim.chainId`, `recipient`, `checkpointIds`, and `totalAmount`. Preserve the prepared claim, remaining jobs, and caches before requesting L1 authorization. |

For a ready claim, the external signer sends the prepared `to`, `data`, and `value` on the specified chain. Keep the returned L1 transaction hash and confirm it against the **same prepared claim**:

```js
const confirmation = await provider.signerProvider.confirmRewardClaim(
  l1RpcUrl, prepared.claim, l1TxHash,
);
if (confirmation.status === "confirmed") {
  console.log("Reward confirmed", confirmation.checkpointIds, confirmation.totalAmount);
}
```

A pending result can be checked again with the original hash. If you configure `proveProxyToken`, pass it only to the proving request. Persist large numeric job and cache fields with `PsyJSON` to preserve their precision. See the [reward claim workflow](https://github.com/PsyProtocol/psy-node/blob/b560dd071bc289bba2031e3a6066a04bcd9d6103/docs/src/dev/reward-claim-operations.md) and [SDK request and result definitions](psy-ts-sdk/packages/psy-sdk/src/local-prover-rpc/types.ts).

## Source builds and Rust

When consuming built npm packages, import them by package name. To modify the prover, compiler, or generated code, initialize the repository’s submodule and install pnpm, Rust, and wasm-pack. Place the psy-compiler checkout alongside psy-sdk. See the [Rust toolchain](rust-toolchain.toml) and [Cargo dependencies](Cargo.toml).

```sh
git submodule update --init --recursive
make build PSY_NETWORK=testnet
cd psy-ts-sdk
pnpm --filter @psy-protocol/utils run build
pnpm --filter @psy-protocol/contract-sdk run build
pnpm --filter @psy-protocol/evm-wallet run build
```

The root Makefile builds prover WASM from psy-rust-sdk and compiler WASM from the sibling psy-compiler checkout, then builds the main TypeScript package. Select the build stage for the target network and produce separate artifacts for mainnet. Local dependency paths in downstream projects should point to the package directory containing package.json and dist. Rebuild downstream applications and Workers after updating the SDK. See the [Makefile](Makefile) and [local dependency and WASM guide](psy-ts-sdk/LOCAL_DEVELOPMENT.md).

Native Rust applications can use a path dependency. For an application checked out alongside psy-sdk, add the following entry to the dependencies section of Cargo.toml:

```toml
psy_rust_sdk = { path = "../psy-sdk/psy-rust-sdk" }
```

Native targets can access the re-exported modules through `psy_rust_sdk::{provider, request, session, wallet, lps}`. Common types, cryptographic primitives, and network constants are available through `psy_common`, `psy_crypto`, and `network_constants`, respectively. On wasm32 the wasm module exports browser bindings. Native modules such as provider, session, and wallet are conditionally compiled by target. See the [Rust entry point](psy-rust-sdk/src/lib.rs) and [WASM bindings](psy-rust-sdk/src/wasm/mod.rs).

### Query a Realm from native Rust

The native RPC client loads the selected network from a Psy configuration file. Set its user ID before requesting Realm state so the provider routes to the intended Realm. The following helper fits inside an async application that uses `anyhow` for errors:

```rust
use psy_rust_sdk::provider::RpcProvider;

async fn read_realm_checkpoint(config_path: &str, user_id: u64) -> anyhow::Result<()> {
    let mut rpc = RpcProvider::new_with_config_path(config_path)?;
    rpc.set_user_id(user_id);
    let state = rpc.get_realm_latest_block_state().await?;
    println!("Realm checkpoint: {}", state.checkpoint_id);
    Ok(())
}
```

If the application already has a `psy_config::NetworkConfigGoldilocks`, pass a reference to `RpcProvider::new_with_config`. For proof-proxy operations, `ProveProxyRpcProvider::new_with_config` takes the proxy URL as a `String`; its synchronous or asynchronous form depends on the selected build features. Applications importing checkpoint, user, or contract structs through `psy_data::qdata` need a direct dependency on the package `psy_client_data`, aliased as `psy_data` and aligned with the revision in this workspace. See the [workspace dependency definitions](Cargo.toml) and [native SDK guide](https://github.com/PsyProtocol/psy-node/blob/b560dd071bc289bba2031e3a6066a04bcd9d6103/docs/src/sdk/rust.md).

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The first read fails to connect | Check the network’s Coordinator JSON-RPC URL and whether the node is running. In a browser, also check CORS and mixed-content blocking on HTTPS pages accessing HTTP endpoints. |
| A newly registered user ID is missing | Query the same Coordinator with the original pkHash and check whether checkpoints are advancing. Distinguish registration still in progress, an RPC error, and a rejected signature. |
| The balance is zero or the nonce appears to move backward | Check wallet.status, the read height, and Realm routing. Compare the result with the user leaf or token slot at that height. |
| Signer not found | Import the corresponding key into the current provider instance. View calls also require a valid wallet identity. |
| Unknown contract method during compilation or deployment | Check the deployed ABI, contract ID, and case-sensitive name. Verify whether the interface takes structured ABI arguments or a flat Felt array. |
| The first proof stalls or the page freezes | Check that the Worker script loads as a module, the WASM build matches the network, and the browser’s Worker console is free of errors. |
| JSON serialization fails on bigint or changes the last digits | Use PsyJSON for SDK JSON data. Check which fields require decimal strings, word arrays, or raw bytes. |
| A deposit proof cannot be found | Check the source chain, global deposit index, snapshot count, and indexing and proving progress. Verify the chain-local position when building the claim. |
| The echoed withdrawal hash differs | Compare the sender, token contract, destination chain, recipient, amount, and nonce with the original withdrawal event. Check that all values refer to the same network and event. |
| Missing wasm-binary, dist, or generated declarations | Build the WASM and TypeScript artifacts for the target stage from the repository root. Check which package directory the consuming application resolves. |
