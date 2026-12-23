use plonky2::field::goldilocks_field::GoldilocksField;
use psy_config::NetworkConfig;

pub(crate) fn parse_and_verify_rpc_config(
    rpc_config_json: &str,
) -> Result<NetworkConfig<GoldilocksField>, psy_config::ConfigError> {
    let rpc_config: NetworkConfig<GoldilocksField> = serde_json::from_str(rpc_config_json)?;
    let config_magic = psy_config::parse_magic_hex(&rpc_config.magic)
        .map_err(psy_config::ConfigError::InvalidConfig)?;
    if config_magic != psy_config::network_constants::PSY_NETWORK_MAGIC {
        return Err(psy_config::ConfigError::ChainIdentityMismatch {
            network: "rpc_config".to_string(),
            config_magic,
            binary_magic: psy_config::network_constants::PSY_NETWORK_MAGIC,
            binary_network: psy_config::network_constants::CURRENT_NETWORK,
        });
    }
    Ok(rpc_config)
}

#[cfg(test)]
mod tests {
    use super::parse_and_verify_rpc_config;

    fn sample_rpc_config_json(magic: &str) -> String {
        serde_json::json!({
            "magic": magic,
            "users_per_realm": 1,
            "global_user_tree_height": 1,
            "realm_user_tree_height": 1,
            "group_realm_height": 1,
            "realm_configs": [{"id": 0, "rpc_url": ["http://127.0.0.1:1/"]}],
            "p2p": {"checkpoints_per_epoch": 1},
            "coordinator_configs": [{"id": 0, "rpc_url": ["http://127.0.0.1:2/"]}],
            "prove_proxy_url": [],
            "faucet_rpc_url": [],
            "nostr_relay_url": "",
            "native_currency": "",
            "native_currency_decimal": 0,
            "native_currency_name": "",
            "fees": {
                "register_user_fee": 0,
                "deploy_contract_fee": 0,
                "guta_fee": 0,
                "da_fee": 0
            }
        })
        .to_string()
    }

    #[test]
    fn rpc_config_rejects_mismatched_magic_and_accepts_matching_magic() {
        let matching_magic = format!(
            "{:#018X}",
            psy_config::network_constants::PSY_NETWORK_MAGIC
        );
        let valid_json = sample_rpc_config_json(&matching_magic);
        assert!(parse_and_verify_rpc_config(&valid_json).is_ok());

        let foreign_magic = psy_config::network_constants::PSY_NETWORK_MAGIC ^ 0x0F00;
        let foreign_json = sample_rpc_config_json(&format!("{foreign_magic:#018X}"));
        let err = parse_and_verify_rpc_config(&foreign_json).unwrap_err();
        assert!(matches!(
            err,
            psy_config::ConfigError::ChainIdentityMismatch {
                config_magic,
                binary_magic,
                ..
            } if config_magic == foreign_magic
                && binary_magic == psy_config::network_constants::PSY_NETWORK_MAGIC
        ));

        let bad_json = sample_rpc_config_json("invalid-magic");
        assert!(matches!(
            parse_and_verify_rpc_config(&bad_json),
            Err(psy_config::ConfigError::InvalidConfig(_))
        ));
    }
}
