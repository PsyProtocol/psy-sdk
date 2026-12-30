/* tslint:disable */
/* eslint-disable */
/**
 * The `ReadableStreamType` enum.
 *
 * *This API requires the following crate features to be activated: `ReadableStreamType`*
 */

export type ReadableStreamType = "bytes";

export class IntoUnderlyingByteSource {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    cancel(): void;
    pull(controller: ReadableByteStreamController): Promise<any>;
    start(controller: ReadableByteStreamController): void;
    readonly autoAllocateChunkSize: number;
    readonly type: ReadableStreamType;
}

export class IntoUnderlyingSink {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    abort(reason: any): Promise<any>;
    close(): Promise<any>;
    write(chunk: any): Promise<any>;
}

export class IntoUnderlyingSource {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    cancel(): void;
    pull(controller: ReadableStreamDefaultController): Promise<any>;
}

export class WasmConstants {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Get all constants as a JSON string for easier JS consumption
     */
    static getAllConstants(): string;
    static readonly checkpoint_tree_height: number;
    static readonly config_path: string;
    static readonly contract_function_tree_height: number;
    static readonly coordinator_rpc_url: string;
    static readonly coordinator_user_tree_height: number;
    static readonly current_network: string;
    static readonly deploy_contract_fee: bigint;
    static readonly global_contract_tree_height: number;
    static readonly global_deposit_tree_height: number;
    static readonly global_user_event_tree_height: number;
    static readonly global_user_tree_height: number;
    static readonly global_withdrawal_tree_height: number;
    static readonly group_realm_height: number;
    static readonly guta_fee: bigint;
    static readonly max_contract_state_tree_height: number;
    static readonly native_currency: string;
    static readonly native_currency_decimal: number;
    static readonly native_currency_name: string;
    static readonly psy_network_magic: bigint;
    static readonly realm_rpc_urls: string[];
    static readonly realm_user_tree_height: number;
    static readonly register_user_fee: bigint;
    static readonly users_per_realm: bigint;
}

export class WasmPsyConfig {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Create using builder pattern (for more complex configurations)
     */
    static builder(): WasmPsyConfigBuilder;
    currentNetworkName(): string;
    getCurrentNetwork(): string;
    getNetworkJson(network_name: string): string;
    listNetworks(): string[];
    constructor(json: string);
    useNetwork(network_name: string): void;
}

/**
 * WASM Builder for flexible configuration in browser/JS environments
 */
export class WasmPsyConfigBuilder {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Build the configuration
     */
    build(): WasmPsyConfig;
    /**
     * Set configuration from JSON string
     */
    json(json: string): WasmPsyConfigBuilder;
    /**
     * Set initial network to use
     */
    network(network: string): WasmPsyConfigBuilder;
    constructor();
}

export class WasmRpcServer {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Inject an external PrivateNoteInclusion proof into the current session tree.
     * Returns JSON: { "leaf_index": u64, "siblings": [[u64;4]] }
     */
    add_external_proof_json(pk_hash: string, note_proof_bincode_b64: string, note_proof_fingerprint_json?: string | null, note_verifier_data_json?: string | null): Promise<string>;
    add_user(private_key_str: string, sign_type: string, fingerprint?: string | null): Promise<string>;
    batch_claim_json(pk_hash: string, items_json: string): Promise<string>;
    batch_claim_with_trace_json(pk_hash: string, items_json: string): Promise<string>;
    call_view_json(pk_hash: string, call_data_json: string): Promise<string>;
    /**
     * Compute sighash from an envelope + current header JSON.
     * Extracts nonce, user_id, and network_magic from the trace itself,
     * so JS doesn't need to parse the bincode payload.
     */
    compute_sighash_from_envelope_json(envelope_json: string, current_header_json: string): string;
    /**
     * Confirm one prepared claim against its actual Ethereum receipt. Does not poll or sign.
     */
    confirm_reward_claim_json(l1_rpc_url: string, prepared_json: string, tx_hash: string): Promise<string>;
    deploy_contract_json(deployer: bigint, circuit_defs_json: string): Promise<string>;
    /**
     * Returns the exact 32-byte, network-bound challenge that the selected
     * account must sign before external EIP-191 registration.
     */
    static eth_personal_registration_challenge(selected_evm_address_hex: string): Promise<string>;
    exec_claim_batch_json(pk_hash: string, claims_json: string): Promise<string>;
    /**
     * Atomic private_claim: start_session → add_external_proof → prove → sign_and_submit.
     *
     * This replaces the broken two-step flow (psy_addExternalProof then sendTransaction)
     * where sendTransaction's internal start_session call would reset the session tree,
     * losing the injected external proof.
     *
     * Inputs (all u64 values as decimal strings to avoid JS precision loss):
     *   pk_hash                 - receiver's ZK public key (hex QHashOut)
     *   note_proof_bincode_b64  - base64-encoded PrivateNoteInclusion proof bytes
     *   nullifier_json          - JSON array of 4 decimal strings
     *   owner_json              - JSON array of 4 decimal strings
     *   amount                  - decimal string
     *   user_tree_root_json     - JSON array of 4 decimal strings
     *   checkpoint_id           - decimal string
     *   note_root_slot          - decimal string
     *   contract_id             - decimal string
     *   random0                 - decimal string
     *   random1                 - decimal string
     *
     * Returns the submitted tx's end-user-leaf hash (hex QHashOut) after a newer
     * checkpoint reaches the submitted end nonce.
     */
    exec_claim_with_external_proof_json(pk_hash: string, note_proof_bincode_b64: string, nullifier_json: string, note_commitment_json: string, owner_json: string, amount: string, user_tree_root_json: string, checkpoint_id: string, note_root_slot: string, contract_id: string, random0: string, random1: string, note_proof_fingerprint_json?: string | null, note_verifier_data_json?: string | null): Promise<string>;
    exec_contract_call_json(pk_hash: string, call_data_json: string): Promise<string>;
    exec_contract_call_with_trace_json(pk_hash: string, call_data_json: string): Promise<string>;
    /**
     * Inputs:
     *   pk_hash                    - receiver's ZK public key (hex QHashOut)
     *   token_address_u32x8_json   - JSON array of 8 decimal strings (bytes32 BE words)
     *   l2_token_contract_id_json  - JSON array of 8 decimal strings (bytes32 BE words)
     *   amount_u32x8_json          - JSON array of 8 decimal strings (bytes32 BE words)
     *   source_chain_index         - decimal string
     *   deposit_index              - decimal string
     *   deposit_root_json          - JSON array of 4 decimal strings (QHashOut limbs)
     *   nullifier_hash_json        - JSON array of 4 decimal strings (QHashOut limbs)
     *   note_commitment_json       - JSON array of 4 decimal strings (QHashOut limbs)
     *   deposit_proof_bincode_b64  - base64-encoded bincode ProofWithPublicInputs
     *   random0                    - decimal string (receiver's r0, locally derived)
     *   random1                    - decimal string (receiver's r1, locally derived)
     *   contract_id                - decimal string
     *   deposit_proof_fingerprint_json - optional JSON array of 4 decimal strings (circuit fingerprint)
     *
     * Returns the submitted tx's end-user-leaf hash (hex QHashOut) once the
     * endcap is included at a later checkpoint.
     */
    exec_shield_claim_deposit_json(pk_hash: string, token_address_u32x8_json: string, l2_token_contract_id_json: string, amount_u32x8_json: string, source_chain_index: string, deposit_index: string, deposit_root_json: string, nullifier_hash_json: string, note_commitment_json: string, deposit_proof_bincode_b64: string, random0: string, random1: string, contract_id: string, deposit_proof_fingerprint_json?: string | null, deposit_checkpoint_id?: string | null): Promise<string>;
    generate_batch_claim_tx_trace_json(pk_hash: string, items_json: string): Promise<string>;
    generate_tx_trace_json(pk_hash: string, call_data_json: string): Promise<string>;
    /**
     * Builds a signed and `DeployContractAuthWrap`-authorized `QBCDeployContractV2`
     * command accepted by coordinator-edge's `psy_deploy_contract` RPC.
     */
    get_authorized_deploy_contract_cmd_json(deployer: bigint, circuit_defs_json: string, abi_json: string, expected_pk_hash?: string | null): Promise<string>;
    get_builtin_public_key_hash(private_key: string, sign_type: string, fingerprint?: string | null): string;
    get_deploy_contract_cmd_json(deployer: bigint, circuit_defs_json: string): string;
    /**
     * Builds an unsigned layout-aware deployment preview (canonical layout proof only).
     * Coordinator-edge requires the signed `DeployContractAuthWrap` command returned by
     * `get_authorized_deploy_contract_cmd_json`.
     */
    get_layout_aware_deploy_contract_cmd_json(deployer: bigint, circuit_defs_json: string, abi_json: string): Promise<string>;
    get_random_keypair_json(): Promise<string>;
    get_result(id_str: string): Uint8Array;
    get_zk_public_key_json(private_key_str: string): Promise<string>;
    /**
     * Inject the MetaMask `r || s || v` signature for the exact raw 32-byte
     * session sighash. The wallet session recovers and authenticates the
     * signer against both the selected EVM address and registered key hash.
     */
    inject_eth_personal_signature(expected_pk_hash: string, selected_evm_address_hex: string, sighash_hex: string, signature_hex: string): Promise<string>;
    /**
     * Stateless external proof insertion: inject a private_note_inclusion or
     * shield_deposit_claim proof into the proof tree. No baton/header changes.
     * Returns the updated `proof_tree_meta` with the new leaf's metadata
     * appended to `leaf_records`.
     */
    insert_external_proof_json(pk_hash: string, envelope_json: string, proof_tree_meta_json: string, last_step_info_json: string, current_header_json: string, previous_header_json: string, external_fingerprint: string, external_proof: Uint8Array): Promise<any>;
    constructor(rpc_config_json: string);
    ping(message: string): string;
    /**
     * Prove a reward claim with the selected held ZK key and return `RewardClaimPreparation`.
     */
    prepare_reward_claim_json(pk_hash: string, request_json: string): Promise<string>;
    prepare_trace_proof_schedule_json(envelope_json: string): Promise<string>;
    prove_cfc_job_with_schedule_step_json(pk_hash: string, envelope_json: string, schedule_json: string, step_index: number): Promise<string>;
    prove_contract_call_json(pk_hash: string, contract_call_json: string): Promise<string>;
    prove_contract_calls_json(pk_hash: string, contract_calls_json: string): Promise<string>;
    /**
     * Atomic shield claim_deposit:
     * build ShieldDepositClaim proof -> start_session -> add_external_proof -> prove -> sign_and_submit.
     *
     * Generate a sender-side DepositInclusion proof packet without
     * submitting any claim transaction.
     *
     * Inputs:
     *   shield_address_json         - JSON array of 4 decimal strings
     *   nullifier_json             - JSON array of 4 decimal strings
     *   note_secret_json           - JSON array of 4 decimal strings
     *   token_address_u32x8_json   - JSON array of 8 decimal strings (bytes32 BE words)
     *   l2_token_contract_id_json  - JSON array of 8 decimal strings (bytes32 BE words)
     *   amount_u32x8_json          - JSON array of 8 decimal strings (bytes32 BE words)
     *   source_chain_index         - decimal string
     *   deposit_index              - decimal string
     *   deposit_root_json          - JSON array of 4 decimal strings (QHashOut limbs)
     *   deposit_siblings_json      - JSON array of arrays of 4 decimal strings
     *
     * Returns JSON containing:
     *   deposit_proof_bincode_b64
     *   deposit_proof_fingerprint
     *   shield_address
     *   amount_u32x8
     *   token_address_u32x8
     *   l2_token_contract_id
     *   source_chain_index
     *   deposit_index
     *   deposit_root
     *   nullifier_hash
     *   note_commitment
     */
    prove_deposit_inclusion_json(shield_address_json: string, nullifier_json: string, note_secret_json: string, token_address_u32x8_json: string, l2_token_contract_id_json: string, amount_u32x8_json: string, source_chain_index: string, deposit_index: string, deposit_root_json: string, deposit_siblings_json: string): Promise<string>;
    /**
     * Stateless end-cap prove: reconstructs all leaf_proofs from JS-provided records,
     * adds ZkSign leaf, runs finalize_tree. Takes external signature proof.
     * `all_proof_blobs` are bincode-serialized `ProofWithPublicInputs` for
     * each leaf in insertion order (from trace cfc_proof/ups_proof).
     * `proof_tree_meta` must contain `leaf_records` with `insertion_proof`.
     */
    prove_end_cap_proof_json(pk_hash: string, envelope_json: string, proof_tree_meta_json: string, last_step_info_json: string, all_proof_blobs: Uint8Array[], signature_proof: Uint8Array): Promise<any>;
    prove_endcap_job_from_output_jsons_json(pk_hash: string, envelope_json: string, schedule_json: string, output_jsons: string[]): Promise<string>;
    prove_external_proof_job_json(envelope_json: string, step_index: number): Promise<string>;
    /**
     * Generate a PrivateNoteInclusion ZK proof and return the full NoteProofOutput as JSON.
     *
     * Inputs (u64 arrays use JSON arrays of decimal strings to avoid JS precision loss):
     *   pk_hash            - sender's ZK public key (hex QHashOut)
     *   owner_json         - receiver's shield address as JSON array of 4 decimal strings
     *   amount             - transfer amount (u64 as decimal string)
     *   note_secret_json   - randomness used in commitment, JSON array of 4 decimal strings
     *   nullifier_secret_json - nullifier secret, JSON array of 4 decimal strings
     *   contract_id        - contract ID (u64 as decimal string)
     *   note_root_slot     - note root slot index (u64 as decimal string)
     *   checkpoint_id      - immutable pre-submit checkpoint ID (u64 as decimal string)
     *   end_user_leaf_hash - submitted transaction's end-user leaf hash (hex QHashOut);
     *     inclusion is discovered by matching this hash against the sender's user
     *     leaf at each observable checkpoint after checkpoint_id
     *
     * Returns JSON matching NoteProofOutput.
     */
    prove_private_note_inclusion_json(pk_hash: string, owner_json: string, amount: string, note_secret_json: string, nullifier_secret_json: string, contract_id: string, note_root_slot: string, checkpoint_id: string, end_user_leaf_hash: string): Promise<string>;
    prove_trace_step_json(pk_hash: string, envelope_json: string, state_blob?: Uint8Array | null, proofs?: Uint8Array[] | null): Promise<any>;
    /**
     * Prove and submit an already-generated transaction trace envelope.
     * This is the matching submit half of `generate_tx_trace_json` and avoids
     * rebuilding a potentially different trace after external authorization.
     */
    prove_tx_trace_json(pk_hash: string, envelope_json: string): Promise<string>;
    prove_ups_start_job_json(pk_hash: string, envelope_json: string): Promise<string>;
    prove_ups_start_json(pk_hash: string, envelope_json: string): Promise<any>;
    prove_zksign_job_json(pk_hash: string, envelope_json: string): Promise<string>;
    /**
     * Register an externally held EIP-191 secp256k1 key. The wallet session
     * recovers the signer from the selected EVM address, recovery message, and
     * MetaMask `r || s || v` signature; callers cannot supply a public key.
     */
    register_external_eth_personal_user(selected_evm_address_hex: string, recovery_message_hex: string, signature_hex: string): Promise<string>;
    register_sd_key_circuit(allowed_contract_ids: BigUint64Array, allowed_method_ids: BigUint64Array, expected_tx_count: bigint): Promise<string>;
    register_user(private_key_str: string, sign_type: string, fingerprint?: string | null): Promise<string>;
    sign_and_submit(pk_hash: string, sign_data?: string | null): Promise<string>;
    /**
     * Sign a sighash with the wallet's private key and return the signature
     * proof as bincode bytes (Uint8Array). Used by the step proving path:
     * JS calls `compute_sighash_from_envelope_json` → `sign_sighash_json` →
     * passes the result to `prove_end_cap_proof_json`.
     *
     * NOTE: This still uses the wallet's in-WASM private key. Full signer
     * externalisation (Phase 2) would move this to JS.
     */
    sign_sighash_json(pk_hash: string, sighash_json: string, envelope_json?: string | null, current_header_json?: string | null): Promise<Uint8Array>;
    simulate_contract_call_json(pk_hash: string, call_data_json: string): Promise<string>;
    start_session(pk_hash: string): Promise<string>;
    /**
     * Submit a pre-proven end-cap proof (RPC only, no proving).
     */
    submit_end_cap_json(envelope_json: string, end_cap_proof: Uint8Array): Promise<string>;
    submit_endcap_job_json(envelope_json: string, endcap_output_json: string): Promise<string>;
    trace_proof_job_step_indices_json(envelope_json: string): string;
}

/**
 * Derive an identity without constructing the network-bound proving session.
 */
export function deriveBuiltinPublicKeyHash(private_key: string, sign_type: string, fingerprint?: string | null): string;

export function getSignatureCircuits(): string;

export function init_logging(): void;

export function main(): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmconstants_free: (a: number, b: number) => void;
    readonly __wbg_wasmpsyconfig_free: (a: number, b: number) => void;
    readonly __wbg_wasmpsyconfigbuilder_free: (a: number, b: number) => void;
    readonly __wbg_wasmrpcserver_free: (a: number, b: number) => void;
    readonly deriveBuiltinPublicKeyHash: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly getSignatureCircuits: () => [number, number];
    readonly init_logging: () => void;
    readonly main: () => void;
    readonly wasmconstants_checkpoint_tree_height: () => number;
    readonly wasmconstants_config_path: () => [number, number];
    readonly wasmconstants_contract_function_tree_height: () => number;
    readonly wasmconstants_coordinator_rpc_url: () => [number, number];
    readonly wasmconstants_coordinator_user_tree_height: () => number;
    readonly wasmconstants_current_network: () => [number, number];
    readonly wasmconstants_getAllConstants: () => [number, number, number, number];
    readonly wasmconstants_global_contract_tree_height: () => number;
    readonly wasmconstants_group_realm_height: () => number;
    readonly wasmconstants_native_currency: () => [number, number];
    readonly wasmconstants_native_currency_decimal: () => number;
    readonly wasmconstants_native_currency_name: () => [number, number];
    readonly wasmconstants_realm_rpc_urls: () => [number, number];
    readonly wasmconstants_realm_user_tree_height: () => number;
    readonly wasmpsyconfig_builder: () => number;
    readonly wasmpsyconfig_currentNetworkName: (a: number) => [number, number];
    readonly wasmpsyconfig_getCurrentNetwork: (a: number) => [number, number, number, number];
    readonly wasmpsyconfig_getNetworkJson: (a: number, b: number, c: number) => [number, number, number, number];
    readonly wasmpsyconfig_listNetworks: (a: number) => [number, number];
    readonly wasmpsyconfig_new: (a: number, b: number) => [number, number, number];
    readonly wasmpsyconfig_useNetwork: (a: number, b: number, c: number) => [number, number];
    readonly wasmpsyconfigbuilder_build: (a: number) => [number, number, number];
    readonly wasmpsyconfigbuilder_json: (a: number, b: number, c: number) => number;
    readonly wasmpsyconfigbuilder_network: (a: number, b: number, c: number) => number;
    readonly wasmrpcserver_add_external_proof_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => any;
    readonly wasmrpcserver_add_user: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => any;
    readonly wasmrpcserver_batch_claim_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_batch_claim_with_trace_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_call_view_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_compute_sighash_from_envelope_json: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly wasmrpcserver_confirm_reward_claim_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => any;
    readonly wasmrpcserver_deploy_contract_json: (a: number, b: bigint, c: number, d: number) => any;
    readonly wasmrpcserver_eth_personal_registration_challenge: (a: number, b: number) => any;
    readonly wasmrpcserver_exec_claim_batch_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_exec_claim_with_external_proof_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number, s: number, t: number, u: number, v: number, w: number, x: number, y: number, z: number, a1: number, b1: number, c1: number) => any;
    readonly wasmrpcserver_exec_contract_call_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_exec_contract_call_with_trace_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_exec_shield_claim_deposit_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number, s: number, t: number, u: number, v: number, w: number, x: number, y: number, z: number, a1: number, b1: number, c1: number, d1: number, e1: number) => any;
    readonly wasmrpcserver_generate_batch_claim_tx_trace_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_generate_tx_trace_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_get_authorized_deploy_contract_cmd_json: (a: number, b: bigint, c: number, d: number, e: number, f: number, g: number, h: number) => any;
    readonly wasmrpcserver_get_builtin_public_key_hash: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly wasmrpcserver_get_deploy_contract_cmd_json: (a: number, b: bigint, c: number, d: number) => [number, number, number, number];
    readonly wasmrpcserver_get_layout_aware_deploy_contract_cmd_json: (a: number, b: bigint, c: number, d: number, e: number, f: number) => any;
    readonly wasmrpcserver_get_random_keypair_json: (a: number) => any;
    readonly wasmrpcserver_get_result: (a: number, b: number, c: number) => [number, number, number, number];
    readonly wasmrpcserver_get_zk_public_key_json: (a: number, b: number, c: number) => any;
    readonly wasmrpcserver_inject_eth_personal_signature: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => any;
    readonly wasmrpcserver_insert_external_proof_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number) => any;
    readonly wasmrpcserver_new: (a: number, b: number) => any;
    readonly wasmrpcserver_ping: (a: number, b: number, c: number) => [number, number, number, number];
    readonly wasmrpcserver_prepare_reward_claim_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_prepare_trace_proof_schedule_json: (a: number, b: number, c: number) => any;
    readonly wasmrpcserver_prove_cfc_job_with_schedule_step_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => any;
    readonly wasmrpcserver_prove_contract_call_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_prove_contract_calls_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_prove_deposit_inclusion_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number, s: number, t: number, u: number) => any;
    readonly wasmrpcserver_prove_end_cap_proof_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => any;
    readonly wasmrpcserver_prove_endcap_job_from_output_jsons_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => any;
    readonly wasmrpcserver_prove_external_proof_job_json: (a: number, b: number, c: number, d: number) => any;
    readonly wasmrpcserver_prove_private_note_inclusion_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number, s: number) => any;
    readonly wasmrpcserver_prove_trace_step_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => any;
    readonly wasmrpcserver_prove_tx_trace_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_prove_ups_start_job_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_prove_ups_start_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_prove_zksign_job_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_register_external_eth_personal_user: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => any;
    readonly wasmrpcserver_register_sd_key_circuit: (a: number, b: number, c: number, d: number, e: number, f: bigint) => any;
    readonly wasmrpcserver_register_user: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => any;
    readonly wasmrpcserver_sign_and_submit: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_sign_sighash_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => any;
    readonly wasmrpcserver_simulate_contract_call_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_start_session: (a: number, b: number, c: number) => any;
    readonly wasmrpcserver_submit_end_cap_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_submit_endcap_job_json: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly wasmrpcserver_trace_proof_job_step_indices_json: (a: number, b: number, c: number) => [number, number, number, number];
    readonly wasmpsyconfigbuilder_new: () => number;
    readonly wasmconstants_deploy_contract_fee: () => bigint;
    readonly wasmconstants_global_deposit_tree_height: () => number;
    readonly wasmconstants_global_user_event_tree_height: () => number;
    readonly wasmconstants_global_user_tree_height: () => number;
    readonly wasmconstants_global_withdrawal_tree_height: () => number;
    readonly wasmconstants_guta_fee: () => bigint;
    readonly wasmconstants_max_contract_state_tree_height: () => number;
    readonly wasmconstants_psy_network_magic: () => bigint;
    readonly wasmconstants_register_user_fee: () => bigint;
    readonly wasmconstants_users_per_realm: () => bigint;
    readonly __wbg_intounderlyingsink_free: (a: number, b: number) => void;
    readonly intounderlyingsink_abort: (a: number, b: any) => any;
    readonly intounderlyingsink_close: (a: number) => any;
    readonly intounderlyingsink_write: (a: number, b: any) => any;
    readonly __wbg_intounderlyingbytesource_free: (a: number, b: number) => void;
    readonly __wbg_intounderlyingsource_free: (a: number, b: number) => void;
    readonly intounderlyingbytesource_autoAllocateChunkSize: (a: number) => number;
    readonly intounderlyingbytesource_cancel: (a: number) => void;
    readonly intounderlyingbytesource_pull: (a: number, b: any) => any;
    readonly intounderlyingbytesource_start: (a: number, b: any) => void;
    readonly intounderlyingbytesource_type: (a: number) => number;
    readonly intounderlyingsource_cancel: (a: number) => void;
    readonly intounderlyingsource_pull: (a: number, b: any) => any;
    readonly wasm_bindgen__convert__closures_____invoke__h11fd450893c8c010: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen__convert__closures_____invoke__ha751a5b7543a62e7: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen__convert__closures_____invoke__h8821317937b5484c: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen__convert__closures_____invoke__hb9f616d140bef12e: (a: number, b: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_destroy_closure: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
