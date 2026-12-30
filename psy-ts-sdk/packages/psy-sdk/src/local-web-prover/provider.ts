import { PsyError } from "../core/errors";
import { derivePublicKey } from "./identity";
import { proveTraceJobs } from "../local-prover-rpc/jobs";
import { WasmRpcServer, WasmPsyConfig, WasmPsyConfigBuilder, WasmConstants } from "./psy_prover";
import {
    preloadProver,
    DEFAULT_PROVER_NETWORK,
    PROVER_NETWORK_MAGICS,
    SUPPORTED_PROVER_NETWORKS,
    getProverNetworkWasmUrl,
    type ProverNetworkName,
} from "./init";
import { PrivateKey, PublicKey, QHashOut, U8Bytes } from "../core";
import {
    ContractCallArgs,
    ContractCallData,
    ClaimBatchItem,
    DPNFunctionCircuitDefinition,
    GeneratedTxTraceJson,
    IPsyUserProverProvider,
    PreparedRewardClaim,
    PrepareRewardClaimRequest,
    RewardClaimConfirmation,
    RewardClaimPreparation,
    SimulatedTxJson,
    QBCDeployContractV2,
    SignData,
    SignType,
    TraceStepProgressJson,
    TraceProofConcurrentResult,
    TraceProofJobOutputJson,
    TraceProofJobStepIndices,
    TraceProofScheduleJson,
    TxMetadata,
    ViewCallData,
    ViewCallResult,
    WalletKeyPair,
} from "../local-prover-rpc/types";
import { ZKPublicKeyInfo } from "../types";
import { PsyJSON } from "../utils/json";
import { PsyNetworkConfig } from "../config";

export { initWasmSync, preloadProver } from "./init";
export {
    DEFAULT_PROVER_NETWORK,
    PROVER_NETWORK_MAGICS,
    SUPPORTED_PROVER_NETWORKS,
    type ProverNetworkName,
};

export function resolveProverNetworkFromMagic(magic: bigint | string): ProverNetworkName | undefined {
    let parsed: bigint;
    try {
        parsed = parseNetworkMagic(magic);
    } catch {
        return undefined;
    }
    for (const network of SUPPORTED_PROVER_NETWORKS) {
        if (parseNetworkMagic(PROVER_NETWORK_MAGICS[network]) === parsed) {
            return network;
        }
    }
    return undefined;
}

export function getProverWasmUrl(networkOrMagic?: ProverNetworkName | bigint | string): URL {
    if (networkOrMagic === undefined) {
        return getProverNetworkWasmUrl(DEFAULT_PROVER_NETWORK);
    }
    if (typeof networkOrMagic === "string" && (SUPPORTED_PROVER_NETWORKS as readonly string[]).includes(networkOrMagic)) {
        return getProverNetworkWasmUrl(networkOrMagic as ProverNetworkName);
    }
    const matched = resolveProverNetworkFromMagic(networkOrMagic);
    if (!matched) {
        throw new PsyError(
            "CHAIN_IDENTITY_MISMATCH",
            `No bundled prover WASM matches network/magic '${String(networkOrMagic)}' (supported: ${SUPPORTED_PROVER_NETWORKS.join(", ")})`,
        );
    }
    return getProverNetworkWasmUrl(matched);
}

const U64_MAX = (1n << 64n) - 1n;

export function parseNetworkMagic(value: unknown): bigint {
    if (typeof value === "bigint") {
        if (value < 0n || value > U64_MAX) throw new Error(`Invalid network magic: ${value}`);
        return value;
    }
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (/^0[xX][0-9a-fA-F]+$/.test(trimmed)) {
            const parsed = BigInt(trimmed);
            if (parsed > U64_MAX) throw new Error(`Network magic exceeds u64: ${trimmed}`);
            return parsed;
        }
        if (/^[0-9a-fA-F]{16}$/.test(trimmed)) {
            return BigInt(`0x${trimmed}`);
        }
        if (/^[0-9]+$/.test(trimmed)) {
            const parsed = BigInt(trimmed);
            if (parsed > U64_MAX) throw new Error(`Network magic exceeds u64: ${trimmed}`);
            return parsed;
        }
    }
    throw new Error(`Invalid network magic: ${String(value)}`);
}

function readWasmNetworkMagic(): bigint {
    const constants = WasmConstants as unknown as {
        psy_network_magic?: unknown;
        getAllConstants?: () => string;
    } | undefined;
    if (!constants) {
        throw new PsyError("CHAIN_IDENTITY_MISMATCH", "WASM constants unavailable: cannot verify psy_network_magic");
    }
    if (constants.psy_network_magic !== undefined) {
        try {
            return parseNetworkMagic(constants.psy_network_magic);
        } catch (cause) {
            throw new PsyError("CHAIN_IDENTITY_MISMATCH", "Invalid WASM psy_network_magic", cause);
        }
    }
    if (typeof constants.getAllConstants !== "function") {
        throw new PsyError("CHAIN_IDENTITY_MISMATCH", "WASM constants do not expose psy_network_magic");
    }
    const raw = constants.getAllConstants();
    const match = /"psy_network_magic"\s*:\s*("0[xX][0-9a-fA-F]+"|"[0-9a-fA-F]+"|[0-9]+)/.exec(raw);
    if (!match) {
        throw new PsyError("CHAIN_IDENTITY_MISMATCH", "WASM constants missing psy_network_magic");
    }
    const token = match[1].replace(/^"|"$/g, "");
    try {
        return parseNetworkMagic(token);
    } catch (cause) {
        throw new PsyError("CHAIN_IDENTITY_MISMATCH", `Invalid WASM psy_network_magic: ${token}`, cause);
    }
}

function assertConfigMatchesWasmMagic(configJson: string): void {
    const wasmMagic = readWasmNetworkMagic();
    let parsed: { magic?: unknown };
    try {
        parsed = PsyJSON.parse(configJson) as { magic?: unknown };
    } catch (cause) {
        throw new PsyError("BAD_DATA", "Invalid network config JSON", cause);
    }
    let configMagic: bigint;
    try {
        configMagic = parseNetworkMagic(parsed?.magic);
    } catch (cause) {
        throw new PsyError(
            "CHAIN_IDENTITY_MISMATCH",
            `Invalid config magic '${String(parsed?.magic)}': expected 0x${wasmMagic.toString(16).toUpperCase().padStart(16, "0")}`,
            cause,
        );
    }
    if (configMagic !== wasmMagic) {
        throw new PsyError(
            "CHAIN_IDENTITY_MISMATCH",
            `chain identity mismatch: config magic 0x${configMagic.toString(16).toUpperCase().padStart(16, "0")} does not match WASM magic 0x${wasmMagic.toString(16).toUpperCase().padStart(16, "0")}`,
        );
    }
}

export class PsyWasmWebProverProvider implements IPsyUserProverProvider {
    private readonly config: string;
    readonly derivePublicKey = derivePublicKey;
    private server?: Promise<WasmRpcServer>;
    private queue = Promise.resolve();
    private closing?: Promise<void>;

    constructor(config: PsyNetworkConfig, private readonly remote?: import("../local-prover-rpc/remote").RemoteProofJobs) {
        this.config = PsyJSON.stringify(config);
    }

    /** Only the compiled module is shared. Each server owns a Rust WalletSession. */
    private open(): Promise<WasmRpcServer> {
        return this.server ??= Promise.resolve().then(() => {
            let targetUrl: URL | undefined;
            try {
                const parsed = PsyJSON.parse(this.config) as { magic?: unknown };
                if (parsed?.magic !== undefined) {
                    const matched = resolveProverNetworkFromMagic(parseNetworkMagic(parsed.magic));
                    if (matched) targetUrl = getProverNetworkWasmUrl(matched);
                }
            } catch {
                // Defer malformed config errors to assertConfigMatchesWasmMagic below.
            }
            return preloadProver(targetUrl);
        }).then(() => {
            assertConfigMatchesWasmMagic(this.config);
            return new WasmRpcServer(this.config);
        }).catch(error => {
            this.server = undefined;
            throw error;
        });
    }

    ready(): Promise<void> {
        return this.runWasmServerCall(() => undefined);
    }

    runWasmServerCall<T>(callback: (server: WasmRpcServer) => T | Promise<T>): Promise<T> {
        if (this.closing) return Promise.reject(new PsyError("PROVIDER_DESTROYED", "Prover destroyed"));
        // wasm-bindgen rejects reentrant mutable borrows of the same server.
        const result = this.queue.then(async () => callback(await this.open())).catch(cause => {
            if (cause instanceof PsyError) throw cause;
            if (cause instanceof Error && cause.name === "TransactionRejected") {
                throw new PsyError("TRANSACTION_REJECTED", cause.message, cause);
            }
            throw new PsyError("PROVER_ERROR", cause instanceof Error ? cause.message : "WASM prover failed", cause);
        });
        this.queue = result.then(() => undefined, () => undefined);
        return result;
    }

    destroy(): Promise<void> {
        return this.closing ??= this.queue.then(async () => {
            const server = await this.server?.catch(() => undefined);
            this.server = undefined;
            server?.free();
        });
    }

    async execContractCall(pkHash: string, callData: ContractCallData): Promise<string> {
        const json = PsyJSON.stringify(callData);
        const result = await this.runWasmServerCall((server) =>
            server.exec_contract_call_json(pkHash, json)
        );
        return result;
    }

    async execContractCallWithTrace(pkHash: string, callData: ContractCallData): Promise<TxMetadata> {
        const json = PsyJSON.stringify(callData);
        const result = await this.runWasmServerCall((server) =>
            server.exec_contract_call_with_trace_json(pkHash, json)
        );
        return PsyJSON.parse(result) as TxMetadata;
    }

    async claimBatch(pkHash: string, claims: ClaimBatchItem[]): Promise<string> {
        const json = PsyJSON.stringify(claims);
        const result = await this.runWasmServerCall((server) =>
            server.exec_claim_batch_json(pkHash, json)
        );
        return result;
    }

    async claimBatchWithTrace(pkHash: string, claims: ClaimBatchItem[]): Promise<TxMetadata> {
        const json = PsyJSON.stringify(claims);
        const result = await this.runWasmServerCall((server) =>
            server.batch_claim_with_trace_json(pkHash, json)
        );
        return PsyJSON.parse(result) as TxMetadata;
    }

    async generateBatchClaimTxTrace(pkHash: string, claims: ClaimBatchItem[]): Promise<GeneratedTxTraceJson> {
        const json = PsyJSON.stringify(claims);
        const result = await this.runWasmServerCall((server) =>
            server.generate_batch_claim_tx_trace_json(pkHash, json)
        );
        return PsyJSON.parse(result) as GeneratedTxTraceJson;
    }

    async proveTxTrace(pkHash: string, trace: string | GeneratedTxTraceJson): Promise<string> {
        const envelope = typeof trace === "string" ? trace : PsyJSON.stringify(trace);
        return this.runWasmServerCall((server) =>
            server.prove_tx_trace_json(pkHash, envelope)
        );
    }

    async batchClaim(pkHash: string, claims: ClaimBatchItem[]): Promise<string> {
        const json = PsyJSON.stringify(claims);
        const result = await this.runWasmServerCall((server) =>
            server.batch_claim_json(pkHash, json)
        );
        return result;
    }

    async prepareRewardClaim(pkHash: string, request: PrepareRewardClaimRequest): Promise<RewardClaimPreparation> {
        const requestJson = PsyJSON.stringify(request);
        const result = await this.runWasmServerCall((server) =>
            server.prepare_reward_claim_json(pkHash, requestJson)
        );
        return PsyJSON.parse(result) as RewardClaimPreparation;
    }

    async confirmRewardClaim(l1RpcUrl: string, prepared: PreparedRewardClaim, txHash: string): Promise<RewardClaimConfirmation> {
        const preparedJson = PsyJSON.stringify(prepared);
        const result = await this.runWasmServerCall((server) =>
            server.confirm_reward_claim_json(l1RpcUrl, preparedJson, txHash)
        );
        return PsyJSON.parse(result) as RewardClaimConfirmation;
    }

    // Local proving operations
    async startSession(pkHash: PublicKey): Promise<string> {
        return this.runWasmServerCall((server) => server.start_session(pkHash));
    }

    async proveContractCall(pkHash: PublicKey, contractCallArg: ContractCallArgs): Promise<string> {
        const json = PsyJSON.stringify(contractCallArg);
        const result = await this.runWasmServerCall((server) =>
            server.prove_contract_call_json(pkHash, json)
        );
        return result;
    }

    async proveContractCalls(pkHash: PublicKey, contractCallArgs: ContractCallArgs[]): Promise<string> {
        const json = PsyJSON.stringify(contractCallArgs);
        const result = await this.runWasmServerCall((server) =>
            server.prove_contract_calls_json(pkHash, json)
        );
        return result;
    }

    async signAndSubmit(pkHash: PublicKey, signData?: SignData): Promise<string> {
        const signDataJson = signData ? PsyJSON.stringify(signData) : null;
        const result = await this.runWasmServerCall((server) =>
            server.sign_and_submit(pkHash, signDataJson)
        );
        return result;
    }

    async generateTxTrace(pkHash: PublicKey, callData: ContractCallData): Promise<GeneratedTxTraceJson> {
        const json = PsyJSON.stringify(callData);
        const result = await this.runWasmServerCall((server) =>
            server.generate_tx_trace_json(pkHash, json)
        );
        return PsyJSON.parse(result) as GeneratedTxTraceJson;
    }
    async simulateContractCall(pkHash: PublicKey, callData: ContractCallData): Promise<SimulatedTxJson> {
        const json = PsyJSON.stringify(callData);
        const result = await this.runWasmServerCall((server) =>
            server.simulate_contract_call_json(pkHash, json)
        );
        return PsyJSON.parse(result) as SimulatedTxJson;
    }
    async callView(pkHash: PublicKey, callData: ViewCallData): Promise<ViewCallResult> {
        const json = PsyJSON.stringify(callData);
        const result = await this.runWasmServerCall((server) =>
            server.call_view_json(pkHash, json)
        );
        return PsyJSON.parse(result) as ViewCallResult;
    }
    // ================================
    // Checkpointed trace proving
    // ================================

    async proveUpsStart(pkHash: PublicKey, envelopeJson: string | GeneratedTxTraceJson): Promise<any> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prove_ups_start_json(pkHash, envelope)
        ) as Promise<any>;
    }

    async proveTraceStep(
        pkHash: PublicKey,
        envelopeJson: string | GeneratedTxTraceJson,
        stateBlob?: Uint8Array,
        proofs?: Uint8Array[],
    ): Promise<TraceStepProgressJson> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        const result = await this.runWasmServerCall((server) =>
            server.prove_trace_step_json(pkHash, envelope, stateBlob, proofs)
        ) as any;
        if (result?.error) throw new PsyError("PROVER_ERROR", String(result.error));
        return result as TraceStepProgressJson;
    }

    async prepareTraceProofSchedule(envelopeJson: string | GeneratedTxTraceJson): Promise<TraceProofScheduleJson> {
        if (this.remote?.prepareTraceProofSchedule) return this.remote.prepareTraceProofSchedule(envelopeJson);
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prepare_trace_proof_schedule_json(envelope)
        );
    }

    async getTraceProofJobStepIndices(envelopeJson: string | GeneratedTxTraceJson): Promise<TraceProofJobStepIndices> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        const raw = await this.runWasmServerCall((server) =>
            server.trace_proof_job_step_indices_json(envelope)
        );
        return PsyJSON.parse(raw) as TraceProofJobStepIndices;
    }

    async proveUpsStartJob(pkHash: PublicKey, envelopeJson: string | GeneratedTxTraceJson): Promise<TraceProofJobOutputJson> {
        if (this.remote?.proveUpsStartJob) return this.remote.proveUpsStartJob(pkHash, envelopeJson);
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prove_ups_start_job_json(pkHash, envelope)
        );
    }

    async proveCfcJobWithScheduleStep(
        pkHash: PublicKey,
        envelopeJson: string | GeneratedTxTraceJson,
        scheduleJson: TraceProofScheduleJson,
        stepIndex: number,
    ): Promise<TraceProofJobOutputJson> {
        if (this.remote) return this.remote.proveCfcJobWithScheduleStep(pkHash, envelopeJson, scheduleJson, stepIndex);
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prove_cfc_job_with_schedule_step_json(pkHash, envelope, scheduleJson, stepIndex)
        );
    }

    async proveExternalProofJob(envelopeJson: string | GeneratedTxTraceJson, stepIndex: number): Promise<TraceProofJobOutputJson> {
        if (this.remote) return this.remote.proveExternalProofJob(envelopeJson, stepIndex);
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prove_external_proof_job_json(envelope, stepIndex)
        );
    }

    async proveZkSignJob(pkHash: PublicKey, envelopeJson: string | GeneratedTxTraceJson): Promise<TraceProofJobOutputJson> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prove_zksign_job_json(pkHash, envelope)
        );
    }

    async proveEndcapJobFromOutputJsons(
        pkHash: PublicKey,
        envelopeJson: string | GeneratedTxTraceJson,
        scheduleJson: TraceProofScheduleJson,
        outputJsons: TraceProofJobOutputJson[],
    ): Promise<TraceProofJobOutputJson> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prove_endcap_job_from_output_jsons_json(pkHash, envelope, scheduleJson, outputJsons)
        );
    }

    async submitEndcapJob(envelopeJson: string | GeneratedTxTraceJson, endcapOutputJson: TraceProofJobOutputJson): Promise<TraceProofJobOutputJson> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.submit_endcap_job_json(envelope, endcapOutputJson)
        );
    }

    async proveTraceJobsConcurrent(pkHash: PublicKey, envelopeJson: string | GeneratedTxTraceJson): Promise<TraceProofConcurrentResult> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        const trace = typeof envelopeJson === "string" ? JSON.parse(envelopeJson) : envelopeJson;
        const result = await proveTraceJobs(this, pkHash, envelope, trace.tx_hash);
        const submitOutputJson = await this.submitEndcapJob(envelope, result.endcapOutputJson);
        return { ...result, submitOutputJson };
    }

    async proveEndCapProof(
        pkHash: PublicKey,
        envelopeJson: string | GeneratedTxTraceJson,
        proofTreeMeta: unknown,
        lastStepInfo: unknown,
        allProofBlobs: Uint8Array[],
        signatureProof: Uint8Array,
    ): Promise<any> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.prove_end_cap_proof_json(
                pkHash,
                envelope,
                PsyJSON.stringify(proofTreeMeta),
                PsyJSON.stringify(lastStepInfo),
                allProofBlobs,
                signatureProof,
            )
        ) as Promise<any>;
    }

    async insertExternalProof(
        pkHash: PublicKey,
        envelopeJson: string | GeneratedTxTraceJson,
        proofTreeMeta: unknown,
        lastStepInfo: unknown,
        currentHeader: unknown,
        previousHeader: unknown,
        externalFingerprint: string,
        externalProof: Uint8Array,
    ): Promise<any> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.insert_external_proof_json(
                pkHash,
                envelope,
                PsyJSON.stringify(proofTreeMeta),
                PsyJSON.stringify(lastStepInfo),
                PsyJSON.stringify(currentHeader),
                PsyJSON.stringify(previousHeader),
                externalFingerprint,
                externalProof,
            )
        ) as Promise<any>;
    }

    async submitEndCap(
        envelopeJson: string | GeneratedTxTraceJson,
        endCapProof: Uint8Array,
    ): Promise<string> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.submit_end_cap_json(envelope, endCapProof)
        );
    }

    async signSighash(
        pkHash: PublicKey,
        sighashJson: string,
        envelopeJson?: string | GeneratedTxTraceJson,
        currentHeader?: unknown,
    ): Promise<Uint8Array> {
        const env = envelopeJson ? (typeof envelopeJson === 'string' ? envelopeJson : PsyJSON.stringify(envelopeJson)) : undefined;
        const hdr = currentHeader ? (typeof currentHeader === 'string' ? currentHeader : PsyJSON.stringify(currentHeader)) : undefined;
        return this.runWasmServerCall((server) =>
            server.sign_sighash_json(pkHash, sighashJson, env, hdr)
        ) as Promise<Uint8Array>;
    }

    async computeSighashFromEnvelope(
        envelopeJson: string | GeneratedTxTraceJson,
        currentHeader: unknown,
    ): Promise<string> {
        const envelope = typeof envelopeJson === "string" ? envelopeJson : PsyJSON.stringify(envelopeJson);
        return this.runWasmServerCall((server) =>
            server.compute_sighash_from_envelope_json(envelope, PsyJSON.stringify(currentHeader))
        );
    }



    // User operations
    async registerUser(privateKey: PrivateKey, signType: SignType, fingerprint?: string): Promise<PublicKey> {
        return this.runWasmServerCall((server) =>
            server.register_user(privateKey.toString(), signType, fingerprint)
        );
    }

    async addUser(privateKey: PrivateKey, signType: SignType, fingerprint?: string): Promise<PublicKey> {
        return this.runWasmServerCall(server => server.add_user(privateKey, signType, fingerprint));
    }

    // External EIP-191 personal_sign signer (browser / MetaMask flow).
    // Hex inputs accept an optional `0x` prefix (enforced by the WASM adapter);
    // the SDK forwards them verbatim and performs no cryptography itself.
    async ethPersonalRegistrationChallenge(selectedEvmAddressHex: string): Promise<string> {
        return this.runWasmServerCall(() =>
            WasmRpcServer.eth_personal_registration_challenge(selectedEvmAddressHex)
        );
    }

    async registerExternalEthPersonalUser(selectedEvmAddressHex: string, recoveryMessageHex32: string, signatureHex65: string): Promise<PublicKey> {
        return this.runWasmServerCall((server) =>
            server.register_external_eth_personal_user(selectedEvmAddressHex, recoveryMessageHex32, signatureHex65)
        );
    }

    async injectEthPersonalSignature(expectedPkHash: PublicKey, selectedEvmAddressHex: string, messageHex32: string, signatureHex65: string): Promise<PublicKey> {
        return this.runWasmServerCall((server) =>
            server.inject_eth_personal_signature(expectedPkHash, selectedEvmAddressHex, messageHex32, signatureHex65)
        );
    }

    async getZKPublicKey(privateKey: PrivateKey): Promise<ZKPublicKeyInfo> {
        const json = await this.runWasmServerCall((server) =>
            server.get_zk_public_key_json(privateKey.toString())
        );
        return PsyJSON.parse(json);
    }

    async getRandomKeypair(): Promise<WalletKeyPair> {
        const json = await this.runWasmServerCall((server) =>
            server.get_random_keypair_json()
        );
        return PsyJSON.parse(json);
    }

    // Contract deployment
    async getDeployContractCmd(
        deployer: bigint,
        circuitDefs: DPNFunctionCircuitDefinition[],
        abi: unknown,
        expectedPkHash?: PublicKey,
    ): Promise<QBCDeployContractV2> {
        const state = (abi as { contract?: { state?: unknown } } | null)?.contract?.state;
        if (!Array.isArray(state) || !circuitDefs.length) {
            throw new PsyError("INVALID_ARGUMENT", "Deployment requires compiled circuits and a contract ABI");
        }
        // The local layout prover rejects empty layouts after building the circuits.
        if (!state.length) throw new PsyError("UNSUPPORTED_OPERATION", "Local deployment requires at least one storage field");
        if (expectedPkHash !== undefined && expectedPkHash.trim().length === 0) {
            throw new PsyError("INVALID_ARGUMENT", "Expected deployer public key hash must not be empty");
        }
        const json = PsyJSON.stringify(circuitDefs);
        const abiJson = PsyJSON.stringify(abi);
        const resultJson = await this.runWasmServerCall((server) =>
            server.get_authorized_deploy_contract_cmd_json(deployer, json, abiJson, expectedPkHash)
        );
        return PsyJSON.parse(resultJson);
    }

    // Utility methods
    async ping(message: string): Promise<string> {
        return this.runWasmServerCall((server) => server.ping(message));
    }

    async getResult(id: QHashOut): Promise<U8Bytes> {
        return this.runWasmServerCall((server) => server.get_result(id.toString()));
    }
}

export class PsyWasmConstantsProvider {
    private static _cache: Record<string, any> | null = null;

    static getAll(): Record<string, any> {
        if (!this._cache) {
            try {
                this._cache = JSON.parse(WasmConstants.getAllConstants());
            } catch (err) {
                console.warn("[PsyWasmConstantsProvider] parse error:", err);
                this._cache = {};
            }
        }
        return this._cache!;
    }

    static get<T = any>(key: keyof typeof WasmConstants | string): T {
        if (key in WasmConstants) {
            return (WasmConstants as any)[key] as T;
        }
        return this.getAll()[key as string] as T;
    }

    static getRawJson(): string {
        return WasmConstants.getAllConstants();
    }

    static refresh(): void {
        this._cache = null;
    }

    static get checkpointTreeHeight(): number {
        return WasmConstants.checkpoint_tree_height;
    }

    static get globalUserTreeHeight(): number {
        return WasmConstants.global_user_tree_height;
    }

    static get coordinatorUserTreeHeight(): number {
        return WasmConstants.coordinator_user_tree_height;
    }

    static get realmUserTreeHeight(): number {
        return WasmConstants.realm_user_tree_height;
    }

    static get groupRealmHeight(): number {
        return WasmConstants.group_realm_height;
    }

    static get usersPerRealm(): bigint {
        return WasmConstants.users_per_realm;
    }

    static get globalContractTreeHeight(): number {
        return WasmConstants.global_contract_tree_height;
    }

    static get contractFunctionTreeHeight(): number {
        return WasmConstants.contract_function_tree_height;
    }

    static get maxContractStateTreeHeight(): number {
        return WasmConstants.max_contract_state_tree_height;
    }

    static get globalDepositTreeHeight(): number {
        return WasmConstants.global_deposit_tree_height;
    }

    static get globalWithdrawalTreeHeight(): number {
        return WasmConstants.global_withdrawal_tree_height;
    }

    static get globalUserEventTreeHeight(): number {
        return WasmConstants.global_user_event_tree_height;
    }

    static get nativeCurrency(): string {
        return WasmConstants.native_currency;
    }

    static get nativeCurrencyName(): string {
        return WasmConstants.native_currency_name;
    }

    static get nativeCurrencyDecimal(): number {
        return WasmConstants.native_currency_decimal;
    }

    static get registerUserFee(): bigint {
        return WasmConstants.register_user_fee;
    }

    static get deployContractFee(): bigint {
        return WasmConstants.deploy_contract_fee;
    }

    static get gutaFee(): bigint {
        return WasmConstants.guta_fee;
    }

    static get currentNetwork(): string {
        return WasmConstants.current_network;
    }

    static get psyNetworkMagic(): bigint {
        const magic = readWasmNetworkMagic();
        if (magic === undefined) {
            throw new Error("WASM constants unavailable");
        }
        return magic;
    }

    static async loadNetworkMagic(): Promise<bigint> {
        await preloadProver();
        return this.psyNetworkMagic;
    }

    static get configPath(): string {
        return WasmConstants.config_path;
    }

    static get coordinatorRpcUrl(): string {
        return WasmConstants.coordinator_rpc_url;
    }

    static get realmRpcUrls(): string[] {
        return WasmConstants.realm_rpc_urls;
    }
}

export class PsyWasmConfigBuilderProvider {
    static wasmPsyConfigBuilder: WasmPsyConfigBuilder | null = null;
    static wasmPsyConfig: WasmPsyConfig | null = null;

    static initBuilder(): WasmPsyConfigBuilder {
        this.wasmPsyConfigBuilder = new WasmPsyConfigBuilder();
        return this.wasmPsyConfigBuilder;
    }

    static fromJson(json: string): WasmPsyConfigBuilder {
        const builder = new WasmPsyConfigBuilder();
        builder.json(json);
        this.wasmPsyConfigBuilder = builder;
        return builder;
    }

    static setNetwork(network: string): WasmPsyConfigBuilder {
        if (!this.wasmPsyConfigBuilder) this.initBuilder();
        this.wasmPsyConfigBuilder!.network(network);
        return this.wasmPsyConfigBuilder!;
    }

    static build(): WasmPsyConfig {
        if (!this.wasmPsyConfigBuilder)
            throw new PsyError("INVALID_ARGUMENT", "WasmPsyConfigBuilder not initialized");
        this.wasmPsyConfig = this.wasmPsyConfigBuilder.build();
        return this.wasmPsyConfig!;
    }

    static useNetwork(network: string): void {
        if (!this.wasmPsyConfig)
            throw new PsyError("INVALID_ARGUMENT", "WasmPsyConfig not built yet. Call build() first.");
        this.wasmPsyConfig.useNetwork(network);
    }

    static getCurrentNetwork(): string {
        if (!this.wasmPsyConfig)
            throw new PsyError("INVALID_ARGUMENT", "WasmPsyConfig not built yet. Call build() first.");
        return this.wasmPsyConfig.getCurrentNetwork();
    }

    static listNetworks(): string[] {
        if (!this.wasmPsyConfig)
            throw new PsyError("INVALID_ARGUMENT", "WasmPsyConfig not built yet. Call build() first.");
        return this.wasmPsyConfig.listNetworks();
    }

    static getNetworkJson(network: string): string {
        if (!this.wasmPsyConfig)
            throw new PsyError("INVALID_ARGUMENT", "WasmPsyConfig not built yet. Call build() first.");
        return this.wasmPsyConfig.getNetworkJson(network);
    }
}
