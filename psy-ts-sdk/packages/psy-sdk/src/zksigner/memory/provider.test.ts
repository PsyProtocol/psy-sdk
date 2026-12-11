import { describe, expect, it, jest } from "@jest/globals";

import { IPsyUserProverProvider, SignType } from "../../local-prover-rpc";
import { NetworkId } from "../../action";
import { PsyMemoryTransactionSignerProvider } from "./provider";

// Canonical node-side measured fingerprints (psy_prover::wallet::memory_wallet)
// in QHashOut string form — limbs reversed, each as 16-hex big-endian — for
// stage magic 0x1337CF514544CF69 (localhost/testnet); measured node-side via
// psy_user_cli get-user-end-cap-common-data.
const ETH_PERSONAL_FINGERPRINT = "dbad9d82e40f9a0ebec19a85be21a74fd923b322eeb8ef18db2a23708ffd8ba6";
const SECP256K1_FINGERPRINT = "5c9480c59aadc09433759e47b72037c8bebc4e88c57bdc5bb788e89582ed13d2";
const ZK_FINGERPRINT = "f741eb9792c88ac9914f550fccdde794ccf30ab2bfc7fd31dcf5d37dfb1356b7";

jest.mock("../../local-web-prover/init", () => ({ initWasmSync: jest.fn() }));
jest.mock("../../local-web-prover/psy_prover", () => ({
    getSignatureCircuits: () => {
        const group = (fingerprint: string) => ({ defaultVersion: 1, versions: [{ version: 1, fingerprint }] });
        return JSON.stringify({
            ZKSign: group(ZK_FINGERPRINT),
            SECP256K1Sign: group(SECP256K1_FINGERPRINT),
            EthPersonalSECP256K1Sign: group(ETH_PERSONAL_FINGERPRINT),
        });
    },
}), { virtual: true });

const networkId: NetworkId = "testnet";

/**
 * Recording prover stub: only `addUser` is exercised by the held-key path
 * (PsyMemoryTransactionSigner.create -> proverProvider.addUser). Capturing its
 * positional arguments lets us assert the exact (privateKey, signType,
 * fingerprint) triple the memory provider forwards, without running the prover.
 */
function recordingProvider(): { provider: IPsyUserProverProvider; addUser: jest.Mock } {
    const addUser = jest.fn(async () => "pk-hash-stub");
    const provider = { addUser } as unknown as IPsyUserProverProvider;
    return { provider, addUser };
}

describe("PsyMemoryTransactionSignerProvider held-key fingerprint mapping", () => {
    it("uses an explicit version and rejects unsupported versions and mismatched fingerprints before proving", async () => {
        const { provider, addUser } = recordingProvider();
        const signerProvider = new PsyMemoryTransactionSignerProvider(provider, networkId);
        await signerProvider.importPrivateKey("key", SignType.ZKSign, 1);
        expect(addUser).toHaveBeenCalledWith(expect.any(String), SignType.ZKSign, ZK_FINGERPRINT);
        await expect(signerProvider.addRandomPrivateKey(SignType.ZKSign, 2)).rejects.toThrow("Unsupported signing circuit");
        await expect(signerProvider.importPrivateKey("key", SignType.ZKSign, SECP256K1_FINGERPRINT)).rejects.toThrow("Unsupported signing fingerprint");
        expect(addUser).toHaveBeenCalledTimes(1);
    });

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
