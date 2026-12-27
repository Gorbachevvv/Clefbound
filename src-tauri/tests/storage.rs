use clefbound::{
    import::parse,
    model::{Part, Pin},
    score::Summary,
    session::{Mode, NoteNames, Preferences, Progress},
    store::{Library, Source, Storage},
};
use std::fs;
const EXAMPLE: &[u8] = include_bytes!("../resources/coordination.mid");
#[test]
fn old_settings_keep_their_device_and_fall_back_to_solfege() {
    let old = r#"{"device":"USB","monitor":true,"live":0.45,"digits":false}"#;
    let prefs: Preferences = serde_json::from_str(old).unwrap();
    assert!(prefs.language.is_empty());
    assert!(prefs.auto_update);
    assert!(prefs.show_note_names);
    assert!(prefs.pedal_marks);
    assert!(!prefs.show_sheet);
    assert!(!prefs.light_sheet);
    assert_eq!(prefs.note_names, NoteNames::Solfege);
    assert_eq!(prefs.device, "USB");
    assert!(prefs.monitor);
    assert!(!prefs.digits);
    assert_eq!(prefs.live, 0.45);
    let json = serde_json::to_value(prefs).unwrap();
    assert_eq!(json["noteNames"], "solfege");
}

#[test]
fn saves_progress_by_contents_keeps_settings_and_diagnoses_damage() {
    let root = std::env::temp_dir().join(format!(
        "clefbound-клавиши-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let db = Storage(root.clone());
    let mut lib = Library {
        last: Some(Source {
            path: Some(root.join("Мой урок 1.mid")),
            title: "Мой урок 1".into(),
        }),
        ..Default::default()
    };
    lib.prefs.device = "Тестовый вход".into();
    lib.prefs.show_note_names = false;
    lib.prefs.language = "pt-BR".into();
    lib.prefs.auto_update = false;
    lib.prefs.pedal_marks = false;
    lib.prefs.show_sheet = true;
    lib.prefs.light_sheet = true;
    lib.prefs.note_names = NoteNames::Letters;
    let song = parse(EXAMPLE, "Упражнение".into()).unwrap();
    let other = parse(EXAMPLE, "Переименовано".into()).unwrap();
    assert_eq!(song.key, other.key);
    let mut progress = Progress {
        position: 2571.,
        ..Default::default()
    };
    progress.history.push(Summary {
        percent: 73,
        ..Default::default()
    });
    progress.practice.mode = Mode::Study;
    progress.practice.speed = 50.;
    progress.practice.a = 1500.;
    progress.practice.b = 4980.;
    progress.edits.lanes.insert(1, Part::Right);
    progress.edits.notes.insert(
        3,
        Pin {
            part: Part::Right,
            finger: 4,
        },
    );
    db.save(&lib, Some(&(song.key.clone(), progress.clone())))
        .unwrap();
    let p = db.progress(&other.key).unwrap();
    assert_eq!(p.position, 2571.);
    assert_eq!(p.practice, progress.practice);
    assert_eq!(p.edits.notes[&3].finger, 4);
    assert_eq!(p.edits.lanes[&1], Part::Right);
    assert_eq!(p.history[0].percent, 73);
    assert_eq!(db.library().unwrap().prefs.language, "pt-BR");
    assert!(!db.library().unwrap().prefs.auto_update);
    assert_eq!(db.library().unwrap().prefs.device, "Тестовый вход");
    assert!(!db.library().unwrap().prefs.show_note_names);
    assert!(!db.library().unwrap().prefs.pedal_marks);
    assert!(db.library().unwrap().prefs.show_sheet);
    assert!(db.library().unwrap().prefs.light_sheet);
    assert_eq!(db.library().unwrap().prefs.note_names, NoteNames::Letters);
    assert_eq!(db.library().unwrap().last.unwrap().title, "Мой урок 1");
    assert!(db.progress("another").unwrap().history.is_empty());
    progress.position = 3498.;
    db.save(&lib, Some(&(song.key.clone(), progress))).unwrap();
    assert_eq!(db.progress(&song.key).unwrap().position, 3498.);
    let path = root.join(format!("{}.json", song.key));
    fs::write(&path, "{").unwrap();
    assert!(
        db.progress(&song.key)
            .unwrap_err()
            .contains("Не удалось прочитать")
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "{");
    fs::remove_file(path).unwrap();
    fs::remove_file(root.join("settings.json")).unwrap();
    fs::remove_dir(root).unwrap();
}
