import { preloadProver } from "./init";
import { readAsset as readAssetJson } from "./psy_prover";
import { readAsset } from "./assets";

jest.mock("./init", () => ({ preloadProver: jest.fn(async () => undefined) }));
jest.mock("./psy_prover", () => ({ readAsset: jest.fn() }));

const config = { magic: "0x1337CF514544CF69" } as never;
const checkpointTreeRoot = "11".repeat(32);

beforeEach(() => jest.clearAllMocks());

test("an asset is requested by exact ID and height and its routes are readable", async () => {
    jest.mocked(readAssetJson).mockResolvedValue(
        `{"checkpoint_id":500001,"asset_id":1671,"policy":{"multisig_id":1,"is_paused":false,"withdrawal_limit":18446744073709551615},` +
        `"routes":[{"chain_index":2,"is_enabled":true,"l1_address":[1,255,${Array(18).fill(0).join(",")}]}]}`
    );
    for (const id of [0, 16, 255, 256n, 1671, 0xffffff]) {
        await readAsset(config, { checkpointId: 500001n, checkpointTreeRoot, assetId: id, chainIndexes: [0, 255] });
        expect(jest.mocked(readAssetJson).mock.lastCall?.[1]).toBe(
            `{"checkpoint_id":500001,"checkpoint_tree_root":"${checkpointTreeRoot}","asset_id":${id},"chain_indexes":[0,255]}`
        );
    }
    const asset = await readAsset(config, { checkpointId: 500001, checkpointTreeRoot, assetId: 1671 });
    expect(asset.policy.withdrawal_limit).toBe(18446744073709551615n);
    expect(asset.routes[0].l1_address).toBe("0x01ff" + "00".repeat(18));
});

test("IDs that would be truncated or rounded are refused before the WASM call", async () => {
    const request = { checkpointId: 500001, checkpointTreeRoot, assetId: 4 };
    for (const wrong of [
        { assetId: 2 ** 24 }, { assetId: 2n ** 32n + 4n }, { assetId: 4.5 }, { assetId: -1 }, { assetId: NaN },
        { chainIndexes: [256] }, { checkpointId: 2 ** 53 }, { checkpointId: 1n << 64n },
    ]) {
        await expect(readAsset(config, { ...request, ...wrong })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    }
    expect(preloadProver).not.toHaveBeenCalled();
    expect(readAssetJson).not.toHaveBeenCalled();
});

test("values that are not numbers are refused instead of becoming asset 0 or 1", async () => {
    const request = { checkpointId: 500001, checkpointTreeRoot, assetId: 4 };
    for (const wrong of ["", " ", [], true, "0x10", "4", "abc", null, undefined] as never[]) {
        for (const field of [{ assetId: wrong }, { checkpointId: wrong }, { chainIndexes: [wrong] }]) {
            await expect(readAsset(config, { ...request, ...field })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
        }
    }
    expect(readAssetJson).not.toHaveBeenCalled();
});

test("a refused proof or registry is reported with its reason", async () => {
    const reason = "ProtocolConfig has no asset registry entry at checkpoint 411171";
    jest.mocked(readAssetJson).mockRejectedValue(new Error(reason));
    await expect(readAsset(config, { checkpointId: 411171, checkpointTreeRoot, assetId: 6 }))
        .rejects.toMatchObject({ code: "BAD_DATA", message: reason });
});
