use clefbound::{
    audio::{self, Mono, Output, Plan},
    fingering::assign,
    import::parse,
    session::*,
};
use midir::MidiInput;
use std::{path::Path, sync::Arc, thread, time::Duration};
fn main() -> Result<(), String> {
    let midi = MidiInput::new("Clefbound check").map_err(|e| e.to_string())?;
    println!(
        "MIDI {:?}",
        midi.ports()
            .iter()
            .map(|p| midi.port_name(p))
            .collect::<Vec<_>>()
    );
    let mut song = parse(
        include_bytes!("../resources/coordination.mid"),
        "Две линии".into(),
    )?;
    assign(&mut song, &Default::default());
    let mono = Mono::default();
    let out = Output::default();
    let (_stream, base) = audio::start(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/piano.sf2"),
        mono,
        out.clone(),
    )?;
    let p = Preferences {
        sample: 0.22,
        ..Default::default()
    };
    out.configure(&p);
    thread::sleep(Duration::from_millis(250));
    let clock = Clock {
        start: 0.,
        epoch: mono.now() + out.lead(),
        rate: 1.,
        limit: 1750.,
        count: 0,
        beat: 750.,
    };
    out.start(
        clock,
        Arc::new(Plan::from_song(&song, Practice::default(), 0., 1750.)),
    );
    thread::sleep(Duration::from_millis(2300));
    out.stop();
    let status = out.status(base);
    println!("{status:?}");
    assert!(status.callbacks > 10 && status.peak > 0.0001);
    Ok(())
}
