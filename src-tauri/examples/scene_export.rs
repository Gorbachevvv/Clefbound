//! Writes parsed scores only for the separate WebGL test harness.
use clefbound::{fingering::assign, import::parse, session::*};
use std::path::Path;
fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let dir = root.join(".local");
    std::fs::create_dir_all(&dir).unwrap();
    let mix = root.join("tests/midi");
    let dense = std::fs::read_dir(&mix)
        .unwrap()
        .flatten()
        .map(|f| f.path())
        .find(|p| {
            p.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("Плотный")
        })
        .unwrap();
    for (name, path) in [
        ("poses", mix.join("poses.mid")),
        ("transfer", mix.join("transfer.mid")),
        ("demo", root.join("src-tauri/resources/coordination.mid")),
        ("dense", dense),
        ("mixed", mix.join("mixed.midi")),
    ] {
        let mut song = parse(&std::fs::read(path).unwrap(), name.into()).unwrap();
        assign(&mut song, &Default::default());
        let json = serde_json::json!({"song":song,"prefs":Preferences::default(),"opts":Practice::default()});
        std::fs::write(
            dir.join(format!("{name}.json")),
            serde_json::to_vec(&json).unwrap(),
        )
        .unwrap()
    }
    // Optional local diagnostics on a file explicitly selected by the tester.
    // Neither this score nor its analysis belongs in a distribution archive.
    if let Some(path) = std::env::var_os("CLEFBOUND_PERSONAL_MIDI") {
        let mut song = parse(&std::fs::read(path).unwrap(), "private".into()).unwrap();
        let progress = std::env::var_os("CLEFBOUND_TEST_PROFILE")
            .and_then(|folder| {
                std::fs::read(Path::new(&folder).join(format!("{}.json", song.key))).ok()
            })
            .and_then(|json| serde_json::from_slice::<Progress>(&json).ok())
            .unwrap_or_default();
        assign(&mut song, &progress.edits);
        let json = serde_json::json!({"song":song,"prefs":Preferences::default(),"opts":progress.practice});
        std::fs::write(dir.join("private.json"), serde_json::to_vec(&json).unwrap()).unwrap();
    }
}
