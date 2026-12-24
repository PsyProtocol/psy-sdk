//! Asset registry reads and contract ID bounds at the JavaScript boundary.

use plonky2::field::goldilocks_field::GoldilocksField;
use psy_common::{args::ContractCallArgs, data::qhashout::QHashOut};
use psy_provider::provider::RpcProvider;
use psy_vm::protocol_config::{VerifiedAsset, MAX_ASSET_ID};
use serde::Deserialize;

use crate::rpc_config_identity::parse_and_verify_rpc_config;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadAssetRequest {
    checkpoint_id: u64,
    /// From the caller's own trusted source, not from the RPC that serves the proof.
    checkpoint_tree_root: QHashOut<GoldilocksField>,
    asset_id: u32,
    chain_indexes: Vec<u8>,
}

pub(crate) async fn read_asset(rpc_config_json: &str, request_json: &str) -> Result<VerifiedAsset, String> {
    let request: ReadAssetRequest = serde_json::from_str(request_json).map_err(|e| format!("invalid asset request: {e}"))?;
    ensure_contract_id(request.asset_id.into())?;
    let config = parse_and_verify_rpc_config(rpc_config_json).map_err(|e| e.to_string())?;
    let provider = RpcProvider::new_with_config(&config).map_err(|e| e.to_string())?;
    let proof = provider
        .get_asset_proof(request.checkpoint_id, request.asset_id, &request.chain_indexes)
        .await
        .map_err(|e| e.to_string())?;
    proof
        .verify(request.checkpoint_id, request.checkpoint_tree_root, request.asset_id)
        .map_err(|e| e.to_string())
}

/// The node narrows contract IDs to u32, so a larger value would name another contract.
fn ensure_contract_id(contract_id: u64) -> Result<(), String> {
    if contract_id < MAX_ASSET_ID.into() {
        Ok(())
    } else {
        Err(format!("contract ID {contract_id} is out of range"))
    }
}

pub(crate) fn parse_contract_id(value: &str) -> Result<u64, String> {
    let contract_id = value.parse().map_err(|e| format!("invalid contract ID '{value}': {e}"))?;
    ensure_contract_id(contract_id)?;
    Ok(contract_id)
}

pub(crate) fn ensure_call_contract_ids(calls: &[ContractCallArgs]) -> Result<(), String> {
    calls.iter().try_for_each(|call| ensure_contract_id(call.contract_id))
}

/// `words` is the big-endian bytes32 form used by deposits.
pub(crate) fn ensure_contract_id_words(words: &[u32; 8]) -> Result<(), String> {
    if words[..7] != [0; 7] {
        return Err(format!("contract ID words {words:?} are out of range"));
    }
    ensure_contract_id(words[7].into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACCEPTED: [u32; 7] = [0, 4, 16, 255, 256, 1671, 0xff_ffff];
    const REFUSED: [u64; 4] = [1 << 24, (1 << 32) + 4, (1 << 40) + 1671, u64::MAX];

    fn call(contract_id: u64) -> ContractCallArgs {
        ContractCallArgs { contract_id, method_name: "withdraw".to_string(), inputs: vec![] }
    }

    #[test]
    fn contract_ids_keep_24_bits_and_are_never_truncated() {
        for id in ACCEPTED {
            assert_eq!(parse_contract_id(&id.to_string()), Ok(id.into()));
            assert!(ensure_call_contract_ids(&[call(0), call(id.into())]).is_ok());
            assert!(ensure_contract_id_words(&[0, 0, 0, 0, 0, 0, 0, id]).is_ok());
        }
        for id in REFUSED {
            assert!(parse_contract_id(&id.to_string()).is_err(), "{id}");
            assert!(ensure_call_contract_ids(&[call(0), call(id)]).is_err(), "{id}");
        }
        for text in ["-1", "4.0", "", "0x4", "18446744073709551620"] {
            assert!(parse_contract_id(text).is_err(), "{text}");
        }
        assert!(ensure_contract_id_words(&[0, 0, 0, 0, 0, 0, 1, 4]).is_err());
        assert!(ensure_contract_id_words(&[1, 0, 0, 0, 0, 0, 0, 4]).is_err());
        assert!(ensure_contract_id_words(&[0, 0, 0, 0, 0, 0, 0, 1 << 24]).is_err());
    }

    #[test]
    fn asset_requests_refuse_values_that_would_be_truncated() {
        let request = |checkpoint: &str, asset: &str, chains: &str| {
            serde_json::from_str::<ReadAssetRequest>(&format!(
                r#"{{"checkpoint_id":{checkpoint},"checkpoint_tree_root":"{}","asset_id":{asset},"chain_indexes":{chains}}}"#,
                "00".repeat(32)
            ))
        };
        assert!(request("500001", "1671", "[0,2,255]").is_ok());
        assert!(request("500001", "4294967300", "[]").is_err());
        assert!(request("500001", "4", "[256]").is_err());
        assert!(request("-1", "4", "[]").is_err());
        assert!(request("500001", "4.5", "[]").is_err());
    }
}
