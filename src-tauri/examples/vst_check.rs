//! Explicit opt-in local check. Only loads the one instrument specified by the user.
//! The samples are measured in memory, never routed to a MIDI or audio device.
#[cfg(not(windows))]
fn main() {
    eprintln!("This diagnostic requires Windows.");
}

#[cfg(windows)]
use vst3_host::{audio::AudioBuffers, midi::MidiChannel, simple};
#[cfg(windows)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args_os()
        .nth(1)
        .ok_or("Передайте путь к доверенному инструменту .vst3")?;
    let mut plugin = simple::load_plugin_with_settings(path, 96000., 1024)?;
    println!(
        "{} / {} {} · {} · in {} out {} · midi {} · editor {}",
        plugin.info().name,
        plugin.info().vendor,
        plugin.info().version,
        plugin.info().category,
        plugin.info().audio_inputs,
        plugin.info().audio_outputs,
        plugin.info().has_midi_input,
        plugin.has_editor()
    );
    plugin.start_processing()?;
    println!(
        "Latency {} frames, CC64 {:?}, state {:?} bytes",
        plugin.latency_samples(),
        plugin.midi_cc_to_parameter(0, 0, 64),
        plugin.save_state().as_ref().map(Vec::len)
    );
    let mut audio = AudioBuffers::new(2, 2, 960, 96000.);
    let mut peak = 0f32;
    let mut tail = 0f32;
    let mut start = None;
    let at = std::time::Instant::now();
    for block in 0..400 {
        if block == 5 {
            plugin.send_midi_note(60, 86, MidiChannel::Ch1)?;
        }
        if block == 26 {
            plugin.send_midi_note_off(60, MidiChannel::Ch1)?;
        }
        audio.clear();
        plugin.process_audio(&mut audio)?;
        for (i, s) in audio.outputs[0].iter().enumerate() {
            if s.abs() > 0.0001 && start.is_none() {
                start = Some(block * 960 + i);
            }
            peak = peak.max(s.abs());
            if block > 390 {
                tail = tail.max(s.abs())
            }
        }
    }
    plugin.stop_processing()?;
    println!(
        "rendered 4 s in {:?}. peak {}, tail {}, onset {:?} (sent 4800)",
        at.elapsed(),
        peak,
        tail,
        start
    );
    assert!(start.is_some_and(|s| (4800..9600).contains(&s)) && peak > 0.001 && tail < peak * 0.02);
    Ok(())
}
