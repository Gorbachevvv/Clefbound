//! This module only instantiates instruments in a dedicated child. The main
//! program can discard an unresponsive child without losing the lesson.
use super::bridge::*;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, BufRead, Read},
    path::{Path, PathBuf},
    ptr,
    sync::{
        Arc, Mutex,
        atomic::Ordering::{Acquire, Relaxed, Release},
    },
    thread,
    time::Instant,
};
use vst3_host::{
    Plugin, PluginWindow,
    audio::AudioBuffers,
    midi::{MidiChannel, MidiEvent},
    simple,
};
use windows_sys::Win32::{
    System::{Com::*, Diagnostics::Debug::*, Threading::*},
    UI::{HiDpi::*, WindowsAndMessaging::*},
};
pub const ARG: &str = "--clefbound-instrument";
#[derive(Serialize, Deserialize)]
pub struct Init {
    pub handles: Handles,
    pub path: PathBuf,
    pub state: PathBuf,
    pub rate: u32,
    pub frames: usize,
}

const CHANNEL: MidiChannel = MidiChannel::Ch1;
type Voice = Arc<Mutex<Plugin>>;
type Voices = [Voice; 3];
type Failure = Box<dyn std::error::Error>;

struct Playing {
    // 0 silent, 1 held, 2 deferred (pedal emulation for unmapped instruments).
    notes: [u8; 128],
    pedal: bool,
    native: bool,
    dirty: bool,
}
impl Playing {
    fn new(native: bool) -> Self {
        Self {
            notes: [0; 128],
            pedal: false,
            native,
            dirty: false,
        }
    }
    fn off(&mut self, plug: &mut Plugin, k: u8, t: i32) -> vst3_host::Result<()> {
        if self.notes[k as usize] != 0 {
            plug.send_midi_event_at(
                MidiEvent::NoteOff {
                    channel: CHANNEL,
                    note: k,
                    velocity: 0,
                },
                t,
            )?;
            self.notes[k as usize] = 0;
        }
        Ok(())
    }
    fn pedal(&mut self, plug: &mut Plugin, on: bool, t: i32) -> vst3_host::Result<()> {
        self.pedal = on;
        if self.native {
            plug.send_midi_event_at(
                MidiEvent::ControlChange {
                    channel: CHANNEL,
                    controller: 64,
                    value: if on { 127 } else { 0 },
                },
                t,
            )?;
        } else if !on {
            for k in 0..128 {
                if self.notes[k] == 2 {
                    self.off(plug, k as u8, t)?
                }
            }
        }
        Ok(())
    }
    fn clear(&mut self, plug: &mut Plugin, t: i32) -> vst3_host::Result<()> {
        if self.pedal {
            self.pedal(plug, false, t)?;
        }
        for k in 0..128 {
            self.off(plug, k, t)?;
        }
        for cc in [123, 120] {
            if plug.midi_cc_to_parameter(0, 0, cc).is_some() {
                plug.send_midi_event_at(
                    MidiEvent::ControlChange {
                        channel: CHANNEL,
                        controller: cc as u8,
                        value: 0,
                    },
                    t,
                )?;
            }
        }
        self.dirty = false;
        Ok(())
    }
    fn play(&mut self, plug: &mut Plugin, event: Event) -> vst3_host::Result<()> {
        let t = event.frame as i32;
        let k = event.key;
        if k > 127 {
            return Ok(());
        }
        match event.kind {
            CLEAR => self.clear(plug, t)?,
            PEDAL => self.pedal(plug, event.value > 0, t)?,
            NOTE if event.value > 0 => {
                self.off(plug, k, t)?;
                self.notes[k as usize] = 1;
                plug.send_midi_event_at(
                    MidiEvent::NoteOn {
                        channel: CHANNEL,
                        note: k,
                        velocity: event.value.min(127),
                    },
                    t,
                )?;
            }
            NOTE if self.pedal && !self.native && self.notes[k as usize] != 0 => {
                self.notes[k as usize] = 2
            }
            NOTE => self.off(plug, k, t)?,
            _ => (),
        }
        Ok(())
    }
}

// This worker never touches Tauri, the file system, or a hardware device.
// Each lane has its own output gain and damper, even for overlapping pitches.
fn render(link: &Link, voices: &Voices, rate: u32) -> vst3_host::Result<()> {
    let m = link.mem();
    let mut buffer = AudioBuffers::new(2, 2, FRAMES, rate as f64);
    let mut mix = vec![0f32; FRAMES * 2];
    let mut playing: [Playing; 3] =
        std::array::from_fn(|_| Playing::new(m.pedal.load(Acquire) != 0));
    let mut drain = [0usize; 3];
    let mut task = 0;
    let mmcss =
        unsafe { AvSetMmThreadCharacteristicsW(windows_sys::core::w!("Pro Audio"), &mut task) };
    while !link.done() {
        let Some((id, b)) = m.next() else {
            link.wait(35);
            continue;
        };
        let started = Instant::now();
        let n = b.len();
        let stereo = &mut mix[..n * 2];
        stereo.fill(0.);
        for ch in buffer.inputs.iter_mut().chain(buffer.outputs.iter_mut()) {
            ch.resize(n, 0.)
        }
        buffer.block_size = n;
        let mut held = 0;
        let mut active = false;
        for (bus, voice) in voices.iter().enumerate() {
            let p = &mut playing[bus];
            let has_events = b.events().any(|e| e.bus as usize == bus && e.kind != CLEAR);
            let visible = bus == 2 && m.opened.load(Acquire) != 0;
            let audible = b.mask() & (1 << bus) != 0 || visible;
            if !has_events
                && !audible
                && !p.dirty
                && drain[bus] == 0
                && !p.pedal
                && !p.notes.iter().any(|&v| v > 0)
            {
                continue;
            }
            // Editor attachment/restoration on the UI thread may be expensive.
            // Never make it stall the other lanes or the device callback.
            let Ok(mut plug) = voice.try_lock() else {
                if has_events {
                    p.dirty = true;
                }
                continue;
            };
            if p.dirty {
                p.clear(&mut plug, 0)?
            }
            for ev in b.events().filter(|e| e.bus == ALL || e.bus as usize == bus) {
                p.play(&mut plug, ev)?;
                m.record(bus, ev);
            }
            held += p.notes.iter().filter(|&&s| s != 0).count() as u32;
            buffer.clear();
            plug.process_audio(&mut buffer)?;
            if !audible {
                // Advance muted release tails so that resuming after a long
                // pause cannot unexpectedly unfreeze the prior resonance.
                drain[bus] = drain[bus].saturating_sub(n);
                continue;
            }
            drain[bus] = (rate as usize) * 3;
            let gain = b.gain(bus);
            for (i, pair) in stereo.as_chunks_mut::<2>().0.iter_mut().enumerate() {
                pair[0] += buffer.outputs[0][i] * gain;
                pair[1] += buffer.outputs[1][i] * gain;
            }
            active = true;
        }
        let peak = stereo.iter().map(|x| x.abs()).fold(0., f32::max);
        if stereo.iter().any(|v| !v.is_finite()) {
            m.fault("Инструмент вернул повреждённый звук.");
            break;
        }
        m.held.store(held, Relaxed);
        m.last_peak.store((peak * 1e6) as u32, Relaxed);
        m.peak.fetch_max((peak * 1e6) as u32, Relaxed);
        if active && peak > 0.00001 {
            m.last_audio.store(id, Relaxed)
        }
        b.return_pcm(stereo);
        m.render_us
            .fetch_max(started.elapsed().as_micros() as u32, Relaxed);
        m.finish(id);
    }
    if !mmcss.is_null() {
        unsafe {
            AvRevertMmThreadCharacteristics(mmcss);
        }
    }
    Ok(())
}

fn save(voices: &Voices, path: &Path, copy: bool) -> Result<(), Failure> {
    let bytes = voices[2].lock().unwrap().save_state()?;
    if bytes.is_empty() || bytes.len() > 64 * 1024 * 1024 {
        return Err("Состояние не поддерживается.".into());
    }
    if copy {
        for v in &voices[..2] {
            v.lock().unwrap().load_state(&bytes)?
        }
    }
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&tmp, &bytes)?;
    crate::store::replace(&tmp, path)?;
    Ok(())
}
fn editor_loop(link: &Link, voices: &Voices, path: &Path) {
    let m = link.mem();
    let control = {
        let p = voices[2].lock().unwrap();
        p.control_link().map(|link| (link, p.info().name.clone()))
    };
    let mut window = PluginWindow::with_link(voices[2].clone(), control);
    let mut dirty = false;
    let mut msg = MSG::default();
    while !link.done() {
        // SAFETY: this is the creating thread of the native IPlugView.
        unsafe {
            MsgWaitForMultipleObjectsEx(0, ptr::null(), 14, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            for _ in 0..96 {
                if PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_REMOVE) == 0 {
                    break;
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        let action = m.editor.swap(0, Acquire);
        if action == 1 && !window.is_open() {
            if window.open().is_ok() {
                m.opened.store(1, Release);
                m.editor_error.store(0, Release);
                dirty = true;
            } else {
                m.editor_error.store(1, Release);
            }
        }
        if window.is_open() {
            let _ = window.service_platform_events();
            if action == 2 || window.closed_by_user() {
                window.close();
                m.opened.store(0, Release);
                if save(voices, path, true).is_ok() {
                    m.saved.store(1, Release);
                    m.state_error.store(0, Release);
                    dirty = false;
                } else {
                    m.state_error.store(1, Release);
                }
            }
        }
    }
    if window.is_open() {
        window.close();
    }
    if dirty && m.failed.load(Relaxed) == 0 {
        let _ = save(voices, path, false);
    }
}

fn run(
    link: &Arc<Link>,
    path: &Path,
    state: &Path,
    rate: u32,
    frames: usize,
) -> Result<(), Failure> {
    // A previous preset is only ever read for the same path and module digest.
    let saved = if state.metadata().is_ok_and(|s| s.len() <= 64 * 1024 * 1024) {
        fs::read(state).ok()
    } else {
        None
    };
    let m = link.mem();
    let mut initial = None;
    let mut load = || -> Result<Voice, Failure> {
        let mut pl =
            simple::load_plugin_with_settings(path, rate as f64, frames.clamp(256, FRAMES))?;
        let info = pl.info();
        if !info.has_midi_input
            || info.audio_outputs == 0
            || !info.category.to_lowercase().contains("instrument")
        {
            return Err(
                "Нужен инструмент VST3 с входом MIDI и звуковым выходом. Эффекты не подходят."
                    .into(),
            );
        }
        if let Some(data) = initial.as_deref().or(saved.as_deref()) {
            if pl.load_state(data).is_err() {
                m.state_error.store(1, Release)
            } else if saved.is_some() {
                m.saved.store(1, Release)
            }
        }
        pl.start_processing()?;
        if initial.is_none() {
            initial = pl.save_state().ok().filter(|v| !v.is_empty());
        }
        Ok(Arc::new(Mutex::new(pl)))
    };
    let live = load()?;
    if link.done() {
        return Ok(());
    }
    let sample = load()?;
    if link.done() {
        return Ok(());
    }
    let backing = load()?;
    let voices = [sample, backing, live];
    {
        let p = voices[2].lock().unwrap();
        m.pedal
            .store(p.midi_cc_to_parameter(0, 0, 64).is_some() as u32, Relaxed);
        m.has_editor.store(p.has_editor() as u32, Relaxed);
        m.latency.store(p.latency_samples(), Relaxed);
        let info = p.info();
        m.message(&format!("{} · {} {}", info.name, info.vendor, info.version));
    }
    let other = link.clone();
    let rendering = voices.clone();
    let worker = thread::Builder::new()
        .name("VST3 audio".to_owned())
        .spawn(move || {
            if render(&other, &rendering, rate).is_err() {
                other.mem().fault("Инструмент перестал возвращать звук.")
            }
        })?;
    m.ready.store(1, Release);
    editor_loop(link, &voices, state);
    let _ = worker.join();
    for v in &voices {
        let _ = v.lock().unwrap().stop_processing();
    }
    Ok(())
}
pub fn child() {
    let mut line = String::new();
    if io::stdin()
        .lock()
        .take(128 * 1024)
        .read_line(&mut line)
        .is_err()
    {
        return;
    }
    let Ok(init) = serde_json::from_str::<Init>(&line) else {
        return;
    };
    if !super::is_module(&init.path) || !(8000..=384000).contains(&init.rate) {
        return;
    }
    let Ok(link) = Link::receive(init.handles) else {
        return;
    };
    let link = Arc::new(link);
    if link.done() {
        return;
    }
    // Prevent a plugin failure from placing a system crash dialog in front of the lesson.
    unsafe {
        SetErrorMode(SEM_NOGPFAULTERRORBOX | SEM_FAILCRITICALERRORS);
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = CoInitializeEx(ptr::null(), COINIT_APARTMENTTHREADED as u32);
    }
    if let Err(e) = run(&link, &init.path, &init.state, init.rate, init.frames) {
        let s = e.to_string();
        let msg = if s.starts_with("Нужен инструмент") {
            s
        } else {
            "Не удалось запустить VST3. Проверьте разрядность x64, установку и активацию инструмента.".to_owned()
        };
        link.mem().fault(&msg);
    }
}
