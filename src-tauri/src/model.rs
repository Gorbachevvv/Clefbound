use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Part {
    #[default]
    Auto,
    Left,
    Right,
    Back,
    Off,
}

impl Part {
    pub fn hand(self) -> bool {
        matches!(self, Self::Left | Self::Right)
    }
    pub fn index(self) -> usize {
        usize::from(self == Self::Right)
    }
    pub fn includes(self, part: Self) -> bool {
        part.hand() && (self == Self::Auto || self == part)
    }
}

#[derive(Clone, Serialize, Debug)]
pub struct Note {
    pub id: usize,
    pub pitch: u8,
    pub velocity: u8,
    pub lane: usize,
    pub bar: usize,
    pub start: f64,
    pub end: f64,
    pub tail: f64,
    pub part: Part,
    pub finger: u8,
    pub pinned: bool,
    pub edited: bool,
    pub conflict: bool,
}

#[derive(Clone, Serialize, Debug)]
pub struct Lane {
    pub id: usize,
    pub track: usize,
    pub channel: u8,
    pub name: String,
    pub count: usize,
    pub mean: f64,
    pub guess: Part,
    pub choice: Part,
}

#[derive(Clone, Copy, Serialize, Debug)]
pub struct Tempo {
    pub at: f64,
    pub bpm: f64,
}
#[derive(Clone, Copy, Serialize, Debug)]
pub struct Beat {
    pub at: f64,
    pub down: bool,
}
#[derive(Clone, Copy, Serialize, Debug)]
pub struct Bar {
    pub start: f64,
    pub end: f64,
    pub beats: u8,
    pub denom: u16,
    /// Key signature at the downbeat. Negative values denote flats.
    pub fifths: i8,
}
#[derive(Clone, Copy, Serialize, Debug)]
pub struct Pedal {
    pub at: f64,
    pub channel: u8,
    pub down: bool,
}

#[derive(Clone, Serialize, Debug)]
pub struct Song {
    pub key: String,
    pub title: String,
    pub duration: f64,
    pub lanes: Vec<Lane>,
    pub notes: Vec<Note>,
    pub tempos: Vec<Tempo>,
    pub bars: Vec<Bar>,
    pub beats: Vec<Beat>,
    pub pedals: Vec<Pedal>,
    pub alerts: Vec<String>,
}
impl Song {
    pub fn bar_at(&self, ms: f64) -> usize {
        self.bars
            .partition_point(|bar| bar.start <= ms + 0.0001)
            .saturating_sub(1)
    }
    pub fn beat_ms(&self, ms: f64) -> f64 {
        let i = self
            .tempos
            .partition_point(|t| t.at <= ms)
            .saturating_sub(1);
        60_000.0 / self.tempos[i].bpm * 4.0 / f64::from(self.bars[self.bar_at(ms)].denom)
    }
}

#[derive(Default, Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Pin {
    pub part: Part,
    pub finger: u8,
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Edits {
    pub lanes: BTreeMap<usize, Part>,
    pub notes: BTreeMap<usize, Pin>,
}

pub fn key_x(pitch: u8) -> f64 {
    let offsets = [
        0.5, 0.88, 1.5, 2.12, 2.5, 3.5, 3.85, 4.5, 5.0, 5.5, 6.15, 6.5,
    ];
    f64::from(pitch / 12) * 7.0 - 12.0 + offsets[usize::from(pitch % 12)]
}
pub fn black(pitch: u8) -> bool {
    matches!(pitch % 12, 1 | 3 | 6 | 8 | 10)
}
