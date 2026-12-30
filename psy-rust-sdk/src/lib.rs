pub use psy_common;
pub use psy_config::network_constants;
pub use psy_crypto;
pub use psy_provider::request;
#[cfg(not(target_arch = "wasm32"))]
pub use psy_provider::{lps, provider, session, wallet};

#[cfg(target_arch = "wasm32")]
pub mod wasm;

/// Private-note checkpoint helpers shared by the WASM wallet flow and the
/// native test suite (`is_checkpoint_observable`, `ensure_expected_private_note_root`).
mod deploy_contract_auth;
mod private_note_checkpoint;
mod rpc_config_identity;

pub(crate) fn build_all_constants_json() -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(&serde_json::json!({
        "current_network": psy_config::network_constants::CURRENT_NETWORK,
        "realm_rpc_urls": psy_config::network_constants::REALM_RPC_URLS,
        "coordinator_rpc_url": psy_config::network_constants::COORDINATOR_RPC_URL,
        "psy_network_magic": psy_config::network_constants::PSY_NETWORK_MAGIC,
        "checkpoint_tree_height": psy_config::network_constants::CHECKPOINT_TREE_HEIGHT,
        "global_user_tree_height": psy_config::network_constants::GLOBAL_USER_TREE_HEIGHT,
        "coordinator_user_tree_height": psy_config::network_constants::COORDINATOR_USER_TREE_HEIGHT,
        "realm_user_tree_height": psy_config::network_constants::REALM_USER_TREE_HEIGHT,
        "group_realm_height": psy_config::network_constants::GROUP_REALM_HEIGHT,
        "users_per_realm": psy_config::network_constants::USERS_PER_REALM,
        "global_contract_tree_height": psy_config::network_constants::GLOBAL_CONTRACT_TREE_HEIGHT,
        "contract_function_tree_height": psy_config::network_constants::CONTRACT_FUNCTION_TREE_HEIGHT,
        "max_contract_state_tree_height": psy_config::network_constants::MAX_CONTRACT_STATE_TREE_HEIGHT,
        "global_deposit_tree_height": psy_config::network_constants::GLOBAL_DEPOSIT_TREE_HEIGHT,
        "global_withdrawal_tree_height": psy_config::network_constants::GLOBAL_WITHDRAWAL_TREE_HEIGHT,
        "global_user_event_tree_height": psy_config::network_constants::GLOBAL_USER_EVENT_TREE_HEIGHT,
        "guta_rewards_tree_max_height": psy_common::job::id::GUTA_REWARDS_TREE_MAX_HEIGHT,
        "ups_session_proof_tree_height": psy_config::network_constants::UPS_SESSION_PROOF_TREE_HEIGHT,
        "ups_circuit_whitelist_tree_height": psy_config::network_constants::UPS_CIRCUIT_WHITELIST_TREE_HEIGHT,
        "token_contract_state_tree_height": psy_config::network_constants::TOKEN_CONTRACT_STATE_TREE_HEIGHT,
        "token_contract_id": psy_config::network_constants::TOKEN_CONTRACT_ID,
        "default_user_state_tree_root_u64": psy_config::network_constants::DEFAULT_USER_STATE_TREE_ROOT_U64
    }))
}

#[cfg(test)]
mod constants_export_tests {
    use super::build_all_constants_json;

    #[test]
    fn exported_constants_json_includes_full_protocol_tree_heights_and_magic() {
        let raw = build_all_constants_json().expect("serialize constants json");
        let doc: serde_json::Value = serde_json::from_str(&raw).expect("parse constants json");
        assert_eq!(doc["current_network"].as_str(), Some(psy_config::network_constants::CURRENT_NETWORK));
        assert_eq!(doc["psy_network_magic"].as_u64(), Some(psy_config::network_constants::PSY_NETWORK_MAGIC));
        assert_eq!(doc["checkpoint_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::CHECKPOINT_TREE_HEIGHT)));
        assert_eq!(doc["global_user_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::GLOBAL_USER_TREE_HEIGHT)));
        assert_eq!(doc["coordinator_user_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::COORDINATOR_USER_TREE_HEIGHT)));
        assert_eq!(doc["realm_user_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::REALM_USER_TREE_HEIGHT)));
        assert_eq!(doc["group_realm_height"].as_u64(), Some(u64::from(psy_config::network_constants::GROUP_REALM_HEIGHT)));
        assert_eq!(doc["users_per_realm"].as_u64(), Some(psy_config::network_constants::USERS_PER_REALM));
        assert_eq!(doc["global_contract_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::GLOBAL_CONTRACT_TREE_HEIGHT)));
        assert_eq!(doc["contract_function_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::CONTRACT_FUNCTION_TREE_HEIGHT)));
        assert_eq!(doc["max_contract_state_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::MAX_CONTRACT_STATE_TREE_HEIGHT)));
        assert_eq!(doc["global_deposit_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::GLOBAL_DEPOSIT_TREE_HEIGHT)));
        assert_eq!(doc["global_withdrawal_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::GLOBAL_WITHDRAWAL_TREE_HEIGHT)));
        assert_eq!(doc["global_user_event_tree_height"].as_u64(), Some(u64::from(psy_config::network_constants::GLOBAL_USER_EVENT_TREE_HEIGHT)));
        assert_eq!(
            psy_config::network_constants::COORDINATOR_USER_TREE_HEIGHT + psy_config::network_constants::REALM_USER_TREE_HEIGHT,
            psy_config::network_constants::GLOBAL_USER_TREE_HEIGHT
        );
    }
}
