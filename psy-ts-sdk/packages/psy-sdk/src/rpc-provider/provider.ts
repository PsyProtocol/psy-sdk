import { MultiCoordinatorRpcProvider } from "../coord-edge-rpc";
import { Felt } from "../core";
import { RpcConfig } from "../provider";
import { MultiRealmRpcProvider } from "../realm-edge-rpc";

export class RpcProvider {
  coordinatorRpcProvider: MultiCoordinatorRpcProvider;
  realmRpcProvider: MultiRealmRpcProvider;
  constructor(coordinatorConfig: RpcConfig[], realmConfig: RpcConfig[], userPerRealm: number) {
    this.coordinatorRpcProvider = new MultiCoordinatorRpcProvider(coordinatorConfig);
    this.realmRpcProvider = new MultiRealmRpcProvider(realmConfig, userPerRealm);
  }

  setUserId(userId: number) {
    this.realmRpcProvider.setUserId(userId);
  }

  async getLastClaimCheckpointId(checkpointId: Felt, userId: Felt): Promise<Felt> {
    return BigInt(await this.realmRpcProvider.getRpcProviderByUserId(userId).getSlotValue(checkpointId, userId, 0, 1n));
  }

  async getPsyBalance(checkpointId: Felt, userId: Felt): Promise<Felt> {
    return BigInt(await this.realmRpcProvider.getRpcProviderByUserId(userId).getSlotValue(checkpointId, userId, 0, 0n));
  }

  async checkTxIsConfirmed(checkpointId: Felt, pkHash: string, txHash: string): Promise<boolean> {
    const userId = await this.coordinatorRpcProvider.getUserId(pkHash);
    if (!userId) {
      console.warn("checkTxIsConfirmed failed, userId is undefined, pkHash: " + pkHash);
      throw new Error("checkTxIsConfirmed failed, userId is undefined");
    }
    const userLeafHash = await this.realmRpcProvider.getRpcProviderByUserId(userId).getUserTreeLeafHash(checkpointId, userId);
    if (!userLeafHash || userLeafHash.length != 64) {
      console.warn("checkTxIsConfirmed failed, userLeafHash.length != 64, userLeafHash: " + userLeafHash);
      throw new Error("checkTxIsConfirmed failed, userLeafHash.length != 64");
    }
    return userLeafHash == txHash;
  }

  async getClaimAmount(checkpointId: Felt, userId: Felt, claimUserId: Felt): Promise<Felt> {

    const contractId = 0;
    const senderTotalSentIndex = 3n + BigInt(userId) * 2n;
    const amountClaimedIndex = 3n + BigInt(claimUserId) * 2n + 1n;
    // Use the same validated, exact slot decoder for balances and claim reads.
    const userTotalSent = BigInt(await this.realmRpcProvider.getRpcProviderByUserId(claimUserId)
      .getSlotValue(checkpointId, claimUserId, contractId, senderTotalSentIndex));
    const amountClaimed = BigInt(await this.realmRpcProvider.getRpcProviderByUserId(userId)
      .getSlotValue(checkpointId, userId, contractId, amountClaimedIndex));

    if (amountClaimed > userTotalSent) {
      throw new Error(`amount claimed ${amountClaimed} is greater than user total sent ${userTotalSent}`);
    }

    return userTotalSent - amountClaimed;
  }
}
