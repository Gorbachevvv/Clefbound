use crate::{model::*, score::*};
use serde::{Deserialize, Serialize};

#[derive(Default, Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    #[default]
    Show,
    Study,
    Timed,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Practice {
    pub mode: Mode,
    pub hand: Part,
    pub speed: f64,
    pub a: f64,
    pub b: f64,
    pub looping: bool,
    pub metro: bool,
    pub stage: u8,
    pub preview: Option<usize>,
}
impl Default for Practice {
    fn default() -> Self {
        Self {
            mode: Mode::Show,
            hand: Part::Auto,
            speed: 75.,
            a: 0.,
            b: 0.,
            looping: false,
            metro: false,
            stage: 0,
            preview: None,
        }
    }
}
impl Practice {
    pub fn validate(&mut self, s: &Song) {
        self.speed = self.speed.clamp(25., 150.);
        let min = 20_f64.min(s.duration);
        self.a = self.a.clamp(0., s.duration - min);
        if self.b <= 0. {
            self.b = s.bars.get(1).unwrap_or(&s.bars[0]).end
        }
        self.b = self.b.clamp((self.a + min).min(s.duration), s.duration);
        self.stage = self.stage.min(5);
        if !self.hand.hand() {
            self.hand = Part::Auto
        }
        self.preview = self.preview.filter(|&i| i < s.lanes.len());
    }
    pub fn interval(self, s: &Song) -> (f64, f64) {
        if self.looping || self.stage != 0 {
            (self.a, self.b)
        } else {
            (0., s.duration)
        }
    }
    pub fn rate(self) -> f64 {
        self.speed / 100.
    }
    pub fn continuous(self) -> bool {
        self.mode == Mode::Show && self.looping && self.stage == 0 && self.preview.is_none()
    }
}

#[derive(Default, Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum NoteNames {
    #[default]
    Solfege,
    Letters,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    pub language: String,
    pub auto_update: bool,
    pub device: String,
    pub monitor: bool,
    pub sample: f32,
    pub backing: f32,
    pub live: f32,
    pub click: f32,
    pub count: u8,
    pub loop_count: u8,
    pub tolerance: f64,
    pub audio_offset: f64,
    pub visual_offset: f64,
    pub score_offset: f64,
    pub hands: bool,
    pub digits: bool,
    pub effects: bool,
    pub guides: bool,
    pub black_key_lanes: bool,
    pub pedal_marks: bool,
    pub opacity: f64,
    pub note_names: NoteNames,
    pub show_note_names: bool,
    pub show_sheet: bool,
    pub light_sheet: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            language: String::new(),
            auto_update: true,
            device: String::new(),
            monitor: false,
            sample: 0.76,
            backing: 0.40,
            live: 0.72,
            click: 0.35,
            count: 4,
            loop_count: 1,
            tolerance: 150.,
            audio_offset: 0.,
            visual_offset: 0.,
            score_offset: 0.,
            hands: true,
            digits: true,
            effects: true,
            guides: true,
            black_key_lanes: true,
            pedal_marks: true,
            opacity: 0.65,
            note_names: NoteNames::default(),
            show_note_names: true,
            show_sheet: false,
            light_sheet: false,
        }
    }
}
impl Preferences {
    pub fn validate(&mut self) {
        self.sample = self.sample.clamp(0., 1.);
        self.backing = self.backing.clamp(0., 1.);
        self.live = self.live.clamp(0., 1.);
        self.click = self.click.clamp(0., 1.);
        self.count = self.count.min(8);
        self.loop_count = self.loop_count.min(8);
        self.tolerance = self.tolerance.clamp(40., 350.);
        self.audio_offset = self.audio_offset.clamp(-200., 200.);
        self.visual_offset = self.visual_offset.clamp(-250., 250.);
        self.score_offset = self.score_offset.clamp(-300., 300.);
        self.opacity = self.opacity.clamp(0.12, 1.);
    }
}
#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Progress {
    pub position: f64,
    pub practice: Practice,
    pub edits: Edits,
    pub history: Vec<Summary>,
}
impl Progress {
    pub fn normalize(&mut self, s: &Song) {
        self.practice.preview = None;
        self.practice.validate(s);
        self.position = self.position.clamp(0., s.duration);
        self.edits.lanes.retain(|&id, _| id < s.lanes.len());
        self.edits.notes.retain(|&id, _| id < s.notes.len());
    }
}
#[derive(Clone, Copy, Default, Debug)]
pub struct Clock {
    pub start: f64,
    pub epoch: f64,
    pub rate: f64,
    pub limit: f64,
    pub count: u8,
    pub beat: f64,
}
impl Clock {
    pub fn raw(&self, wall: f64) -> f64 {
        self.start + (wall - self.epoch) * self.rate
    }
    pub fn position(&self, wall: f64) -> f64 {
        self.raw(wall).max(self.start).min(self.limit)
    }
    pub fn count_left(&self, wall: f64) -> u8 {
        if wall >= self.epoch || self.count == 0 {
            0
        } else {
            (((self.epoch - wall) * self.rate / self.beat).ceil() as u8).min(self.count)
        }
    }
    pub fn wall_of(&self, ms: f64) -> f64 {
        self.epoch + (ms - self.start) / self.rate
    }
    // Audio renders into the future while the transport shows the present.
    // Both advance from the same deadline, never from the wake-up time.
    pub fn wrap(&mut self, wall: f64, a: f64, beat: f64, count: u8) -> u64 {
        let boundary = self.wall_of(self.limit);
        let rest = beat * f64::from(count) / self.rate;
        let period = (self.limit - a) / self.rate + rest;
        let missed = ((wall - boundary).max(0.) / period).floor();
        self.epoch = boundary + missed * period + rest;
        self.start = a;
        self.beat = beat;
        self.count = count;
        1 + missed as u64
    }
}
