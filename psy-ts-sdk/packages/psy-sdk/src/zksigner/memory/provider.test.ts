import { describe, expect, it, jest } from "@jest/globals";

import { IPsyUserProverProvider, SignType } from "../../local-prover-rpc";
import { NetworkId } from "../../action";
import { PsyMemoryTransactionSignerProvider } from "./provider";

// Canonical node-side measured fingerprints (psy_prover::wallet::memory_wallet)
// in QHashOut string form — limbs reversed, each as 16-hex big-endian — for
// stage magic 0x1337CF514544CF69 (localhost/testnet); measured node-side via
// psy_user_cli get-user-end-cap-common-data.
const ETH_PERSONAL_FINGERPRINT = "c724789e84ef5974c671b4427307528be877562d780255d86531f9fefff62c66";
const SECP256K1_FINGERPRINT = "f9cb9e69d9f7b5eed6fc1afa1b88ac25f6b34df300174d94948e07e46ae19cd6";
const ZK_FINGERPRINT = "f741eb9792c88ac9914f550fccdde794ccf30ab2bfc7fd31dcf5d37dfb1356b7";

const networkId: NetworkId = "testnet";

/**
 * Recording prover stub: only `addUser` is exercised by the held-key path
 * (PsyMemoryTransactionSigner.create -> proverProvider.addUser). Capturing its
 * positional arguments lets us assert the exact (privateKey, signType,
 * fingerprint) triple the memory provider forwards, without touching WASM.
 */
function recordingProvider(): { provider: IPsyUserProverProvider; addUser: jest.Mock } {
    const addUser = jest.fn(async () => "pk-hash-stub");
    const provider = { addUser } as unknown as IPsyUserProverProvider;
    return { provider, addUser };
}

describe("PsyMemoryTransactionSignerProvider held-key fingerprint mapping", () => {
    it("maps eth-personal-secp256k1 to the canonical eth_personal_secp256k1 fingerprint", async () => {
        const { provider, addUser } = recordingProvider();
        const signerProvider = new PsyMemoryTransactionSignerProvider(provider, networkId);

        await signerProvider.addRandomPrivateKey(SignType.EthPersonalSECP256K1Sign);

        expect(addUser).toHaveBeenCalledTimes(1);
        expect(addUser).toHaveBeenCalledWith(expect.any(String), SignType.EthPersonalSECP256K1Sign, ETH_PERSONAL_FINGERPRINT);
    });

    it("maps the classic secp256k1 held key to the current node fingerprint", async () => {
        const { provider, addUser } = recordingProvider();
        const signerProvider = new PsyMemoryTransactionSignerProvider(provider, networkId);

        await signerProvider.addRandomPrivateKey(SignType.SECP256K1Sign);

        expect(addUser).toHaveBeenCalledWith(expect.any(String), SignType.SECP256K1Sign, SECP256K1_FINGERPRINT);
    });

    it("maps the zk held key to the current node fingerprint", async () => {
        const { provider, addUser } = recordingProvider();
        const signerProvider = new PsyMemoryTransactionSignerProvider(provider, networkId);

        await signerProvider.addRandomPrivateKey(SignType.ZKSign);

        expect(addUser).toHaveBeenCalledWith(expect.any(String), SignType.ZKSign, ZK_FINGERPRINT);
    });
});
