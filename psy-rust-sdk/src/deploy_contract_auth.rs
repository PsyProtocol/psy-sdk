use std::str::FromStr;

use plonky2::field::goldilocks_field::GoldilocksField;
use psy_common::data::qhashout::QHashOut;
use psy_prover::{
    session::{compile_bridge::Abi, WalletSession},
    signature::SignatureInput,
};
use psy_vm::dpn::vm::def::DPNFunctionCircuitDefinition;

type F = GoldilocksField;

#[derive(Debug)]
pub(crate) struct AuthorizedDeployArgs {
    pub(crate) circuit_defs: Vec<DPNFunctionCircuitDefinition>,
    pub(crate) abi: Abi,
    pub(crate) expected_identity: Option<QHashOut<F>>,
}

pub(crate) fn parse_authorized_deploy_args(
    circuit_defs_json: &str,
    abi_json: &str,
    expected_pk_hash: Option<&str>,
) -> Result<AuthorizedDeployArgs, String> {
    let circuit_defs: Vec<DPNFunctionCircuitDefinition> =
        serde_json::from_str(circuit_defs_json)
            .map_err(|e| format!("Parse circuit defs JSON error: {}", e))?;
    let abi: Abi =
        serde_json::from_str(abi_json).map_err(|e| format!("Invalid contract ABI JSON: {}", e))?;
    let expected_identity = match expected_pk_hash {
        Some(raw) => {
            if raw.trim().is_empty() {
                return Err("Expected public key hash must not be empty".to_string());
            }
            Some(
                QHashOut::<F>::from_str(raw.trim())
                    .map_err(|e| format!("Parse expected public key hash error: {}", e))?,
            )
        }
        None => None,
    };

    Ok(AuthorizedDeployArgs {
        circuit_defs,
        abi,
        expected_identity,
    })
}

pub(crate) async fn build_authorized_deploy_contract_cmd(
    wallet_session: &WalletSession,
    deployer: u64,
    circuit_defs_json: &str,
    abi_json: &str,
    expected_pk_hash: Option<&str>,
) -> Result<String, String> {
    let args = parse_authorized_deploy_args(circuit_defs_json, abi_json, expected_pk_hash)?;
    let cmd = wallet_session
        .get_authorized_deploy_contract_cmd(
            deployer,
            args.circuit_defs,
            args.abi,
            args.expected_identity,
            SignatureInput::Local,
        )
        .await
        .map_err(|e| format!("Build authorized deploy command error: {}", e))?;
    serde_json::to_string(&cmd)
        .map_err(|e| format!("Serialize authorized deploy command error: {}", e))
}

#[cfg(test)]
mod tests {
    use super::parse_authorized_deploy_args;
    use psy_common::data::qhashout::QHashOut;

    const REAL_ABI_JSON: &str = include_str!("../../psy-genesis/abi/PsyTokenContract.json");

    #[test]
    fn parses_valid_args_with_and_without_expected_pk_hash() {
        let pk_hash = QHashOut::from_values(1, 2, 3, 4);
        let pk_hex = pk_hash.to_string();

        let without_expected =
            parse_authorized_deploy_args("[]", REAL_ABI_JSON, None).expect("parse without pk");
        assert!(without_expected.circuit_defs.is_empty());
        assert_eq!(without_expected.expected_identity, None);

        let with_expected = parse_authorized_deploy_args("[]", REAL_ABI_JSON, Some(&pk_hex))
            .expect("parse with pk");
        assert_eq!(with_expected.expected_identity, Some(pk_hash));
    }

    #[test]
    fn rejects_empty_or_invalid_expected_pk_hash() {
        assert!(parse_authorized_deploy_args("[]", REAL_ABI_JSON, Some(""))
            .unwrap_err()
            .contains("must not be empty"));
        assert!(parse_authorized_deploy_args("[]", REAL_ABI_JSON, Some("   "))
            .unwrap_err()
            .contains("must not be empty"));
        assert!(
            parse_authorized_deploy_args("[]", REAL_ABI_JSON, Some("not-a-hash"))
                .unwrap_err()
                .contains("Parse expected public key hash error")
        );
    }

    #[test]
    fn rejects_malformed_circuit_defs_and_abi() {
        assert!(parse_authorized_deploy_args("not-json", REAL_ABI_JSON, None)
            .unwrap_err()
            .contains("Parse circuit defs JSON error"));
        assert!(parse_authorized_deploy_args("[]", "not-json", None)
            .unwrap_err()
            .contains("Invalid contract ABI JSON"));
    }
}
