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
    verify(&public, version, "x64-setup.exe");
}

#[test]
#[ignore = "requires signed Linux and macOS packages"]
fn desktop_packages_match_embedded_key_and_version() {
    let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let key = conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
    let public = PublicKey::decode(&decode(key)).unwrap();
    for suffix in ["amd64.deb", "universal.app.tar.gz"] {
        verify(&public, env!("CARGO_PKG_VERSION"), suffix);
    }
}

fn verify(public: &PublicKey, version: &str, suffix: &str) {
    let file = format!("../out/Clefbound_{version}_{suffix}");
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
