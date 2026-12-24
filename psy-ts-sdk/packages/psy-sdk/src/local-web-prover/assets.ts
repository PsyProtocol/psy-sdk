import type { PsyNetworkConfig } from "../config";
import type { Felt, QHashOut } from "../core";
import { PsyError } from "../core/errors";
import { PsyJSON } from "../utils/json";
import { preloadProver } from "./init";
import { readAsset as readAssetJson } from "./psy_prover";

export interface ReadAssetRequest {
    checkpointId: Felt;
    /** Must come from the caller's own trusted source, not from the RPC in `config`. */
    checkpointTreeRoot: QHashOut;
    assetId: Felt;
    chainIndexes?: number[];
}

/** One governance asset at `checkpoint_id`, verified up to the requested checkpoint tree root. */
export interface AssetRead {
    checkpoint_id: Felt;
    asset_id: number;
    registry: {
        psy: number;
        usdt: number;
        eth: { asset_id: number; contract_leaf_hash: QHashOut } | null;
        /** Contract that can never be an asset on this network. */
        disabled: number | null;
    };
    contract_leaf: {
        deployer: Felt;
        function_tree_root: QHashOut;
        code_root: QHashOut;
        state_tree_height: number;
        state_layout_root: QHashOut;
        state_layout_field_count: number;
        state_layout_slot_count: number;
        update_nonce: number;
    };
    policy: { multisig_id: number; is_paused: boolean; withdrawal_limit: Felt };
    routes: Array<{ chain_index: number; is_enabled: boolean; l1_address: string }>;
}

function integer(name: string, value: Felt, limit: bigint): bigint {
    // BigInt() alone reads "" as 0 and true as 1.
    if (typeof value !== "bigint" && !Number.isSafeInteger(value)) {
        throw new PsyError("INVALID_ARGUMENT", `${name} ${String(value)} is not an exact integer`);
    }
    const exact = BigInt(value);
    if (exact < 0n || exact >= limit) throw new PsyError("INVALID_ARGUMENT", `${name} ${value} is out of range`);
    return exact;
}

/**
 * Reads the asset registry entry, policy and routes of one asset at a checkpoint, without a
 * wallet session. Fails for unregistered and disabled contracts, and at checkpoints before the
 * network had an asset registry.
 */
export async function readAsset(config: PsyNetworkConfig, request: ReadAssetRequest): Promise<AssetRead> {
    const json = PsyJSON.stringify({
        checkpoint_id: integer("checkpointId", request.checkpointId, 1n << 64n),
        checkpoint_tree_root: request.checkpointTreeRoot,
        asset_id: integer("assetId", request.assetId, 1n << 24n),
        chain_indexes: (request.chainIndexes ?? []).map(index => integer("chainIndex", index, 256n)),
    });
    const configJson = PsyJSON.stringify(config);
    await preloadProver();
    let result: string;
    try {
        result = await readAssetJson(configJson, json);
    } catch (cause) {
        throw new PsyError("BAD_DATA", cause instanceof Error ? cause.message : "Asset read failed", cause);
    }
    const asset = PsyJSON.parse(result);
    for (const route of asset.routes) {
        route.l1_address = `0x${route.l1_address.map((byte: number) => byte.toString(16).padStart(2, "0")).join("")}`;
    }
    return asset;
}
