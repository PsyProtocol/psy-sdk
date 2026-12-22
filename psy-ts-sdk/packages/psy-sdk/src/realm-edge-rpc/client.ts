import { PsyError } from "../core/errors";
import { createProviders, readMethods, requireProvider } from "../rpc/routing";
import { IRealmEdgeRpcProvider, RealmEdgeRPCCommand } from "./types";
import { QHashOut, MerkleProofCore, Felt } from "../core";
import { Provider, RpcConfig, ClientConfig } from "../rpc/provider";
import {
    ProofWithPublicInputs,
    PsyCheckpointGlobalStateRoots,
    PsyCheckpointLeaf,
    PsyBlockState,
    PsyUserLeaf,
    SubmitUserEndCapNonProofInput,
} from "../types";

/**
 * Enhanced RealmEdgeRpcProvider with caching, retry logic, and multi-provider support
 */
export class RealmEdgeRpcProvider extends Provider implements IRealmEdgeRpcProvider {
    private readonly readOnlyMethods = readMethods(RealmEdgeRPCCommand, RealmEdgeRPCCommand.CheckUserIdInRealm);

    protected getReadOnlyMethods(): Set<string> {
        return this.readOnlyMethods;
    }

    protected getHealthCheckMethod(): string {
        return RealmEdgeRPCCommand.GetLatestCheckpointTreeRoot;
    }

    // ========== RPC Interface Methods ==========

    async checkUserIdInRealm(userId: Felt): Promise<boolean> {
        return this.rpc(RealmEdgeRPCCommand.CheckUserIdInRealm, [userId]);
    }

    async submitUserEndCap(userEcInput: SubmitUserEndCapNonProofInput, proof: ProofWithPublicInputs): Promise<string> {
        return this.rpc(RealmEdgeRPCCommand.SubmitUserEndCap, [userEcInput, proof]);
    }

    async getCheckpointLeafData(checkpointId: Felt): Promise<PsyCheckpointLeaf> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointLeafData, [checkpointId]);
    }

    async getCheckpointLeafDataF(checkpointId: Felt): Promise<PsyCheckpointLeaf> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointLeafDataF, [checkpointId]);
    }

    async getLatestBlockState(signal?: AbortSignal): Promise<PsyBlockState> {
        return this.rpc(RealmEdgeRPCCommand.GetLatestBlockState, [], undefined, undefined, undefined, signal);
    }

    async getBlockState(checkpointId: Felt): Promise<PsyBlockState> {
        return this.rpc(RealmEdgeRPCCommand.GetBlockState, [checkpointId]);
    }

    async getBlockStateF(checkpointId: Felt): Promise<PsyBlockState> {
        return this.rpc(RealmEdgeRPCCommand.GetBlockStateF, [checkpointId]);
    }

    async getUserRegistrationTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserRegistrationTreeRoot, [checkpointId]);
    }

    async getLatestCheckpointTreeRoot(): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetLatestCheckpointTreeRoot, []);
    }

    async getCheckpointTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointTreeRoot, [checkpointId]);
    }

    async getCheckpointTreeRootF(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointTreeRootF, [checkpointId]);
    }

    async getCheckpointTreeLeafHash(checkpointId: Felt, leafCheckpointId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointTreeLeafHash, [checkpointId, leafCheckpointId]);
    }

    async getCheckpointTreeLeafHashF(checkpointId: Felt, leafCheckpointId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointTreeLeafHashF, [checkpointId, leafCheckpointId]);
    }

    async getCheckpointTreeMerkleProof(checkpointId: Felt, leafCheckpointId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointTreeMerkleProof, [checkpointId, leafCheckpointId]);
    }

    async getCheckpointTreeMerkleProofF(
        checkpointId: Felt,
        leafCheckpointId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointTreeMerkleProofF, [checkpointId, leafCheckpointId]);
    }

    async getCheckpointGlobalStateRoots(checkpointId: Felt): Promise<PsyCheckpointGlobalStateRoots> {
        return this.rpc(RealmEdgeRPCCommand.GetCheckpointGlobalStateRoots, [checkpointId]);
    }

    async getUserLeafData(checkpointId: Felt, userId: Felt, signal?: AbortSignal): Promise<PsyUserLeaf> {
        return this.rpc(RealmEdgeRPCCommand.GetUserLeafData, [checkpointId, userId], undefined, undefined, undefined, signal);
    }

    async getUserLeafDataF(checkpointId: Felt, userId: Felt): Promise<PsyUserLeaf> {
        return this.rpc(RealmEdgeRPCCommand.GetUserLeafDataF, [checkpointId, userId]);
    }

    async getUserContractStateTreeRoot(checkpointId: Felt, userId: Felt, contractId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractStateTreeRoot, [checkpointId, userId, contractId]);
    }

    async getUserContractStateTreeRootF(checkpointId: Felt, userId: Felt, contractId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractStateTreeRootF, [checkpointId, userId, contractId]);
    }

    async getUserContractStateTreeLeafHash(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt,
        leafId: Felt
    ): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractStateTreeLeafHash, [
            checkpointId,
            userId,
            contractId,
            leafId,
        ]);
    }

    async getUserContractStateTreeLeafHashF(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt,
        leafId: Felt
    ): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractStateTreeLeafHashF, [
            checkpointId,
            userId,
            contractId,
            leafId,
        ]);
    }

    async getSlotValue(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt,
        slot: Felt
    ): Promise<Felt> {
        const slotValues = await this.getSlotValues(checkpointId, userId, contractId, [slot]);
        return slotValues[0];
    }

    async getSlotValues(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt,
        slots: Felt[]
    ): Promise<Felt[]> {
        // One leaf contains four 64-bit words. Keep the lookup local to this snapshot.
        const leaves = new Map<bigint, QHashOut>();
        const slotValues: Felt[] = [];
        for (const slot of slots) {
            const index = BigInt(slot);
            const leaf = index / 4n;
            let slotHash = leaves.get(leaf);
            if (slotHash === undefined) {
                slotHash = await this.getUserContractStateTreeLeafHash(checkpointId, userId, contractId, leaf);
                if (typeof slotHash !== "string" || !/^[a-f0-9]{64}$/i.test(slotHash)) throw new PsyError("BAD_DATA", "Expected a 64-character storage leaf");
                leaves.set(leaf, slotHash);
            }
            const start = Number(3n - index % 4n) * 16;
            const word = BigInt("0x" + slotHash.slice(start, start + 16));
            slotValues.push(word <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(word) : word);
        }
        return slotValues;
    }

    async getUserContractStateTreeMerkleProof(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt,
        leafId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractStateTreeMerkleProof, [
            checkpointId,
            userId,
            contractId,
            leafId,
        ]);
    }

    async getUserContractStateTreeMerkleProofF(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt,
        leafId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractStateTreeMerkleProofF, [
            checkpointId,
            userId,
            contractId,
            leafId,
        ]);
    }

    async getUserContractTreeRoot(checkpointId: Felt, userId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractTreeRoot, [checkpointId, userId]);
    }

    async getUserContractTreeRootF(checkpointId: Felt, userId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractTreeRootF, [checkpointId, userId]);
    }

    async getUserContractTreeLeafHash(checkpointId: Felt, userId: Felt, contractId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractTreeLeafHash, [checkpointId, userId, contractId]);
    }

    async getUserContractTreeLeafHashF(checkpointId: Felt, userId: Felt, contractId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractTreeLeafHashF, [checkpointId, userId, contractId]);
    }

    async getUserContractTreeMerkleProof(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractTreeMerkleProof, [checkpointId, userId, contractId]);
    }

    async getUserContractTreeMerkleProofF(
        checkpointId: Felt,
        userId: Felt,
        contractId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserContractTreeMerkleProofF, [checkpointId, userId, contractId]);
    }

    async getUserTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserTreeRoot, [checkpointId]);
    }

    async getUserTreeRootF(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserTreeRootF, [checkpointId]);
    }

    async getUserTreeLeafHash(checkpointId: Felt, userId: Felt, signal?: AbortSignal): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserTreeLeafHash, [checkpointId, userId], undefined, undefined, undefined, signal);
    }

    async getUserTreeLeafHashF(checkpointId: Felt, userId: Felt): Promise<QHashOut> {
        return this.rpc(RealmEdgeRPCCommand.GetUserTreeLeafHashF, [checkpointId, userId]);
    }

    async getUserBottomTreeMerkleProof(
        rootLevel: number,
        checkpointId: Felt,
        userId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserBottomTreeMerkleProof, [rootLevel, checkpointId, userId]);
    }

    async getUserBottomTreeMerkleProofF(
        rootLevel: number,
        checkpointId: Felt,
        userId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserBottomTreeMerkleProofF, [rootLevel, checkpointId, userId]);
    }

    async getUserSubTreeMerkleProof(
        checkpointId: Felt,
        rootLevel: number,
        leafLevel: number,
        leafIndex: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserSubTreeMerkleProof, [checkpointId, rootLevel, leafLevel, leafIndex]);
    }

    async getUserSubTreeMerkleProofF(
        checkpointId: Felt,
        rootLevel: number,
        leafLevel: number,
        leafIndex: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserSubTreeMerkleProofF, [
            checkpointId,
            rootLevel,
            leafLevel,
            leafIndex,
        ]);
    }

    async getUserTreeMerkleProof(checkpointId: Felt, userId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserTreeMerkleProof, [checkpointId, userId]);
    }

    async getUserTreeMerkleProofF(checkpointId: Felt, userId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc(RealmEdgeRPCCommand.GetUserTreeMerkleProofF, [checkpointId, userId]);
    }
}

/** Stateless selection. A missing Realm must never turn into a read from another Realm. */
export class RealmRouter {
    destroy(): void {
        for (const client of this.rpcs.values()) client.destroy();
    }

    readonly rpcs: Map<number, RealmEdgeRpcProvider>;

    constructor(configs: RpcConfig[], public readonly userPerRealm: number, options?: ClientConfig) {
        if (!Number.isSafeInteger(userPerRealm) || userPerRealm <= 0) {
            throw new PsyError("INVALID_ARGUMENT", "users_per_realm must be a positive safe integer");
        }
        this.rpcs = createProviders(configs, RealmEdgeRpcProvider, options);
    }

    getRealmId(userId: Felt): number {
        if (userId < 0 || (typeof userId === "number" && !Number.isSafeInteger(userId))) {
            throw new PsyError("INVALID_ARGUMENT", "Expected a non-negative user ID. Use bigint for large IDs.");
        }
        const id = BigInt(userId) / BigInt(this.userPerRealm);
        if (id > BigInt(Number.MAX_SAFE_INTEGER)) throw new PsyError("INVALID_ARGUMENT", "Realm ID exceeds safe integer range");
        return Number(id);
    }

    getRealmForUser(userId: Felt): IRealmEdgeRpcProvider {
        return requireProvider(this.rpcs, this.getRealmId(userId), "REALM_NOT_FOUND");
    }
}
