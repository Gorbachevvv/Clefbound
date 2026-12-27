use base64::{Engine, engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey, Signature};
use std::fs;

fn decode(text: &str) -> String {
    String::from_utf8(STANDARD.decode(text.trim()).unwrap()).unwrap()
}

#[test]
#[ignore = "requires a packaged and signed installer"]
fn installer_matches_embedded_key_and_version() {
    let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let key = conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
    let public = PublicKey::decode(&decode(key)).unwrap();
    let version = env!("CARGO_PKG_VERSION");
    let file = format!("../out/Clefbound_{version}_x64-setup.exe");
    let signature =
        Signature::decode(&decode(&fs::read_to_string(format!("{file}.sig")).unwrap())).unwrap();
    let mut bytes = fs::read(file).unwrap();
    public.verify(&bytes, &signature, true).unwrap();
    assert!(
        signature
            .trusted_comment()
            .split('\t')
            .any(|field| field == format!("version:{version}"))
    );
    bytes[0] ^= 1;
    assert!(public.verify(&bytes, &signature, true).is_err());
}
