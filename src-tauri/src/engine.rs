use crate::{
    audio::{KeyInput, Output, Plan},
    model::*,
    score::*,
    session::*,
};
use serde::Serialize;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Paused,
    Count,
    Playing,
    Waiting,
    Ended,
}
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Feedback {
    pub pitch: u8,
    pub grade: Option<Grade>,
    pub wall: f64,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub pass: u64,
    pub wall: f64,
    pub pos: f64,
    pub rate: f64,
    pub until: f64,
    pub phase: Phase,
    pub count: u8,
    pub count_total: u8,
    pub beat_ms: f64,
    pub epoch: f64,
    pub origin: f64,
    pub group: Option<f64>,
    pub expected: Vec<u8>,
    pub done: Vec<u8>,
    pub held: Vec<u8>,
    pub pedal: bool,
    pub feedback: Option<Feedback>,
}
pub struct Engine {
    pub song: Arc<Song>,
    pub progress: Progress,
    pub prefs: Preferences,
    pub pass: u64,
    pub clock: Clock,
    pub running: bool,
    pub ended: bool,
    pub report: Option<Report>,
    pub completed: u64,
    pub output: Output,
    groups: Vec<Group>,
    index: usize,
    attempt: Option<Attempt>,
    held: [bool; 128],
    pedal: bool,
    feedback: Option<Feedback>,
    resume: bool,
    single_range: bool,
    before_preview: Option<(f64, Practice)>,
}
impl Engine {
    pub fn new(
        song: Arc<Song>,
        mut progress: Progress,
        prefs: Preferences,
        output: Output,
        pass: u64,
    ) -> Self {
        progress.normalize(&song);
        output.stop();
        output.configure(&prefs);
        Self {
            song,
            progress,
            prefs,
            pass,
            clock: Clock::default(),
            running: false,
            ended: false,
            report: None,
            completed: 0,
            output,
            groups: vec![],
            index: 0,
            attempt: None,
            held: [false; 128],
            pedal: false,
            feedback: None,
            resume: false,
            single_range: false,
            before_preview: None,
        }
    }
    fn interval(&self) -> (f64, f64) {
        let p = self.progress.practice;
        if self.single_range {
            (p.a, p.b)
        } else {
            p.interval(&self.song)
        }
    }
    pub fn pos(&self, wall: f64) -> f64 {
        if self.running {
            self.clock.position(wall)
        } else {
            self.progress.position
        }
    }
    // Auditioning channels must never replace a lesson bookmark, even if the
    // window closes without sending a final stop-preview message.
    pub fn bookmark(&self, wall: f64) -> Progress {
        let mut p = self.progress.clone();
        (p.position, p.practice) = self
            .before_preview
            .unwrap_or_else(|| (self.pos(wall), p.practice));
        p.practice.preview = None;
        p
    }
    pub fn preview(&mut self, lane: Option<usize>, wall: f64) {
        if let Some(id) = lane {
            let Some(first) = self
                .song
                .notes
                .iter()
                .find(|n| n.lane == id)
                .map(|n| n.start)
            else {
                return;
            };
            if self.before_preview.is_none() {
                self.before_preview = Some((self.pos(wall), self.progress.practice))
            }
            self.seek(first, false, wall);
            self.progress.practice = Practice {
                preview: Some(id),
                mode: Mode::Show,
                hand: Part::Auto,
                stage: 0,
                looping: false,
                metro: false,
                ..self.progress.practice
            };
            self.begin(wall, Some(0));
        } else if let Some((pos, opts)) = self.before_preview.take() {
            self.seek(pos, false, wall);
            self.progress.practice = opts;
        }
    }
    pub fn phase(&self, wall: f64) -> Phase {
        if self.ended {
            Phase::Ended
        } else if !self.running {
            Phase::Paused
        } else if self.clock.count_left(wall) > 0 {
            Phase::Count
        } else if self
            .groups
            .get(self.index)
            .is_some_and(|g| self.clock.raw(wall) >= g.at - 0.001)
        {
            Phase::Waiting
        } else {
            Phase::Playing
        }
    }
    pub fn snapshot_count(&self, wall: f64) -> u8 {
        if self.running {
            self.clock.count_left(wall)
        } else {
            0
        }
    }
    pub fn snapshot(&self, wall: f64) -> Snapshot {
        let phase = self.phase(wall);
        let pos = self.pos(wall);
        let group = self.groups.get(self.index);
        let mut s = Snapshot {
            pass: self.pass,
            wall,
            pos,
            rate: if matches!(phase, Phase::Playing | Phase::Count) {
                self.clock.rate
            } else {
                0.
            },
            epoch: self.clock.epoch,
            origin: self.clock.start,
            until: if self.running { self.clock.limit } else { pos },
            phase,
            count: self.snapshot_count(wall),
            count_total: self.clock.count,
            beat_ms: if self.clock.rate > 0. {
                self.clock.beat / self.clock.rate
            } else {
                0.
            },
            group: group.map(|g| g.at),
            expected: vec![],
            done: vec![],
            held: self
                .held
                .iter()
                .enumerate()
                .filter(|(_, down)| **down)
                .map(|(i, _)| i as u8)
                .collect(),
            pedal: self.pedal,
            feedback: self.feedback,
        };
        if let Some(g) = group {
            s.expected = g.pitches.clone();
            s.done = g.done.clone();
        }
        s
    }
    fn clear_keys(&mut self) {
        self.held.fill(false);
        self.pedal = false;
        self.feedback = None;
        self.output.stop()
    }
    pub fn pause(&mut self, wall: f64) {
        if self.running {
            self.progress.position = self.pos(wall);
            self.resume = true
        }
        self.running = false;
        self.pass += 1;
        self.clear_keys();
    }
    pub fn seek(&mut self, pos: f64, keep_playing: bool, wall: f64) {
        let run = keep_playing && self.running;
        self.pause(wall);
        self.ended = false;
        self.resume = false;
        self.attempt = None;
        self.groups.clear();
        self.index = 0;
        self.single_range = false;
        self.progress.position = pos.clamp(0., self.song.duration);
        if run {
            self.begin(wall, Some(0))
        }
    }
    // The editor already paused audio at pointer-down. Commit only the
    // final cursor position, without playing every intermediate event.
    pub fn scrub(&mut self, pos: f64, play: bool, wall: f64) {
        self.seek(pos, false, wall);
        if play {
            self.begin(wall, Some(0))
        }
    }
    pub fn configure(&mut self, mut next: Practice, wall: f64) {
        next.validate(&self.song);
        let old = self.progress.practice;
        if old == next {
            return;
        }
        let pos = self.pos(wall);
        let playing = self.running;
        // A live tempo adjustment preserves a partly collected chord. Timed
        // and guided passes lock the tempo until the pass has stopped.
        if playing
            && old.speed != next.speed
            && (old.mode == Mode::Timed || old.stage != 0)
            && old.mode == next.mode
            && old.stage == next.stage
        {
            next.speed = old.speed
        }
        if next == old {
            return;
        }
        let tempo_only = Practice {
            speed: next.speed,
            metro: next.metro,
            ..old
        } == next;
        self.progress.practice = next;
        if old.metro != next.metro {
            self.output.metronome(next.metro)
        }
        if tempo_only && (!playing || next.speed == old.speed) {
            return;
        }
        if tempo_only && playing && wall >= self.clock.epoch {
            self.clock.start = pos;
            self.clock.epoch = wall;
            self.clock.rate = next.rate();
            self.clock.count = 0;
            self.pass += 1;
            self.output.shift(self.clock);
            return;
        }
        let single =
            self.single_range && !next.looping && next.stage == 0 && old.preview == next.preview;
        self.seek(pos, false, wall);
        self.single_range = single;
        if playing {
            self.begin(wall, if old.mode != next.mode { None } else { Some(0) })
        }
    }
    pub fn set_prefs(&mut self, mut prefs: Preferences) {
        prefs.validate();
        self.output.configure(&prefs);
        self.prefs = prefs;
    }
    pub fn toggle(&mut self, wall: f64) {
        if self.running {
            self.pause(wall)
        } else {
            self.begin(wall, None)
        }
    }
    pub fn repeat(&mut self, wall: f64) {
        self.seek(self.progress.practice.a, false, wall);
        self.single_range = true;
        self.begin(
            wall,
            Some(if self.progress.practice.mode == Mode::Timed {
                self.prefs.count
            } else {
                self.prefs.loop_count
            }),
        )
    }
    fn begin(&mut self, wall: f64, count: Option<u8>) {
        let opts = self.progress.practice;
        let (a, b) = self.interval();
        let mut start = self.progress.position;
        if start < a - 0.001 || start >= b - 0.001 || self.ended {
            start = a;
            self.resume = false
        }
        let resume = self.resume;
        self.pass += 1;
        self.ended = false;
        self.running = true;
        self.resume = false;
        self.report = None;
        self.progress.position = start;
        if !resume {
            self.index = 0;
            self.attempt =
                (opts.mode == Mode::Timed).then(|| Attempt::new(&self.song, start, b, opts.hand));
            self.groups = if opts.mode == Mode::Study {
                groups(&self.song, start, b, opts.hand)
            } else {
                vec![]
            };
        }
        let count = count.unwrap_or_else(|| {
            if opts.mode == Mode::Timed && !resume {
                self.prefs.count
            } else {
                0
            }
        });
        let beat = self.song.beat_ms(start);
        let epoch = wall
            + self.output.lead()
            + (-self.prefs.audio_offset).max(0.)
            + beat * f64::from(count) / opts.rate();
        self.clock = Clock {
            start,
            epoch,
            rate: opts.rate(),
            limit: self.groups.get(self.index).map_or(b, |g| g.at),
            count,
            beat,
        };
        self.output.start(
            self.clock,
            Arc::new(Plan::from_song(&self.song, opts, start, b)),
        );
    }
    fn advance_gate(&mut self, wall: f64) {
        if let Some(g) = self.groups.get(self.index) {
            if !g.complete() || self.clock.raw(wall) < g.at - 0.001 {
                return;
            }
            self.clock.start = g.at;
            self.clock.epoch = wall;
            self.clock.count = 0;
            self.index += 1;
            self.clock.limit = self
                .groups
                .get(self.index)
                .map_or_else(|| self.interval().1, |g| g.at);
            self.output.shift(self.clock)
        }
    }
    pub fn tick(&mut self, wall: f64) {
        if !self.running {
            return;
        }
        self.advance_gate(wall);
        if self.index < self.groups.len() {
            return;
        }
        let opts = self.progress.practice;
        let grace = if opts.mode == Mode::Timed {
            (self.prefs.tolerance * 2.35).max(260.)
        } else {
            0.
        };
        if wall < self.clock.wall_of(self.clock.limit) + grace {
            return;
        }
        if opts.continuous() {
            let passes = self.clock.wrap(
                wall,
                opts.a,
                self.song.beat_ms(opts.a),
                self.prefs.loop_count,
            );
            self.completed += passes;
            self.pass += passes;
            self.progress.position = opts.a;
            self.held.fill(false);
            self.pedal = false;
            self.feedback = None;
            self.single_range = false;
            return;
        }
        self.running = false;
        self.ended = true;
        self.resume = false;
        self.progress.position = self.clock.limit;
        self.single_range = false;
        self.completed += 1;
        self.clear_keys();
        if let Some(attempt) = self.attempt.take() {
            let report = attempt.finish(&self.song, opts.speed, &self.progress.history);
            self.progress.history.push(report.summary.clone());
            if self.progress.history.len() > 32 {
                self.progress.history.remove(0);
            }
            self.report = Some(report);
        }
        if opts.looping && opts.stage == 0 {
            self.progress.position = opts.a;
            let report = self.report.take();
            self.begin(wall, Some(self.prefs.loop_count));
            self.report = report;
        }
    }
    pub fn input(&mut self, e: KeyInput, wall: f64) {
        self.output.input(e);
        self.register(e, wall);
    }
    pub(crate) fn register(&mut self, e: KeyInput, wall: f64) {
        match e {
            KeyInput::On(key, _) => {
                let duplicate = self.held[key as usize];
                self.held[key as usize] = true;
                let mut grade = None;
                if self.running && !duplicate {
                    let when = wall - self.prefs.score_offset;
                    let raw = self.clock.raw(when);
                    let opts = self.progress.practice;
                    match opts.mode {
                        Mode::Study => {
                            if let Some(g) = self.groups.get_mut(self.index) {
                                if (g.at - raw) / self.clock.rate <= self.prefs.tolerance {
                                    grade = Some(g.take(key));
                                    self.advance_gate(wall)
                                } else {
                                    grade = Some(Grade::Extra)
                                }
                            }
                        }
                        Mode::Timed
                            if raw >= self.clock.start - self.prefs.tolerance * self.clock.rate =>
                        {
                            if let Some(a) = self.attempt.as_mut() {
                                let bar = self
                                    .song
                                    .bar_at(raw.clamp(a.start, (a.end - 0.001).max(a.start)));
                                grade = Some(a.attack(
                                    key,
                                    raw,
                                    self.clock.rate,
                                    self.prefs.tolerance,
                                    bar,
                                ))
                            }
                        }
                        _ => (),
                    }
                }
                self.feedback = Some(Feedback {
                    pitch: key,
                    grade,
                    wall,
                })
            }
            KeyInput::Off(key) => self.held[key as usize] = false,
            KeyInput::Pedal(down) => self.pedal = down,
            KeyInput::Reset => {
                self.held.fill(false);
                self.pedal = false;
                self.feedback = None
            }
        }
    }
}
