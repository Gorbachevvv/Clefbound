use crate::audio::{KeyInput, Mono, decode};
use crossbeam_channel::{Receiver, Sender};
use midir::{MidiInput, MidiInputConnection};
use serde::Serialize;
use std::{thread, time::Duration};

#[derive(Clone, Default, Debug, Serialize, PartialEq)]
pub struct Ports {
    pub names: Vec<String>,
    pub connected: Option<String>,
    pub problem: Option<String>,
}
pub enum Incoming {
    Wake,
    Midi(KeyInput, f64),
    Screen(u128, f64),
    Devices(Ports),
}
pub fn ingest(tx: &Sender<Incoming>, stamp: f64, bytes: &[u8]) {
    if let Some(event) = decode(bytes) {
        let _ = tx.send(Incoming::Midi(event, stamp));
    }
}
pub fn choose(names: &[String], preferred: &str) -> Option<usize> {
    if preferred == "-" {
        return None;
    }
    if !preferred.is_empty() {
        return names.iter().position(|n| n == preferred);
    }
    let casio = names.iter().position(|n| {
        let v = n.to_lowercase();
        v.contains("casio") || v.contains("px-150") || v.contains("privia")
    });
    casio.or_else(|| {
        names
            .iter()
            .position(|name| !crate::tone::ports::virtual_name(name))
    })
}
pub fn watch(mono: Mono, tx: Sender<Incoming>, rx: Receiver<String>, mut preferred: String) {
    thread::spawn(move || {
        let mut connection: Option<MidiInputConnection<()>> = None;
        let mut status = Ports::default();
        loop {
            let mut next = Ports::default();
            match MidiInput::new("Clefbound") {
                Ok(input) => {
                    let ports = input.ports();
                    next.names = ports
                        .iter()
                        .map(|p| input.port_name(p).unwrap_or_else(|_| "MIDI".to_owned()))
                        .collect();
                    let index = choose(&next.names, &preferred).filter(|&i| {
                        !preferred.is_empty() || !crate::tone::ports::virtual_name(&ports[i].id())
                    });
                    let desired = index.map(|i| next.names[i].clone());
                    if desired != status.connected || connection.is_none() {
                        drop(connection.take());
                        if let Some(i) = index {
                            let sink = tx.clone();
                            match input.connect(&ports[i],"Урок", move|_,data,_|ingest(&sink,mono.now(),data),()){
                                Ok(c)=>{connection=Some(c);next.connected=desired},
                                Err(_)=>next.problem=Some("Не удалось открыть MIDI-вход. Закройте другие программы, которые его используют.".into())
                            }
                        }
                    } else {
                        next.connected = desired
                    }
                }
                Err(e) => {
                    next.problem = Some(format!("Вход MIDI недоступен. {e}"));
                    drop(connection.take())
                }
            }
            if status != next {
                status = next;
                if tx.send(Incoming::Devices(status.clone())).is_err() {
                    break;
                }
            }
            match rx.recv_timeout(Duration::from_millis(850)) {
                Ok(name) => preferred = name,
                Err(crossbeam_channel::RecvTimeoutError::Disconnected) => break,
                _ => (),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selection_respects_explicit_input_and_avoids_midi_feedback() {
        let list = ["loopMIDI Port", "Other keyboard", "2- CASIO USB-MIDI"].map(str::to_owned);
        assert_eq!(choose(&list, ""), Some(2));
        assert_eq!(choose(&list, "Other keyboard"), Some(1));
        assert_eq!(choose(&list, "-"), None);
        assert_eq!(choose(&list[..2], "2- CASIO USB-MIDI"), None);
        assert_eq!(choose(&list[..2], ""), Some(1));
        assert_eq!(choose(&list[..1], ""), None);
        assert_eq!(choose(&list[..1], "loopMIDI Port"), Some(0));
        assert_eq!(choose(&[], ""), None);
    }
}
