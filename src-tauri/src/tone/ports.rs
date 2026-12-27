//! Software instruments and virtual cables only. Never open a keyboard
//! or mirror an input back to its own port. The dedicated sender clocks the
//! score against the future WASAPI timestamp; live notes bypass that delay.
use super::bridge::*;
use crate::audio::Mono;
use midir::{MidiOutput, MidiOutputConnection, MidiOutputPort};
use std::{
    collections::VecDeque,
    sync::{
        Arc,
        atomic::Ordering::{Relaxed, Release},
    },
    thread,
    time::{Duration, Instant},
};

pub fn virtual_name(name: &str) -> bool {
    let n = name.to_lowercase();
    [
        "iac driver",
        "midi through",
        "loopmidi",
        "loopbe",
        "loopback",
        "virtual midi",
        "virtualmidi",
        "midi yoke",
        "midiyoke",
        "clefbound",
        "midi cable",
        "bome midi",
        "виртуальн",
    ]
    .iter()
    .any(|w| n.contains(w))
}
fn allowed(name: &str, id: &str) -> bool {
    let tag = format!("{name} {id}").to_lowercase();
    if [
        "casio",
        "privia",
        "px-150",
        "usb",
        "bluetooth",
        "bthenum",
        "vid_07cf",
        "ksaggregate",
    ]
    .iter()
    .any(|s| tag.contains(s))
    {
        return false;
    }
    name.eq_ignore_ascii_case("Microsoft GS Wavetable Synth") || virtual_name(&tag)
}
fn outputs(midi: &MidiOutput) -> Vec<(String, MidiOutputPort)> {
    midi.ports()
        .into_iter()
        .filter_map(|p| {
            let name = midi.port_name(&p).ok()?;
            allowed(&name, &p.id()).then_some((name, p))
        })
        .collect()
}
pub fn names() -> Vec<String> {
    MidiOutput::new("Clefbound")
        .map(|m| outputs(&m).into_iter().map(|(n, _)| n).collect())
        .unwrap_or_default()
}

struct Sender {
    // One MIDI channel per lesson bus. Sending CC7 preserves note velocity.
    gains: [Option<u8>; 3],
    held: [[bool; 128]; 3],
    pedal: bool,
}
impl Sender {
    fn clear(&mut self, port: &mut impl SendMidi, bus: usize) -> Result<(), ()> {
        let ch = bus as u8;
        port.emit([0xb0 | ch, 64, 0])?;
        if bus == 2 {
            self.pedal = false;
        }
        for (k, key) in self.held[bus].iter_mut().enumerate() {
            if std::mem::take(key) {
                port.emit([0x80 | ch, k as u8, 0])?
            }
        }
        port.emit([0xb0 | ch, 123, 0])?;
        port.emit([0xb0 | ch, 120, 0])
    }
    fn event(&mut self, port: &mut impl SendMidi, e: Event) -> Result<(), ()> {
        if e.bus == ALL {
            for i in 0..3 {
                self.clear(port, i)?;
            }
            return Ok(());
        }
        let bus = e.bus as usize;
        match e.kind {
            CLEAR => self.clear(port, bus)?,
            PEDAL => {
                self.pedal = e.value != 0;
                port.emit([0xb0 | e.bus, 64, e.value])?
            }
            NOTE => {
                let old = &mut self.held[bus][e.key as usize];
                if *old {
                    port.emit([0x80 | e.bus, e.key, 0])?
                }
                *old = e.value != 0;
                if *old {
                    port.emit([0x90 | e.bus, e.key, e.value])?
                }
            }
            _ => (),
        }
        Ok(())
    }
    fn volume(&mut self, port: &mut impl SendMidi, bus: usize, gain: f32) -> Result<(), ()> {
        let volume = (gain.clamp(0., 1.) * 127.).round() as u8;
        if self.gains[bus] != Some(volume) {
            self.gains[bus] = Some(volume);
            port.emit([0xb0 | bus as u8, 7, volume])?;
        }
        Ok(())
    }
}
impl Default for Sender {
    fn default() -> Self {
        Self {
            gains: [None; 3],
            held: [[false; 128]; 3],
            pedal: false,
        }
    }
}
trait SendMidi {
    fn emit(&mut self, bytes: [u8; 3]) -> Result<(), ()>;
}
impl SendMidi for MidiOutputConnection {
    fn emit(&mut self, bytes: [u8; 3]) -> Result<(), ()> {
        self.send(&bytes).map_err(|_| ())
    }
}
fn pump(
    link: &Link,
    mono: Mono,
    rate: u32,
    port: &mut MidiOutputConnection,
    tx: &mut Sender,
    name: &str,
) -> Result<(), ()> {
    let m = link.mem();
    let mut pending = VecDeque::<(f64, Event)>::with_capacity(256);
    let mut checked = Instant::now();
    m.message(name);
    m.ready.store(1, Release);
    while !link.done() {
        while let Some((id, b)) = m.next() {
            for i in 0..3 {
                tx.volume(port, i, b.gain(i))?
            }
            for e in b.events() {
                let at = b.target() + e.frame as f64 * 1000. / rate as f64;
                // Transport resets flush all notes not yet delivered. A loop
                // boundary is instead sent at the same deadline as the attack.
                if e.kind == CLEAR && e.bus == ALL && e.key == 1 {
                    pending.clear();
                }
                if e.bus == 2 || (e.kind == CLEAR && e.key == 1) {
                    tx.event(port, e)?;
                    m.record(e.bus.min(2) as usize, e);
                } else {
                    pending.push_back((at, e));
                }
            }
            m.finish(id);
        }
        while pending.front().is_some_and(|(at, _)| *at <= mono.now()) {
            let (_, e) = pending.pop_front().unwrap();
            tx.event(port, e)?;
            m.record(e.bus.min(2) as usize, e);
        }
        m.held.store(
            tx.held.iter().flatten().filter(|&&b| b).count() as u32,
            Relaxed,
        );
        if checked.elapsed() > Duration::from_secs(2) {
            if !names().iter().any(|s| s == name) {
                return Err(());
            }
            checked = Instant::now();
        }
        let wait = pending
            .front()
            .map_or(30., |(due, _)| (*due - mono.now()).clamp(0., 25.));
        if wait < 1. {
            thread::sleep(Duration::from_micros((wait * 950.) as u64))
        } else {
            link.wait(wait as u32)
        }
    }
    Ok(())
}
pub fn start(
    name: &str,
    link: Arc<Link>,
    mono: Mono,
    rate: u32,
) -> Result<thread::JoinHandle<()>, String> {
    let midi = MidiOutput::new("Clefbound").map_err(|_| "Выход MIDI недоступен.")?;
    let ports = outputs(&midi);
    let mut matches = ports.iter().filter(|(n, _)| n == name);
    let (_, port) = matches
        .next()
        .ok_or("Программный выход отключён. Проверьте виртуальный порт.")?;
    if matches.next().is_some() {
        return Err("У нескольких портов одинаковое имя. Переименуйте виртуальный порт.".into());
    }
    let mut port = midi
        .connect(port, "Clefbound")
        .map_err(|_| "Не удалось открыть выход MIDI. Проверьте порт в другом приложении.")?;
    let name = name.to_owned();
    Ok(thread::spawn(move || {
        let mut tx = Sender::default();
        if pump(&link, mono, rate, &mut port, &mut tx, &name).is_err() {
            link.mem().fault("Пропал программный MIDI-выход.")
        }
        for i in 0..3 {
            let _ = tx.clear(&mut port, i);
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hardware_ports_are_excluded() {
        for n in [
            "CASIO USB-MIDI",
            "Clefbound Privia",
            "PX-150",
            "MIDI OUT",
            "KORG",
            "Loopback USB",
        ] {
            assert!(!allowed(n, ""))
        }
        assert!(!allowed("virtual midi", r"\\?\USB#VID_07CF"));
        assert!(allowed("loopMIDI Port", ""));
        assert!(allowed("Clefbound", ""));
        assert!(allowed("Keys", "ROOT#teVirtualMIDI"));
    }
    impl SendMidi for Vec<[u8; 3]> {
        fn emit(&mut self, bytes: [u8; 3]) -> Result<(), ()> {
            self.push(bytes);
            Ok(())
        }
    }
    #[test]
    fn repeated_keys_pedal_and_bus_gains() {
        let mut out = Sender::default();
        let mut trace = vec![];
        let e = Event {
            frame: 0,
            bus: 2,
            kind: NOTE,
            key: 55,
            value: 97,
        };
        out.volume(&mut trace, 2, 0.5).unwrap();
        out.volume(&mut trace, 2, 0.5).unwrap();
        out.event(&mut trace, e).unwrap();
        out.event(&mut trace, e).unwrap();
        out.event(
            &mut trace,
            Event {
                kind: PEDAL,
                value: 127,
                ..e
            },
        )
        .unwrap();
        out.event(
            &mut trace,
            Event {
                kind: CLEAR,
                bus: ALL,
                ..e
            },
        )
        .unwrap();
        assert_eq!(
            &trace[..5],
            &[
                [178, 7, 64],
                [146, 55, 97],
                [130, 55, 0],
                [146, 55, 97],
                [178, 64, 127]
            ]
        );
        assert_eq!(
            &trace[trace.len() - 4..],
            &[[178, 64, 0], [130, 55, 0], [178, 123, 0], [178, 120, 0]]
        );
        assert!(!out.pedal && out.held.iter().flatten().all(|h| !*h));
    }
}
