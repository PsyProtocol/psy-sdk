import { Felt } from "../core";
import { NetworkId } from "../action";

interface ICorePsyUserInfo {
    networkId: NetworkId;
    l2NetworkMagic: bigint;
    userId: Felt;
    publicKeyHex: string;
}

interface IPsyCompleteUserInfo extends ICorePsyUserInfo {
    nonce: string;
    balance: Felt;
}

export type { ICorePsyUserInfo, IPsyCompleteUserInfo };
