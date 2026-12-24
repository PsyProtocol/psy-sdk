# Psy SDK User Guide

Start with [your first read](#your-first-read). All you need is the Coordinator RPC URL for your network. Once you can read a checkpoint, choose the Realm, contract, or wallet APIs your application needs. Installation examples use version 2.1.0. The signer and contract method examples marked as workspace APIs use the current source tree. Source build instructions and Rust entry points are at the end.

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

## Choose a package entry point (workspace APIs)

Use the [source build instructions](#source-builds-and-rust) for these subpaths. Build both SDK packages from the same checkout.

| Import | Use it for |
| --- | --- |
| `@psy-protocol/psy-sdk/rpc` | Read chain state with `JsonRpcProvider`, select a Realm, or implement a contract runner without loading prover or compiler binaries |
| `@psy-protocol/psy-sdk/wallet` | Create a public-key wallet or import a signing key |
| `@psy-protocol/psy-sdk/prover` | Use `PsyWasmWebProverProvider` directly |
| `@psy-protocol/psy-sdk/compiler` | Compile or interpret Psy source |
| `@psy-protocol/psy-sdk` | Use the general SDK plus asynchronous `loadProver()` and `loadCompiler()` |

### Breaking changes in the workspace version

The root entry no longer re-exports synchronous WASM functions and classes. Migrate root imports of `compileSource`, `PsyWasmWebProverProvider` and raw wasm-bindgen exports to the loaders below. Each initializes only its own module. Calls share an in-flight initialization and can retry after failure.

```js
import { loadCompiler, loadProver } from "@psy-protocol/psy-sdk";

export async function compile(source) {
  const { compileSource } = await loadCompiler();
  return compileSource(source);
}

export async function openLocalProver(network) {
  const { PsyWasmWebProverProvider } = await loadProver();
  const prover = new PsyWasmWebProverProvider(network);
  await prover.ready();
  return prover;
}
```

Direct imports from `/compiler` and `/prover` still work. In browsers await `preloadCompiler()` or `preloadProver()` before using synchronous exports. Run long proving jobs in a Worker. Each local prover owns its server and queue. Multiple instances share the loaded WASM module. Use a build whose circuit constants match the network. Replace static `ensureWasmServer` and `runWasmServerCall` calls with `await prover.ready()` and `prover.runWasmServerCall(callback)` on the same instance. `await prover.destroy()` drains queued calls and frees its server. When using `PsyProvider`, await `provider.destroy()` to release the local prover it created. Callers retain ownership of injected provers.

If you need the raw bytes, request them explicitly. Importing either binary entry in a browser leaves `wasmBinary` undefined in the default build. `loadWasmBinary()` reads the file separately and can use the HTTP cache. The streaming path keeps no extra copy. The synchronous `wasmBinary` value remains available for embedded builds and local files in Node versions with `process.getBuiltinModule`.

```js
const { loadWasmBinary } = await import("@psy-protocol/psy-sdk/local-web-prover/wasm-binary");
const bytes = await loadWasmBinary();
```

Use `@psy-protocol/psy-sdk/local-web-compiler/wasm-binary` for compiler bytes. The loaders and `loadWasmBinary` accept a URL if assets are hosted separately. Pass the same URL to both when using a custom host.

The lightweight `/rpc` entry exports `JsonRpcProvider` for reads, events and receipt tracking. Migrate imports of `PsyProvider` from `/rpc` to `JsonRpcProvider`. For account management, proving or submission, import `PsyProvider` from the package root or `/wallet`. It extends `JsonRpcProvider` and has its own wallet session. Await `provider.destroy()` to release local resources. A caller supplying a prover retains ownership of it.

`setUserId()` was removed. Select the Realm explicitly with `getRealmForUser(userId)` before querying that Realm, including tree proofs. The selected client determines which Realm receives the request. Missing Realms throw.

```js
import { JsonRpcProvider } from "@psy-protocol/psy-sdk/rpc";

export async function readUser(network, userId) {
  const provider = new JsonRpcProvider(network, {
    multiProvider: { strategy: "failover" },
    retry: { maxAttempts: 3 },
  });
  try {
    const checkpointId = await provider.getLatestCheckpointId();
    return await provider.getRealmForUser(userId).getUserLeafData(checkpointId, userId);
  } finally {
    provider.destroy();
  }
}
```

The selector throws if the Realm is missing. Pass large IDs as bigint.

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

### Multiple RPC endpoints

For several URLs serving the same Coordinator or Realm, pass both the URL array and `multiProvider` to `CoordinatorEdgeRpcProvider` or `RealmEdgeRpcProvider`. A URL array alone uses its first entry. For example, with the Coordinator import above:

```js
const rpc = new CoordinatorEdgeRpcProvider([primaryUrl, backupUrl], {
  multiProvider: { strategy: "failover", maxConsecutiveFailures: 2 },
});
try {
  console.log(await rpc.getLatestCheckpointId());
  console.log(rpc.getProviderHealth());
} finally {
  rpc.destroy();
}
```

`failover` selects the first healthy URL for each new request. Read retries rotate across available URLs. Writes use a single endpoint and are never retried automatically. `round-robin` rotates healthy URLs and `fastest` uses probe latency. Reserve `parallel-first` for reads because it sends the request to multiple endpoints. Call `destroy()` when finished to stop health checks.

`MultiCoordinatorRpcProvider` and `RealmRouter` route by configured ID. They do not automatically enable balancing across the URLs within each ID.

### Checkpoints, contract events and errors

`PsyProvider` shares one checkpoint poll across listeners. It emits the first tip and each observed change as a bigint. Use `once` for one observation. Removing the last checkpoint listener stops the poll. Set `pollingInterval` in the provider options to change the 1000 ms default.

```ts
const log = (tip: bigint) => console.log(tip);
provider.on("error", console.error).on("checkpoint", log);
// Later, when the view closes
provider.off("checkpoint", log);
```

Psy Services supplies contract events and transaction records through the network's first `api_services_url`. The indexer may trail the Coordinator. Ranges include both endpoints. Each poll checks new checkpoints first and revisits one historical range of up to 1,000 checkpoints. Events may arrive out of checkpoint order. The stream retains delivered IDs until it closes, and yields each ID once. Use an AbortSignal to stop a pending read. A failed stream throws to the consumer. To recover late arrivals after restarting, resume from the original starting checkpoint and deduplicate using persisted event IDs.

```ts
const history = await token.queryFilter({ userId }, firstCheckpoint, lastCheckpoint);
for await (const event of token.watchEvents({ userId }, BigInt(startCheckpoint), signal)) {
  console.log(event.id, event.method_id, event.data);
}
```

Both dynamic and generated contracts pin the contract ID. At provider level, include `contractId` in the filter. Optional fields are `methodId`, `realmId`, `userId`, `topic1`, `topic2` and `topic3`. Call `await provider.destroy()` to close subscriptions and release resources.

Use `isError(error, "TIMEOUT")` from `@psy-protocol/psy-sdk/rpc` to check a `PsyError` across ESM and CommonJS. Transport failures use `NETWORK_ERROR`, server-reported RPC errors use `RPC_ERROR`, malformed responses and mismatched response IDs use `BAD_DATA`, and proving failures use `PROVER_ERROR`. Check inclusion before resubmitting after an ambiguous write. `getTransaction(contentHash)` reads the indexed transaction record. `waitForTransaction(userId, endUserLeafHash, fromCheckpoint)` checks the Realm leaf. These hashes have different meanings.

With `api_services_url` configured, `tx.wait()` polls the Realm and Psy Services concurrently. Either the Realm leaf match or an included `UserEndcap` for the transaction hash, owner and checkpoint range confirms the transaction. The SDK converts the trace hash to the indexer's byte order. With an explorer content hash, use `await provider.indexerProvider?.getTransaction(contentHash)` to read the indexed record directly. The optional `indexerProvider` is available on both `JsonRpcProvider` and `PsyProvider`.

A same-checkpoint validator fee credit can change the final Realm leaf. If the transaction itself left the balance unchanged, `tx.wait()` can verify the submitted hash using the preceding checkpoint balance. The receipt then includes the final Realm leaf as `observedLeafHash`. Use `tx.wait({ allowBalanceCredit: false })` to require an exact leaf match.

### Migration to the unified provider

| Removed TypeScript API | Replacement |
| --- | --- |
| `RpcProvider`, `BaseProvider` | `new JsonRpcProvider(network)` from `/rpc` or a specific RPC client |
| `MultiRealmRpcProvider`, flat Realm calls | `new RealmRouter(configs, usersPerRealm).getRealmForUser(userId)` |
| `PsyUserWalletProvider`, `createMemoryWalletProvider`, `getWalletProvider()` | `PsyProvider`, `Wallet.fromPrivateKey` and `provider.listAccounts()` |
| `PsyMemoryTransactionSignerProvider`, `signerProvider` | `MemoryAccountStore` and `(await provider.getWalletServices()).accounts` |
| `Signer` from contract-sdk, `attach(signer)` | Import `Signer` from psy-sdk and use `connect(signer)` |
| Four-argument generated constructor | Regenerate and use `new PsyTokenContract(target, runner, { checkpointId, userId })` |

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

### Assets and contract IDs

Do not hard-code asset IDs. The chain keeps the list of assets, and it can differ by network and by checkpoint. On testnet contract 6 is an ordinary user contract, not ETH.

```js
import { readAsset } from "@psy-protocol/psy-sdk/prover";
const asset = await readAsset(config, { checkpointId, checkpointTreeRoot, assetId: 4, chainIndexes: [0] });
console.log(asset.registry, asset.policy.is_paused, asset.routes);
```

The proof is checked against `checkpointTreeRoot`, so take that root from a source you trust and not from the RPC in `config`. The call fails for contracts that are not registered assets, and at checkpoints before the network had a registry. Contract IDs are below 2^24. The prover refuses larger ones instead of truncating them.

## Read account and contract state

The Coordinator provides the global checkpoint height and account index. A Realm serves user leaves, contract storage slots, and their Merkle proofs. Take `coordinator_configs`, `realm_configs`, and `users_per_realm` from the same deployment. See the [example configuration](psy-genesis/config.json) and [configuration types](psy-ts-sdk/packages/psy-sdk/src/config/index.ts).

Save the example as `token.mjs` and copy `psy-genesis/config.json` next to it. The CLI uses `import.meta.main` on Node.js 24.10. Importing the module exposes the query function. The configuration path is relative to the script, so adjust `configUrl` if you keep the file elsewhere.

```js
import { readFile } from "node:fs/promises";
import { MultiCoordinatorRpcProvider, RealmRouter, PsyJSON } from "@psy-protocol/psy-sdk";

export async function readAccount(network, pkHash, contractId, slots) {
  const coord = new MultiCoordinatorRpcProvider(network.coordinator_configs);
  const realms = new RealmRouter(network.realm_configs, network.users_per_realm);
  const userId = await coord.getUserId(pkHash);
  const realmId = realms.getRealmId(userId);
  if (!network.realm_configs.some(r => r.id === realmId)) {
    throw new Error(`Network configuration is missing realm ${realmId}`);
  }
  const realm = realms.getRealmForUser(userId);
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

- The Realm ID is `Math.floor(userId / users_per_realm)`. The workspace router rejects missing Realm IDs. The explicit check also protects callers on older releases.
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

RPC queries, `Wallet.fromPublicKey(pkHash, provider)` and `provider.getSigner(pkHash)` need no WASM. A public key alone cannot authorize a transaction. Built-in key import derives the identity locally. The first operation that needs an active signing session checks the account with the Coordinator. `PsyProvider` shares RPC clients and initializes account services on first use. The default network ID follows the configured magic. You can also specify `networkId` and inject an `IPsyUserProverProvider` with the provider options.

Multi-provider strategies include `failover`, `round-robin`, `fastest`, `parallel-first` and `quorum`. Read retries rotate endpoints. Parallel-first reads accept the first success. Quorum reads require matching results from a majority of the configured weight by default. Set `multiProvider.weights` by URL and `multiProvider.quorum` for a fixed threshold. The threshold applies to each endpoint pool independently, including each Realm. For agreement on chain state, query a fixed checkpoint since nodes can disagree on the latest height.

Parallel strategies cancel outstanding requests once a result is accepted. Set `stallTimeout` in milliseconds to stagger starts in URL order. Writes use one endpoint and one attempt. Check transaction status before manually retrying. Call `provider.destroy()` to release health checks.

For application error handling, import `isError` from `@psy-protocol/psy-sdk/rpc`. For example, `isError(error, "USER_NOT_REGISTERED")` checks an empty Coordinator lookup. `SIGNER_NOT_FOUND` means the key is missing locally. `REALM_NOT_FOUND` means the configured routes do not cover that user. A timeout or an unknown submission result requires checking account state before another submission.

### Use a single account (workspace APIs)

```js
import { PsyProvider, SignType, Wallet } from "@psy-protocol/psy-sdk";

export async function loadWallet(network, privateKeyHex, version) {
  const provider = new PsyProvider(network);
  const wallet = await Wallet.fromPrivateKey(privateKeyHex, provider, SignType.ZKSign, version);
  const userId = await wallet.getUserId();
  const balance = await wallet.getBalance();
  return { wallet, userId, balance };
}
```

To defer import, use `const detached = await Wallet.fromPrivateKey(privateKeyHex)`, then `const wallet = await detached.connect(provider)`. The detached object holds the key in memory. Use `await detached.getPublicKey()` for offline derivation with a built-in signature circuit. This loads the prover WASM module without opening an RPC session or building proving circuits. Connecting to the default local provider also defers session setup until an operation needs the account. A successful import does not confirm on-chain registration. Only connect it to a trusted provider.

Key import is asynchronous and does not register an account on-chain. Use the original signing type and version. `Wallet.getBalance(checkpointId?)` reads token 0 at the requested checkpoint and propagates RPC errors. Pass the wallet to `contract.connect(wallet)` to bind calls to this account. For an existing external wallet, implement `IContractRunner` with a storage `provider` and the supported `call` or `sendTransaction` methods. The runner supplies the wallet identity. A view-only runner cannot send transactions through the contract.

`provider.getSigner(pkHash)` returns a `Wallet` bound to that public key. `wallet.connect(nextProvider)` returns a new wallet. For a different provider, register or import the key with that provider first. Reconnecting never copies private keys or reuses the old submission transport.

Use `wallet.sendTransaction(callOrCalls)`, `execContractCallWithTrace`, `generateTxTrace`, `generateBatchClaimTxTrace`, `proveTxTraceStep`, and `proveTxTraceConcurrent` without repeating the public key. The concurrent flow includes submission. `Wallet.fromSigner(account, provider)` binds the identity of an account already imported in that provider. Stored accounts expose credentials and metadata. Move execution and proof calls from `IPsyTransactionSigner` to the connected `Wallet` and omit the repeated public key.

For an injected wallet, construct `new ExternalSigner(pkHash, provider, { call, sendTransaction })`. Handlers receive the call and public key. Supply `simulateTransaction` for simulation. A submission handler must return a `TransactionResponse` including its own `wait` implementation. Missing handlers reject without submitting a transaction. Signing stays with the external wallet.

`new RemoteProver(url)` delegates CFC and external proof jobs. To delegate more stages to a trusted JSON-RPC job service, enable each supported method explicitly.

```js
import { PsyProvider, RemoteProver } from "@psy-protocol/psy-sdk";

export function withRemoteJobs(network, url) {
  const remoteProver = new RemoteProver(url, undefined, { schedule: true, upsStart: true });
  return new PsyProvider(network, { remoteProver });
}
```

| Job | Required service method |
|---|---|
| CFC | `prove_cfc_job_with_schedule_step_json(publicKey, traceJson, scheduleJson, stepIndex)` |
| External proof | `prove_external_proof_job_json(traceJson, stepIndex)` |
| Optional schedule | `prepare_trace_proof_schedule_json(traceJson)` |
| Optional UPS start | `prove_ups_start_job_json(publicKey, traceJson)` |

The service returns JSON strings matching the Rust schedule or tagged `TraceProofJobOutput`. The client validates the result structure and preserves the original string for aggregation. Traces may contain private inputs. Account signing, aggregation and submission remain local. Keep the network’s native `prove_proxy_url` configured separately. An unreachable native proxy causes session initialization to fail.

### Load an existing account

Save this helper as `account.mjs`. Import the key with its original signing type and circuit version or fingerprint. This example uses the default ZKSign circuit.

```js
import { PsyProvider, Wallet } from "@psy-protocol/psy-sdk";

export async function loadLocalAccount(network, privateKeyHex) {
  const provider = new PsyProvider(network);
  try {
    const wallet = await Wallet.fromPrivateKey(privateKeyHex, provider);
    return { provider, wallet, pkHash: wallet.publicKey };
  } catch (error) {
    provider.destroy();
    throw error;
  }
}
```

Use `await provider.listAccounts()` to list locally imported wallets. It returns an empty array before import and skips registration checks. Use `await wallet.getUserId()` to check registration, `wallet.getUserInfo(checkpointId)` for the account snapshot, or `wallet.getBalance(checkpointId)` for the balance. Omit the checkpoint to query the latest state. Restore keys through your application's key management flow after a reload. Call `provider.destroy()` when finished.

### Register a new account and wait for its ID

Registration submits a request to the Coordinator. The returned public key hash lets you track it across page reloads. Keep it with the network identifier as soon as the call returns. Once `getUserId` succeeds, use that user ID to route to the Realm. Zero is a valid ID.

```js
import { SignType } from "@psy-protocol/psy-sdk";

// Call once, after the owner approves registration.
export async function register(provider, privateKeyHex) {
  const { prover } = await provider.getWalletServices();
  return prover.registerUser(privateKeyHex, SignType.ZKSign);
}

// This helper only reads state. It can also resume a previous registration.
export async function waitForUserId(provider, pkHash, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  do {
    try {
      return await provider.getUserId(pkHash);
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
  return senderWallet.sendTransaction({
    contract_id: BigInt(tokenId),
    method_name: "transfer",
    inputs: [BigInt(recipientUserId), units],
  });
}

export async function claim(recipientWallet, tokenId, senderUserId) {
  return recipientWallet.sendTransaction({
    contract_id: BigInt(tokenId),
    method_name: "claim",
    inputs: [BigInt(senderUserId)],
  });
}
```

The sender checks the token contract ID, recipient’s Psy user ID, and amount in the token’s smallest unit, then calls `transfer`. After inclusion, the recipient calls `claim` on the same token contract with the original sender’s Psy user ID. Each function returns a transaction response. Read the submission hash from `tx.hash`. If submission times out, check the original transaction and account state before retrying. See the [token ABI](psy-genesis/abi/PsyTokenContract.json).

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
await wallet.getUserId();

const tokenId = 0n; // PsyTokenContract in the repository genesis
const tx = action === "transfer"
  ? await transfer(wallet, tokenId, otherUserId, amount)
  : await claim(wallet, tokenId, otherUserId);
console.log(action, "submitted", tx.hash, tx.userId, tx.fromCheckpoint);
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

The [contract demos](psy-ts-sdk/packages/contract-sdk/demo) use the default network in `psy-genesis/config.json`. Build psy-sdk, run `pnpm generate` in contract-sdk, then run `pnpm example:basic` or `pnpm example:dynamic` in its demo directory. Both read the balance of `PSY_USER_ID` (default 0) when `PSY_MINT_AMOUNT` is unset. Setting a positive `PSY_MINT_AMOUNT` and `PSY_PRIVATE_KEY` submits one mint from an existing ZKSign account on that network. Check the network and amount before running either command.

### Read user 0’s token balance without a signing key

This example works with public RPC endpoints. Copy the [token ABI](psy-genesis/abi/PsyTokenContract.json) alongside the network configuration and save the code as `balance.mjs` in the same directory. Run `node balance.mjs` using Node.js 24.10. To inspect another account, change `userId`. For another token, use its deployed contract ID and matching ABI.

```js
import { Contract } from "@psy-protocol/contract-sdk";
import { MultiCoordinatorRpcProvider, RealmRouter } from "@psy-protocol/psy-sdk";
import config from "./config.json" with { type: "json" };
import abi from "./PsyTokenContract.json" with { type: "json" };

const network = config.networks.localhost;
const userId = 0n;
const tokenId = 0n;
const coordinator = new MultiCoordinatorRpcProvider(network.coordinator_configs);
const realms = new RealmRouter(network.realm_configs, network.users_per_realm);
const realm = realms.getRealmForUser(userId);
const checkpointId = await coordinator.getLatestCheckpointId();
const reader = {
  getContractState: (cp, contract, user, slots) => realm.getSlotValues(cp, user, contract, slots),
};
const token = new Contract(tokenId, abi, reader, { userId, checkpointId });
console.log("checkpoint =", checkpointId, "balance (base units) =", String(await token.balance));
```

Here the two zeroes select different things: `userId` selects whose storage to read, and `tokenId` selects PsyTokenContract. The runtime uses the ABI to resolve `balance` to slot 0. A value of zero is a valid balance. If the RPC call fails, propagate the error so the UI can distinguish a failed read from an empty balance. To repeat the read at a historical checkpoint, supply that checkpoint explicitly when constructing the contract.

### Connect a signer and prepare a transfer (workspace APIs)

Build `psy-sdk` first, then `contract-sdk`, from the same checkout using the [source build instructions](#source-builds-and-rust). Regenerate existing bindings to use the new method helpers. The version number alone does not establish whether an installed package includes these changes.

For storage alone, import `ContractStateProvider` from `@psy-protocol/psy-sdk` and replace the custom reader above with `new ContractStateProvider(coordinator, realms)`. It resolves the Realm for each user and needs no wallet or prover.

With a connected wallet, use `new Contract(tokenId, abi, wallet)` or a generated `new PsyTokenContract(tokenId, wallet)`. The first storage read resolves the user and latest checkpoint once for the snapshot. No lookup is needed to populate a transaction. Explicit `{ userId, checkpointId }` options pin a storage owner and height. A reader without a signer needs an explicit user ID.

Use the provider and public key hash from the [in-memory wallet](#in-memory-wallet). The provider must already know the signing key. `userId` selects whose storage to read. `pkHash` selects the wallet identity for method calls.

```ts
import type { PsyProvider } from "@psy-protocol/psy-sdk";
import { Contract, type AbiInput } from "@psy-protocol/contract-sdk";

export async function previewTransfer(
  provider: PsyProvider, pkHash: string, abi: AbiInput,
  tokenId: bigint, userId: bigint, checkpointId: bigint,
  recipientId: bigint, amount: bigint,
) {
  const token = new Contract(tokenId, abi, provider, { userId, checkpointId });
  const signer = provider.getSigner(pkHash);
  const connected = token.connect(signer);
  const transfer = connected.getFunction("transfer");
  const call = await transfer.populateTransaction(recipientId, amount);
  return { call, submit: () => signer.sendTransaction(call) };
}
```

Inspect `call.contract_id`, `call.method_name` and `call.inputs` before calling `submit()` once. Previewing the call requires no signature or RPC request. The returned `submit` function submits the encoded call and returns a transaction response. Keep the call unchanged after review. For a view, `signer.call(call)` returns raw output felts. Use the contract method’s `.staticCall()` for ABI decoding.

| Task | API | Behavior |
| --- | --- | --- |
| Read storage | `await token.balance` | Reads the field on first access. Use `withCheckpoint(cp)` for a new snapshot or `updateCheckpoint(cp)` to refresh the current instance. |
| Encode a generated method | `await token.transfer.populateTransaction(recipientId, amount)` | Generated bindings expose typed methods directly. Dynamic TypeScript callers can use `getFunction("transfer")`. |
| Execute a view | `await connected.getFunction(name).staticCall(...args)` | Requires a wallet identity and an ABI view method. The storage checkpoint does not pin view execution. |
| Switch deployments | `token.attach(otherTokenId)` | Returns a new instance with the same ABI, runner and explicit storage options. |
| Switch identities | `token.connect(provider.getSigner(otherPkHash))` | Returns a new instance. Explicit user IDs stay pinned. Otherwise the new signer supplies the storage identity. |

For a custom `IContractProvider`, import `Signer` from `@psy-protocol/psy-sdk` and use `Signer.fromPublicKey(pkHash, provider)`. Use `contract.connect(signer)` to switch identities. Views return decoded ABI outputs. **Breaking change.** Direct writes, `callMethod` on writes, `.send()` and `wallet.sendTransaction()` now return a `TransactionResponse`. Replace `.sendTracked()` with `.send()`, and `wallet.sendTrackedTransaction()` with `wallet.sendTransaction()`. Code that used the returned string must now read `tx.hash`. Pick one submission path to avoid sending twice.

### Encode and decode without a network

```ts
import { Interface } from "@psy-protocol/contract-sdk";

const iface = new Interface(abi);
const inputs = iface.encodeFunctionData("transfer", [recipientId, amount]);
const call = { contract_id: tokenId, method_name: "transfer", inputs };
```

Pass the interface directly to `new Contract(tokenId, iface, runner)` to reuse it. Use `iface.decodeFunctionResult(methodName, outputs)` to decode raw result words. Regenerate existing bindings to pick up the shared decoder. Generated single-number views now return a scalar like dynamic contracts. Plain arrays no longer receive a global `toFelts()` method. Import generated bindings from their output directory.

### Simulate and track a write

```ts
const transfer = connected.getFunction("transfer");
const preview = await transfer.simulate(recipientId, amount);
// Review preview.metadata before approving the submission.
const tx = await transfer.send(recipientId, amount);
const receipt = await tx.wait({ timeoutMs: 120_000, pollIntervalMs: 1_000 });
console.log(receipt.hash, receipt.userId, receipt.checkpointId);
```

Use `.staticCall(...args)` to decode outputs from a simulated write. Neither simulation path submits. The wallet resolves the user ID and records the Realm checkpoint before submitting. If either read fails, the wallet does not submit.

While the transaction response is in memory, use `tx.wait()`. After an ambiguous submission, use `error.recovery.wait()` on the same provider. Both waits stop when you cancel them or destroy the provider.

To resume after a restart, persist these fields **before** calling `wait()`. This browser example stores one pending transaction. Use the same record format for `error.recovery` if submission was interrupted. Restore the provider on the original network.

```ts
const saved = JSON.stringify({
  hash: tx.hash,
  traceHash: tx.traceHash,
  userId: tx.userId.toString(),
  fromCheckpoint: tx.fromCheckpoint.toString(),
});
localStorage.setItem("pending-psy-tx", saved);
```

For an indexed inclusion check after restart, use the saved trace hash in the indexer's byte order. This lookup can confirm inclusion even if a later update changed the final Realm leaf in the same checkpoint.

```ts
import { isError, reverseHexBytes } from "@psy-protocol/psy-sdk";

const saved = localStorage.getItem("pending-psy-tx");
if (!saved) throw new Error("No saved transaction");
const record = JSON.parse(saved);
if (record.traceHash && provider.indexerProvider) {
  const contentHash = reverseHexBytes(record.traceHash);
  try {
    const indexed = await provider.indexerProvider.getTransaction(contentHash);
    if (indexed.status === "included" && indexed.tx_type === "UserEndcap" &&
        indexed.owner_user_id != null && BigInt(indexed.owner_user_id) === BigInt(record.userId) &&
        indexed.included_checkpoint_id != null && BigInt(indexed.included_checkpoint_id) >= BigInt(record.fromCheckpoint)) {
      console.log("Included at checkpoint", indexed.included_checkpoint_id);
    }
  } catch (error) {
    if (!isError(error, "TRANSACTION_NOT_FOUND")) throw error;
  }
}
```

A pending or missing indexed record can be queried again later. To wait for the saved leaf through Realm, use `provider.waitForTransaction(BigInt(record.userId), record.hash, BigInt(record.fromCheckpoint), { allowBalanceCredit: true })`. This lookup can time out if the checkpoint's final leaf has changed. Timing out or cancelling a wait leaves submission status unresolved.

### Generate bindings from a deployment ABI

From the SDK repository root, this command reads the genesis token ABI and generates bindings in a separate output directory. Substitute the ABI produced for your deployment when working with a custom contract.

```sh
cd psy-ts-sdk/packages/contract-sdk
pnpm exec tsx src/cli.ts -i ../../../psy-genesis/abi/PsyTokenContract.json -o ./generated
```

The package’s `pnpm generate` shortcut instead reads `./abi/contract.abi.json`. Its basic demo imports the bindings from `generated` and reads a balance by default. Minting uses a previously registered account. See the [generator CLI](psy-ts-sdk/packages/contract-sdk/src/cli.ts) and [basic demo source](psy-ts-sdk/packages/contract-sdk/demo/src/examples/basic-usage.ts).

Load the compiler on demand. Keep the ABI together with the circuit definitions for layout-aware deployment. The local layout prover requires at least one storage field.

```ts
import { loadCompiler, type Wallet } from "@psy-protocol/psy-sdk";
import { ContractFactory } from "@psy-protocol/contract-sdk";

export async function compileForDeployment(source: string, wallet: Wallet) {
  const { compileSource } = await loadCompiler();
  return ContractFactory.fromCompileResult(compileSource(source), wallet);
}
```

Use `await factory.getDeployTransaction()` to build a command without submitting. After approval, call `const deployment = await factory.deploy()` once and save `deployment.contentHash`. The wallet resolves the deployer from its public key. `await deployment.waitForDeployment()` waits for the indexed deployment and returns a connected contract. Resume after a timeout with `factory.waitForDeployment(contentHash)`. If the network has no Psy Services endpoint, use `factory.attach(contractId)` with the assigned ID from the deployment record.

For multiple files, use `compileProject({ entry, files })`. The entry is an array of path components. Each item in files pairs a path-component array with the file contents. To debug execution, call `interpretSource(source, request)` or `interpretProject(project, request)` with `method_name`, `inputs`, `execution_context`, and `initial_state` as needed. Inspect `execution_result` on success. See the [compiler inputs and results](psy-ts-sdk/packages/psy-sdk/src/local-web-compiler/compiler.ts).

From the built psy-sdk package, run `PSY_LOCAL_READ_TEST=1 node --test scripts/localhost-lifecycle.test.mjs` to check each Realm against the Coordinator. Set `PSY_LOCAL_CONFIG` to a config file containing `networks.localhost` for forwarded loopback ports.

For an authorized write test, use two dedicated registered ZKSign accounts with no pending transfer between them. Supply `PSY_LOCAL_SENDER_ID`, `PSY_LOCAL_RECIPIENT_ID`, `PSY_LOCAL_SENDER_KEY` and `PSY_LOCAL_RECIPIENT_KEY` through a secure test environment. Running `PSY_LOCAL_TX_TEST=1 node --test scripts/localhost-lifecycle.test.mjs` submits a one-unit transfer on contract 0 and a claim, incurring local fees. It checks both receipts, nonces and pending amounts. If interrupted, check the recorded leaf hashes and pending amount before attempting another run.

For a read-only testnet check, run `node --test scripts/testnet-read.test.mjs` from the built psy-sdk package. This compares historical transaction records, RPC leaf values, proof roots and event streams. It requires the recorded testnet history and issues no writes.

## Step-by-step proving

`wallet.sendTransaction` prepares, signs, proves and broadcasts. To supply an external signature proof, call `wallet.attachSignature(prepared, zkSignOutputJson)` in place of `signTransaction`. Supply the ZkSign job output for the same trace. Endcap proving consumes this proof. For explicit control over a local ZK signature and proof, start with one or more contract calls. Use this flow instead of submitting the same call through `wallet.sendTransaction`.

```ts
const prepared = await wallet.prepareTransaction(calls);
const signed = await wallet.signTransaction(prepared);
const tx = await wallet.provider.broadcastTransaction(await wallet.proveTransaction(signed));
console.log(tx.hash, tx.traceHash, tx.userId, tx.fromCheckpoint);
const receipt = await tx.wait();
```

Only the final broadcast submits. The stages share one immutable JSON trace and are bound to the originating provider and signing identity. The SDK reuses the submission promise for that prepared transaction, including an ambiguous failure after dispatch. A new preparation starts a separate transaction. Keep trace data private. `tx.traceHash` identifies the trace and `tx.hash` tracks the end-user leaf. Use the lower-level trace APIs below to persist and resume work across processes.

If submission fails with `SUBMISSION_UNKNOWN`, the node may already have received the endcap. Call `await error.recovery.wait()` to check inclusion using the hashes from the original trace. This only queries inclusion and can be repeated. A wait timeout leaves inclusion unresolved. The original failure is available as `error.cause`.

To support progress reporting, interruption, or resumption, call `wallet.generateTxTrace(calls)` first. The returned trace envelope contains a `sig_hash` that can identify a local proving job. Proving and submission follow separately. For claims, use `generateBatchClaimTxTrace(claims)` to obtain the same kind of envelope.

```ts
import type { Wallet, GeneratedTxTraceJson, ProvingStateBlobJson,
  ProvingProofBlobJson } from "@psy-protocol/psy-sdk";

export async function advance(
  wallet: Wallet, envelope: GeneratedTxTraceJson,
  state?: ProvingStateBlobJson, proofs?: ProvingProofBlobJson[],
) {
  const step = await wallet.proveTxTraceStep(envelope, state, proofs);
  if (step.done) return { status: "submitted" as const, txHash: step.tx_hash };
  if ("error" in step) throw new Error(step.error);
  return { status: "pending" as const, state: step.state, proofs: step.proofs };
}
```

Omit state and proofs on the first call. After a pending step, save the envelope, returned state, and proofs. Resume with the proofs required by the same job, keeping earlier proofs available for later steps. Stop advancing when you receive a transaction hash. Key saved progress by network, account, and sig_hash. For parallel jobs, use `proveTxTraceConcurrent(envelope)`. See the [wallet interface](psy-ts-sdk/packages/psy-sdk/src/wallet/wallet.ts) and [proof data types](psy-ts-sdk/packages/psy-sdk/src/local-prover-rpc/types.ts).

## Private transfers and batch claims

1. Obtain the recipient’s shieldAddress and the token contract ID. Build `private_transfer(receiver, value, note_commitment)` according to the token ABI. The repository ABI expects four receiver limbs, one amount, and four commitment limbs in that order. Construct the note according to the protocol, deliver the claim material to the recipient, and save the transaction identifier.
2. Once the transfer is included in a checkpoint, the recipient obtains the note’s inclusion proof. Keep its checkpoint, user_tree_root, note_root_slot, and token_contract_id together. Use the snapshot associated with the proof and keep the claim pending until the proof becomes available.
3. Build a ClaimBatchItem from the received material. For private_transfer, both the outer contract_id and claim.token_contract_id must match the token in the proof. The raw claim also includes owner, nullifier, note_commitment, amount, random0, random1, and either raw proof bytes or Base64-encoded bincode. Preserve the producer’s encoding and any verifier metadata.
4. After the recipient confirms, load the claiming account with `loadLocalAccount` from the [in-memory wallet example](#in-memory-wallet). Pass the prepared, nonempty claims array to that wallet. Save the returned transaction hash, then refresh the balance once the target checkpoint is visible.

```js
const { wallet } = await loadLocalAccount(network, privateKeyHex);
if (!claims.length) throw new Error("Provide at least one claim item");
const txHash = await wallet.claimBatch(claims);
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
const prover = await provider.getProver(pkHash);
const prepared = await prover.prepareRewardClaim(pkHash, {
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
const confirmation = await prover.confirmRewardClaim(
  l1RpcUrl, prepared.claim, l1TxHash,
);
if (confirmation.status === "confirmed") {
  console.log("Reward confirmed", confirmation.checkpointIds, confirmation.totalAmount);
}
```

A pending result can be checked again with the original hash. If you configure `proveProxyToken`, pass it only to the proving request. Persist large numeric job and cache fields with `PsyJSON` to preserve their precision. See the [reward claim workflow](https://github.com/PsyProtocol/psy-node/blob/b560dd071bc289bba2031e3a6066a04bcd9d6103/docs/src/dev/reward-claim-operations.md) and [SDK request and result definitions](psy-ts-sdk/packages/psy-sdk/src/local-prover-rpc/types.ts).

## Source builds and Rust

When consuming built npm packages, import them by package name. To modify the prover, compiler, or generated code, initialize the repository’s submodule and install pnpm, Rust, wasm-pack and wasm-tools. Place the psy-compiler checkout alongside psy-sdk. See the [Rust toolchain](rust-toolchain.toml) and [Cargo dependencies](Cargo.toml).

```sh
git submodule update --init --recursive
make build PSY_NETWORK=testnet
cd psy-ts-sdk
pnpm --filter @psy-protocol/contract-sdk run build
pnpm --filter @psy-protocol/evm-wallet run build
```

The root Makefile builds prover WASM from psy-rust-sdk and compiler WASM from the sibling psy-compiler checkout, then builds the main TypeScript package. Select the build stage for the target network and produce separate artifacts for mainnet. Local dependency paths in downstream projects should point to the package directory containing package.json and dist. Rebuild downstream applications and Workers after updating the SDK. See the [Makefile](Makefile) and [local dependency and WASM guide](psy-ts-sdk/LOCAL_DEVELOPMENT.md).

The default build removes the WASM `name` section with `wasm-tools` and emits standalone `.wasm` and precompressed `.wasm.br` assets in `dist/local-web-{prover,compiler}/generated`. Preserve the module-relative URLs when deploying. For requests accepting Brotli, serve the matching sidecar at the **.wasm URL** with `Content-Type: application/wasm`, `Content-Encoding: br` and `Vary: Accept-Encoding`. Otherwise serve the original WASM. If the bundler fingerprints assets, configure compression for the resulting filenames.

`pnpm --filter @psy-protocol/psy-sdk run build` in `psy-ts-sdk` checks Rust dependencies with Cargo on every build. Node.js and browsers share the web bindings. The build reuses unchanged bindings and Brotli output across `dist` cleans. Delete `psy-ts-sdk/packages/psy-sdk/.cache/psy-wasm` to regenerate both on the next build. This leaves Cargo’s own cache intact. For frequent Rust edits, see [incremental Rust builds](psy-ts-sdk/LOCAL_DEVELOPMENT.md#incremental-rust-builds).

Use `PSY_WASM_DEBUG=1` to retain symbol names or `PSY_WASM_EMBED=1` to embed gzip-compressed Base64 in the respective module. `SKIP_WASM_PACK=1` reuses existing local artifacts and preserves their compiler provenance. The optional Rust `--profile wasm` enables fat LTO for benchmarks. The production build keeps the release profile.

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
| The balance is zero or the nonce appears to move backward | Check registration, the read height, and Realm routing. Compare the result with the user leaf or token slot at that height. |
| Signer not found | Import the corresponding key into the current provider instance. View calls also require a valid wallet identity. |
| Unknown contract method during compilation or deployment | Check the deployed ABI, contract ID, and case-sensitive name. Verify whether the interface takes structured ABI arguments or a flat Felt array. |
| The first proof stalls or the page freezes | Check that the Worker script loads as a module, the WASM build matches the network, and the browser’s Worker console is free of errors. |
| JSON serialization fails on bigint or changes the last digits | Use PsyJSON for SDK JSON data. Check which fields require decimal strings, word arrays, or raw bytes. |
| A deposit proof cannot be found | Check the source chain, global deposit index, snapshot count, and indexing and proving progress. Verify the chain-local position when building the claim. |
| The echoed withdrawal hash differs | Compare the sender, token contract, destination chain, recipient, amount, and nonce with the original withdrawal event. Check that all values refer to the same network and event. |
| Missing wasm-binary, dist, or generated declarations | Build the WASM and TypeScript artifacts for the target stage from the repository root. Check which package directory the consuming application resolves. |
