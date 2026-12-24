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
    ensure_usable_endpoints(&rpc_config)?;
    ensure_current_asset_registry(&rpc_config)?;
    Ok(rpc_config)
}

/// `RpcProvider` asserts these. In WASM a failed assertion traps and the caller's promise never settles.
fn ensure_usable_endpoints(config: &NetworkConfig<GoldilocksField>) -> Result<(), psy_config::ConfigError> {
    let problem = if config.users_per_realm == 0 {
        "users_per_realm is zero"
    } else if config.realm_configs.is_empty() {
        "realm_configs is empty"
    } else if config.coordinator_configs.is_empty() {
        "coordinator_configs is empty"
    } else if config.realm_configs.iter().any(|realm| realm.rpc_url.is_empty()) {
        "a realm has no rpc_url"
    } else if config.coordinator_configs.iter().any(|coordinator| coordinator.rpc_url.is_empty()) {
        "a coordinator has no rpc_url"
    } else {
        return Ok(());
    };
    Err(psy_config::ConfigError::InvalidConfig(format!("unusable network config: {problem}")))
}

/// The magic does not change at an in-place upgrade. A genesis section from before the asset
/// registry can list a contract as an asset that is an ordinary user contract on this network.
fn ensure_current_asset_registry(config: &NetworkConfig<GoldilocksField>) -> Result<(), psy_config::ConfigError> {
    let Some(protocol_config) = config.genesis.as_ref().and_then(|genesis| genesis.protocol_config.as_ref()) else {
        return Ok(());
    };
    let Some(registry) = &protocol_config.asset_registry else {
        return Err(psy_config::ConfigError::InvalidConfig(
            "outdated network config: genesis.protocol_config has no asset_registry".to_string(),
        ));
    };
    for asset in &protocol_config.assets {
        if ![Some(registry.psy), Some(registry.usdt), registry.eth].contains(&Some(asset.contract_id)) {
            return Err(psy_config::ConfigError::InvalidConfig(format!(
                "network config lists contract {} as an asset, but its asset_registry does not", asset.contract_id
            )));
        }
    }
    Ok(())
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

    #[test]
    fn a_config_without_usable_endpoints_is_refused() {
        let magic = format!("{:#018X}", psy_config::network_constants::PSY_NETWORK_MAGIC);
        for (path, value, reason) in [
            ("/users_per_realm", serde_json::json!(0), "users_per_realm is zero"),
            ("/realm_configs", serde_json::json!([]), "realm_configs is empty"),
            ("/coordinator_configs", serde_json::json!([]), "coordinator_configs is empty"),
            ("/realm_configs/0/rpc_url", serde_json::json!([]), "a realm has no rpc_url"),
            ("/coordinator_configs/0/rpc_url", serde_json::json!([]), "a coordinator has no rpc_url"),
        ] {
            let mut config: serde_json::Value = serde_json::from_str(&sample_rpc_config_json(&magic)).unwrap();
            *config.pointer_mut(path).unwrap() = value;
            let error = parse_and_verify_rpc_config(&config.to_string()).map(|_| ()).expect_err(path);
            assert!(error.to_string().contains(reason), "{path}: {error}");
        }
    }

    #[test]
    fn a_genesis_section_from_before_the_asset_registry_is_refused() {
        let magic = format!("{:#018X}", psy_config::network_constants::PSY_NETWORK_MAGIC);
        let parse = |registry: serde_json::Value, asset_ids: &[u32]| {
            let mut config: serde_json::Value = serde_json::from_str(&sample_rpc_config_json(&magic)).unwrap();
            let assets: Vec<_> = asset_ids.iter().map(|id| serde_json::json!({"contract_id": id, "withdrawal_limit": "1"})).collect();
            config["genesis"] = serde_json::json!({"protocol_config": {
                "map_base_slot": 0, "map_capacity": 1024, "asset_registry": registry, "assets": assets,
            }});
            parse_and_verify_rpc_config(&config.to_string()).map(|_| ()).map_err(|e| e.to_string())
        };
        let testnet = serde_json::json!({"psy": 0, "usdt": 4, "eth": null, "disabled": 6});
        let designated = serde_json::json!({"psy": 0, "usdt": 4, "eth": 1671, "disabled": 6});
        assert_eq!(parse(testnet.clone(), &[0, 4]), Ok(()));
        assert_eq!(parse(designated, &[0, 4, 1671]), Ok(()));
        assert!(parse(serde_json::Value::Null, &[0, 4, 6]).unwrap_err().contains("has no asset_registry"));
        assert!(parse(testnet, &[0, 4, 6]).unwrap_err().contains("lists contract 6"));
    }
}
