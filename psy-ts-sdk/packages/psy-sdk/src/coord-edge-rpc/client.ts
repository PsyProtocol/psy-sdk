import { PsyError } from "../core/errors";
import { createProviders, forwardCommands, readMethods, requireProvider } from "../rpc/routing";
import { CoordinatorEdgeRPCCommand, ICoordinatorEdgeRpcProvider } from "./types";

import { QHashOut, MerkleProofCore, Felt } from "../core";
import { Provider, RpcConfig, ClientConfig } from "../rpc/provider";
import {
    CheckpointSyncInfo,
    ContractCodeDefinition,
    QBCDeployContractV2,
    PsyCheckpointGlobalStateRoots,
    PsyCheckpointLeaf,
    PsyCheckpointSyncInfoCompact,
    PsyContractLeaf,
    PsyUserLeaf,
    PsyBlockState,
    ZKPublicKeyInfo,
} from "../types";

/**
 * Enhanced implementation of the Coordinator Edge RPC Provider with caching, retry logic, and multi-provider support
 */
export class CoordinatorEdgeRpcProvider extends Provider implements ICoordinatorEdgeRpcProvider {
    private readonly readOnlyMethods = readMethods(CoordinatorEdgeRPCCommand, CoordinatorEdgeRPCCommand.LatestCheckpoint);

    protected getReadOnlyMethods(): Set<string> {
        return this.readOnlyMethods;
    }

    protected getHealthCheckMethod(): string {
        return CoordinatorEdgeRPCCommand.GetLatestCheckpointId;
    }

    /**
     * Register a user with their ZK public key
     * @param pubKey The ZK public key info
     * @returns A confirmation message
     */
    async registerUser(pubKey: ZKPublicKeyInfo): Promise<string> {
        return this.rpc<string>(CoordinatorEdgeRPCCommand.RegisterUser, [pubKey]);
    }

    /**
     * Get a user ID from a QHash
     * @param qhash The QHash of the user's public key
     * @returns The user ID
     */
    async getUserId(publicKey: QHashOut): Promise<number> {
        const result = await this.rpc<number[]>(CoordinatorEdgeRPCCommand.GetUserId, { public_key: publicKey, start_user_id: 0, count: 64 });
        if (result.length === 0) {
            throw new PsyError("USER_NOT_REGISTERED", "No user ID found for the given public key");
        }
        return result[0];
    }

    /**
     * Deploy a contract
     * @param contract The contract deployment parameters
     * @returns A confirmation message
     */
    async deployContract(contract: QBCDeployContractV2, signal?: AbortSignal): Promise<string> {
        return this.rpc<string>(CoordinatorEdgeRPCCommand.DeployContract, [contract], "1", "2.0", undefined, signal);
    }

    /**
     * Get the latest checkpoint Id information
     * @returns The latest checkpoint response
     */
    async getLatestCheckpointId(): Promise<number> {
        return this.rpc<number>(CoordinatorEdgeRPCCommand.GetLatestCheckpointId, []);
    }

    /**
     * Build a new block
     * @returns A confirmation message
     */
    async buildBlock(): Promise<string> {
        return this.rpc<string>(CoordinatorEdgeRPCCommand.BuildBlock, []);
    }

    /**
     * Get checkpoint sync information
     * @param checkpointId The checkpoint ID
     * @returns Checkpoint sync information
     */
    async getCheckpointSyncInfo(checkpointId: Felt): Promise<CheckpointSyncInfo> {
        return this.rpc<CheckpointSyncInfo>(CoordinatorEdgeRPCCommand.GetCheckpointSyncInfo, [checkpointId]);
    }

    /**
     * Get contract leaf data at a specific checkpoint
     * @param checkpointId The checkpoint ID the leaf is read from
     * @param contractId The contract ID
     * @returns Contract leaf data
     */
    async getContractLeafData(checkpointId: Felt, contractId: Felt): Promise<PsyContractLeaf> {
        return this.rpc<PsyContractLeaf>(CoordinatorEdgeRPCCommand.GetContractLeafData, [checkpointId, contractId]);
    }

    /**
     * Get contract leaf data at a specific checkpoint with field element
     * @param checkpointId The checkpoint ID the leaf is read from
     * @param contractId The contract ID as a bigint
     * @returns Contract leaf data
     */
    async getContractLeafDataF(checkpointId: Felt, contractId: Felt): Promise<PsyContractLeaf> {
        return this.rpc<PsyContractLeaf>(CoordinatorEdgeRPCCommand.GetContractLeafDataF, [checkpointId, contractId]);
    }

    /**
     * Get checkpoint leaf data
     * @param checkpointId The checkpoint ID
     * @returns Checkpoint leaf data
     */
    async getCheckpointLeafData(checkpointId: Felt): Promise<PsyCheckpointLeaf> {
        return this.rpc<PsyCheckpointLeaf>(CoordinatorEdgeRPCCommand.GetCheckpointLeafData, [checkpointId]);
    }

    /**
     * Get checkpoint leaf data with field element
     * @param checkpointId The checkpoint ID as a bigint
     * @returns Checkpoint leaf data
     */
    async getCheckpointLeafDataF(checkpointId: Felt): Promise<PsyCheckpointLeaf> {
        return this.rpc<PsyCheckpointLeaf>(CoordinatorEdgeRPCCommand.GetCheckpointLeafDataF, [checkpointId]);
    }

    /**
     * Get contract code definition
     * @param contractId The contract ID
     * @returns Contract code definition
     */
    async getContractCodeDefinition(contractId: Felt): Promise<ContractCodeDefinition> {
        return this.rpc<ContractCodeDefinition>(CoordinatorEdgeRPCCommand.GetContractCodeDefinition, [contractId]);
    }

    /**
     * Get contract code definition with field element
     * @param contractId The contract ID as a bigint
     * @returns Contract code definition
     */
    async getContractCodeDefinitionF(contractId: Felt): Promise<ContractCodeDefinition> {
        return this.rpc<ContractCodeDefinition>(CoordinatorEdgeRPCCommand.GetContractCodeDefinitionF, [contractId]);
    }

    /**
     * Get latest block state
     * @returns block state
     */
    async getLatestBlockState(signal?: AbortSignal): Promise<PsyBlockState> {
        return this.rpc<PsyBlockState>(CoordinatorEdgeRPCCommand.GetLatestBlockState, [], "1", "2.0", undefined, signal);
    }

    /**
     * Get block state for a specific checkpoint
     * @param checkpointId The checkpoint ID
     * @returns block state
     */
    async getBlockState(checkpointId: Felt): Promise<PsyBlockState> {
        return this.rpc<PsyBlockState>(CoordinatorEdgeRPCCommand.GetBlockState, [checkpointId]);
    }

    /**
     * Get block state with field element
     * @param checkpointId The checkpoint ID as a bigint
     * @returns block state
     */
    async getBlockStateF(checkpointId: Felt): Promise<PsyBlockState> {
        return this.rpc<PsyBlockState>(CoordinatorEdgeRPCCommand.GetBlockStateF, [checkpointId]);
    }

    // User Registration Tree methods
    async getUserRegistrationTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserRegistrationTreeRoot, [checkpointId]);
    }

    async getUserRegistrationTreeRootF(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserRegistrationTreeRootF, [checkpointId]);
    }

    async getUserRegistrationTreeLeafHash(checkpointId: Felt, leafIndex: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserRegistrationTreeLeafHash, {
            checkpoint_id: checkpointId,
            leaf_index: leafIndex,
        });
    }

    async getUserRegistrationTreeLeafHashF(checkpointId: Felt, leafIndex: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserRegistrationTreeLeafHashF, {
            checkpoint_id: checkpointId,
            leaf_index: leafIndex,
        });
    }

    async getUserRegistrationTreeMerkleProof(checkpointId: Felt, leafIndex: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetUserRegistrationTreeMerkleProof, {
            checkpoint_id: checkpointId,
            leaf_index: leafIndex,
        });
    }

    async getUserRegistrationTreeMerkleProofF(checkpointId: Felt, leafIndex: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetUserRegistrationTreeMerkleProofF, {
            checkpoint_id: checkpointId,
            leaf_index: leafIndex,
        });
    }

    // User Tree methods
    async getUserTreeRoot(checkpointId: number): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserTreeRoot, [checkpointId]);
    }

    async getUserTreeRootF(checkpointId: bigint): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserTreeRootF, [checkpointId]);
    }

    async getUserSubTreeMerkleProof(
        checkpointId: number,
        rootLevel: number,
        leafLevel: number,
        leafIndex: number
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetUserSubTreeMerkleProof, {
            checkpoint_id: checkpointId,
            root_level: rootLevel,
            leaf_level: leafLevel,
            leaf_index: leafIndex,
        });
    }

    async getUserTopTreeMerkleProof(
        checkpointId: number,
        leafLevel: number,
        leafIndex: number
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetUserTopTreeMerkleProof, [
            checkpointId,
            leafLevel,
            leafIndex,
        ]);
    }

    async getUserTopTreeCapRoot(checkpointId: number, capLevel: number, capIndex: number): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserTopTreeCapRoot, [checkpointId, capLevel, capIndex]);
    }

    async getUserLatestTopTreeCapRoot(capLevel: number, capIndex: number): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetUserLatestTopTreeCapRoot, [capLevel, capIndex]);
    }

    // Contract Function Tree methods
    async getContractFunctionTreeRoot(checkpointId: number, contractId: number): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractFunctionTreeRoot, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
        });
    }

    async getContractFunctionTreeRootF(checkpointId: bigint, contractId: bigint): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractFunctionTreeRootF, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
        });
    }

    async getContractFunctionTreeLeafHash(
        checkpointId: number,
        contractId: number,
        functionId: number
    ): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractFunctionTreeLeafHash, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
            function_id: functionId,
        });
    }

    async getContractFunctionTreeLeafHashF(
        checkpointId: bigint,
        contractId: bigint,
        functionId: bigint
    ): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractFunctionTreeLeafHashF, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
            function_id: functionId,
        });
    }

    async getContractFunctionTreeMerkleProof(
        checkpointId: number,
        contractId: number,
        functionId: number
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetContractFunctionTreeMerkleProof, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
            function_id: functionId,
        });
    }

    async getContractFunctionTreeMerkleProofF(
        checkpointId: bigint,
        contractId: bigint,
        functionId: bigint
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetContractFunctionTreeMerkleProofF, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
            function_id: functionId,
        });
    }

    // Contract Tree methods
    async getContractTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractTreeRoot, [checkpointId]);
    }

    async getContractTreeRootF(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractTreeRootF, [checkpointId]);
    }

    async getContractTreeLeafHash(checkpointId: Felt, contractId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractTreeLeafHash, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
        });
    }

    async getContractTreeLeafHashF(checkpointId: Felt, contractId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetContractTreeLeafHashF, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
        });
    }

    async getContractTreeMerkleProof(checkpointId: Felt, contractId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetContractTreeMerkleProof, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
        });
    }

    async getContractTreeMerkleProofF(checkpointId: Felt, contractId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetContractTreeMerkleProofF, {
            checkpoint_id: checkpointId,
            contract_id: contractId,
        });
    }

    // Deposit Tree methods
    async getDepositTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetDepositTreeRoot, [checkpointId]);
    }

    async getDepositTreeRootF(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetDepositTreeRootF, [checkpointId]);
    }

    async getDepositTreeLeafHash(checkpointId: Felt, depositId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetDepositTreeLeafHash, {
            checkpoint_id: checkpointId,
            deposit_id: depositId,
        });
    }

    async getDepositTreeLeafHashF(checkpointId: Felt, depositId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetDepositTreeLeafHashF, {
            checkpoint_id: checkpointId,
            deposit_id: depositId,
        });
    }

    async getDepositTreeMerkleProof(checkpointId: Felt, depositId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetDepositTreeMerkleProof, {
            checkpoint_id: checkpointId,
            deposit_id: depositId,
        });
    }

    async getDepositTreeMerkleProofF(checkpointId: Felt, depositId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetDepositTreeMerkleProofF, {
            checkpoint_id: checkpointId,
            deposit_id: depositId,
        });
    }

    // Withdrawal Tree methods
    async getWithdrawalTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetWithdrawalTreeRoot, [checkpointId]);
    }

    async getWithdrawalTreeRootF(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetWithdrawalTreeRootF, [checkpointId]);
    }

    async getWithdrawalTreeLeafHash(checkpointId: Felt, withdrawalId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetWithdrawalTreeLeafHash, {
            checkpoint_id: checkpointId,
            withdrawal_id: withdrawalId,
        });
    }

    async getWithdrawalTreeLeafHashF(checkpointId: Felt, withdrawalId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetWithdrawalTreeLeafHashF, {
            checkpoint_id: checkpointId,
            withdrawal_id: withdrawalId,
        });
    }

    async getWithdrawalTreeMerkleProof(checkpointId: Felt, withdrawalId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetWithdrawalTreeMerkleProof, {
            checkpoint_id: checkpointId,
            withdrawal_id: withdrawalId,
        });
    }

    async getWithdrawalTreeMerkleProofF(checkpointId: Felt, withdrawalId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetWithdrawalTreeMerkleProofF, {
            checkpoint_id: checkpointId,
            withdrawal_id: withdrawalId,
        });
    }

    // Checkpoint Tree methods
    async getLatestCheckpointTreeRoot(): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetLatestCheckpointTreeRoot, []);
    }

    async getCheckpointTreeRoot(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetCheckpointTreeRoot, [checkpointId]);
    }

    async getCheckpointTreeRootF(checkpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetCheckpointTreeRootF, [checkpointId]);
    }

    async getCheckpointTreeLeafHash(checkpointId: Felt, leafCheckpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetCheckpointTreeLeafHash, {
            checkpoint_id: checkpointId,
            leaf_checkpoint_id: leafCheckpointId,
        });
    }

    async getCheckpointTreeLeafHashF(checkpointId: Felt, leafCheckpointId: Felt): Promise<QHashOut> {
        return this.rpc<QHashOut>(CoordinatorEdgeRPCCommand.GetCheckpointTreeLeafHashF, {
            checkpoint_id: checkpointId,
            leaf_checkpoint_id: leafCheckpointId,
        });
    }

    async getCheckpointTreeMerkleProof(checkpointId: Felt, leafCheckpointId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetCheckpointTreeMerkleProof, {
            checkpoint_id: checkpointId,
            leaf_checkpoint_id: leafCheckpointId,
        });
    }

    async getCheckpointTreeMerkleProofF(
        checkpointId: Felt,
        leafCheckpointId: Felt
    ): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetCheckpointTreeMerkleProofF, {
            checkpoint_id: checkpointId,
            leaf_checkpoint_id: leafCheckpointId,
        });
    }

    // Global state and checkpoint info methods
    async getCheckpointGlobalStateRoots(checkpointId: Felt): Promise<PsyCheckpointGlobalStateRoots> {
        return this.rpc<PsyCheckpointGlobalStateRoots>(CoordinatorEdgeRPCCommand.GetCheckpointGlobalStateRoots, [
            checkpointId,
        ]);
    }

    async getCheckpointSyncInfoCompact(checkpointId: Felt): Promise<PsyCheckpointSyncInfoCompact> {
        return this.rpc<PsyCheckpointSyncInfoCompact>(
            CoordinatorEdgeRPCCommand.GetCheckpointSyncInfoCompact,
            checkpointId
        );
    }

    async latestCheckpoint(): Promise<number> {
        return this.rpc<number>(CoordinatorEdgeRPCCommand.LatestCheckpoint, []);
    }

    // User data methods
    async getUserLeafData(checkpointId: Felt, userId: Felt): Promise<PsyUserLeaf> {
        return this.rpc<PsyUserLeaf>(CoordinatorEdgeRPCCommand.GetUserLeafData, {
            checkpoint_id: checkpointId,
            user_id: userId,
        });
    }

    async getUserTreeMerkleProof(checkpointId: Felt, userId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetUserTreeMerkleProof, {
            checkpoint_id: checkpointId,
            user_id: userId,
        });
    }

    async getUserTreeMerkleProofF(checkpointId: Felt, userId: Felt): Promise<MerkleProofCore<QHashOut>> {
        return this.rpc<MerkleProofCore<QHashOut>>(CoordinatorEdgeRPCCommand.GetUserTreeMerkleProofF, {
            checkpoint_id: checkpointId,
            user_id: userId,
        });
    }
}
export class MultiCoordinatorRpcProvider implements ICoordinatorEdgeRpcProvider {
    destroy(): void {
        for (const client of this.rpcs.values()) client.destroy();
    }

    readonly rpcs: Map<number, CoordinatorEdgeRpcProvider>;
    constructor(coordinatorRpcConfigs: RpcConfig[], options?: ClientConfig) {
        this.rpcs = createProviders(coordinatorRpcConfigs, CoordinatorEdgeRpcProvider, options);
    }

    getCurrentCoordinatorId(): number {
        return this.rpcs.has(0) ? 0 : this.rpcs.keys().next().value ?? 0;
    }
}

export interface MultiCoordinatorRpcProvider extends ICoordinatorEdgeRpcProvider {}

forwardCommands<MultiCoordinatorRpcProvider, ICoordinatorEdgeRpcProvider>(
    MultiCoordinatorRpcProvider.prototype,
    CoordinatorEdgeRPCCommand,
    router => requireProvider(router.rpcs, router.getCurrentCoordinatorId())
);
