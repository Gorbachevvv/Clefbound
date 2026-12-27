//! The WASAPI callback only consumes bounded commands and a sorted score.
//! It owns all voices. Parsing, allocation of schedules, dropping old schedules,
//! session management and IPC happen on other threads.
use crate::tone::bridge::{ALL, Link};
use crate::{model::*, session::*};
#[cfg(windows)]
#[path = "audio_driver.rs"]
pub(crate) mod driver;
#[cfg(not(windows))]
pub(crate) mod driver {
    use super::{AudioStatus, Mono, Output, Path};
    pub fn names() -> Vec<String> {
        Vec::new()
    }
    pub fn open(
        bank: &Path,
        _: &str,
        mono: Mono,
        out: Output,
    ) -> Result<(cpal::Stream, AudioStatus), String> {
        super::start(bank, mono, out)
    }
}
#[path = "audio_external.rs"]
mod external;
use cpal::{
    self, FromSample, SizedSample,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use crossbeam_queue::ArrayQueue;
use external::External;
use rustysynth::{SoundFont, Synthesizer, SynthesizerSettings};
use serde::Serialize;
use std::{
    fs::File,
    io::BufReader,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
    },
    time::Instant,
};

#[cfg(test)]
#[path = "audio_tests.rs"]
mod tests;

#[derive(Clone, Copy)]
pub struct Mono(Instant);
impl Default for Mono {
    fn default() -> Self {
        Self(Instant::now())
    }
}
impl Mono {
    pub fn now(self) -> f64 {
        self.0.elapsed().as_secs_f64() * 1000.
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum KeyInput {
    On(u8, u8),
    Off(u8),
    Pedal(bool),
    Reset,
}
pub fn decode(bytes: &[u8]) -> Option<KeyInput> {
    let &[status, key, value, ..] = bytes else {
        return None;
    };
    if key > 127 || value > 127 {
        return None;
    }
    match status & 0xf0 {
        0x90 if value > 0 => Some(KeyInput::On(key, value)),
        0x90 | 0x80 => Some(KeyInput::Off(key)),
        0xb0 if key == 64 => Some(KeyInput::Pedal(value >= 64)),
        0xb0 if key == 123 || key == 120 => Some(KeyInput::Reset),
        _ => None,
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Mix {
    pub monitor: bool,
    pub gains: [f32; 4],
    pub offset: f64,
    loop_count: u8,
}
impl From<&Preferences> for Mix {
    fn from(p: &Preferences) -> Self {
        Self {
            monitor: p.monitor,
            gains: [p.sample, p.backing, p.live, p.click],
            offset: p.audio_offset,
            loop_count: p.loop_count,
        }
    }
}
#[derive(Clone, Copy, Debug)]
struct Event {
    at: f64,
    bus: usize,
    key: u8,
    vel: u8,
    id: usize,
}
#[derive(Debug)]
struct Cycle {
    a: f64,
    beat: f64,
}
#[derive(Default, Debug)]
pub struct Plan {
    events: Vec<Event>,
    prime: Vec<Event>,
    metro: bool,
    cycle: Option<Cycle>,
    partial: Option<Vec<Event>>,
    skip: usize,
}
impl Plan {
    fn initial(&self, first_pass: bool) -> &[Event] {
        if first_pass && let Some(partial) = &self.partial {
            partial
        } else {
            &self.prime
        }
    }
    pub fn from_song(song: &Song, opts: Practice, start: f64, end: f64) -> Self {
        let mut plan = Plan::default();
        let first = if opts.continuous() && opts.a < end && start >= opts.a {
            plan.cycle = Some(Cycle {
                a: opts.a,
                beat: song.beat_ms(opts.a),
            });
            if start > opts.a + 0.001 {
                plan.partial = Some(vec![])
            }
            opts.a
        } else {
            start
        };
        for n in &song.notes {
            if n.start >= end {
                break;
            }
            if n.tail <= first {
                continue;
            }
            let bus = if let Some(lane) = opts.preview {
                if n.lane != lane {
                    continue;
                }
                0
            } else if n.part == Part::Off {
                continue;
            } else if opts.hand.includes(n.part) {
                if opts.mode != Mode::Show {
                    continue;
                }
                0
            } else {
                1
            };
            let ev = Event {
                at: n.start,
                bus,
                key: n.pitch,
                vel: n.velocity,
                id: n.id + 1,
            };
            let prime = Event {
                at: first,
                vel: (n.velocity as f32 * 0.68) as u8,
                ..ev
            };
            if let Some(partial) = &mut plan.partial
                && n.start < start - 0.001
                && n.tail > start
            {
                partial.push(Event { at: start, ..prime });
            }
            if n.start < first - 0.001 {
                plan.prime.push(prime);
            } else {
                plan.events.push(ev)
            }
            plan.events.push(Event {
                at: n.tail.min(end),
                vel: 0,
                ..ev
            });
        }
        plan.metro = opts.metro;
        {
            let i = song.beats.partition_point(|b| b.at < first - 0.001);
            for b in song.beats[i..].iter().take_while(|b| b.at < end) {
                plan.events.push(Event {
                    at: b.at,
                    bus: 3,
                    key: u8::from(b.down),
                    vel: 1,
                    id: 0,
                })
            }
        }
        plan.events
            .sort_unstable_by(|a, b| a.at.total_cmp(&b.at).then(a.vel.cmp(&b.vel)));
        plan.skip = plan.events.partition_point(|e| e.at < start - 0.001);
        plan
    }
}
enum Message {
    Instrument(Option<Arc<Link>>),
    Start(Clock, Arc<Plan>),
    Move(Clock),
    Stop,
    Metro(bool),
    Mix(Mix),
    Input(KeyInput),
    Screen(KeyInput),
}
#[derive(Default)]
pub struct Metrics {
    latency_us: AtomicU64,
    block_frames: AtomicU64,
    peak: AtomicU64,
    callbacks: AtomicU64,
    xruns: AtomicU64,
    errors: AtomicU64,
    gaps: AtomicU64,
    queue_full: AtomicU64,
    reset: AtomicBool,
    switching: AtomicBool,
}
#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AudioStatus {
    pub device: String,
    pub driver: String,
    pub instrument_ms: f64,
    pub rate: u32,
    pub latency: f64,
    pub frames: u64,
    pub callbacks: u64,
    pub xruns: u64,
    pub errors: u64,
    pub gaps: u64,
    pub peak: f64,
    pub queue_full: u64,
    pub problem: Option<String>,
}
#[derive(Clone)]
pub struct Output {
    queue: Arc<ArrayQueue<Message>>,
    retired: Arc<ArrayQueue<Arc<Plan>>>,
    unplugged: Arc<ArrayQueue<Arc<Link>>>,
    extra_us: Arc<AtomicU64>,
    stats: Arc<Metrics>,
}
impl Default for Output {
    fn default() -> Self {
        Self {
            queue: Arc::new(ArrayQueue::new(2048)),
            retired: Arc::new(ArrayQueue::new(2048)),
            unplugged: Arc::new(ArrayQueue::new(2048)),
            extra_us: Arc::default(),
            stats: Arc::default(),
        }
    }
}
impl Output {
    fn push(&self, msg: Message) {
        while self.unplugged.pop().is_some() {}
        while self.retired.pop().is_some() {}
        if self.queue.push(msg).is_err() {
            self.stats.queue_full.fetch_add(1, Relaxed);
            self.stats.reset.store(true, Relaxed);
        }
    }
    pub fn status(&self, mut base: AudioStatus) -> AudioStatus {
        let m = &self.stats;
        base.instrument_ms = self.extra_us.load(Relaxed) as f64 / 1000.;
        base.frames = m.block_frames.load(Relaxed);
        base.callbacks = m.callbacks.load(Relaxed);
        base.latency = m.latency_us.load(Relaxed) as f64 / 1000.;
        base.xruns = m.xruns.load(Relaxed);
        base.gaps = m.gaps.load(Relaxed);
        base.errors = m.errors.load(Relaxed);
        base.peak = m.peak.load(Relaxed) as f64 / 1e6;
        base.queue_full = m.queue_full.load(Relaxed);
        base
    }
    pub fn lead(&self) -> f64 {
        (self.stats.latency_us.load(Relaxed) + self.extra_us.load(Relaxed)) as f64 / 1000. + 12.
    }
    // Called on the output controller after the predecessor has been dropped.
    // Discard the previous sink's events and reset counters for the new device.
    pub(crate) fn reset_device(&self, prefs: &Preferences) {
        while self.queue.pop().is_some() {}
        let m = &self.stats;
        for field in [
            &m.callbacks,
            &m.block_frames,
            &m.latency_us,
            &m.peak,
            &m.xruns,
            &m.errors,
            &m.gaps,
            &m.queue_full,
            &self.extra_us,
        ] {
            field.store(0, Relaxed);
        }
        m.reset.store(false, Relaxed);
        self.configure(prefs);
    }
    pub(crate) fn attach(&self, link: Option<Arc<Link>>) {
        // Never acknowledge a new instrument while the mixer is still
        // routed to its predecessor, even in a flood of MIDI input.
        if self.queue.force_push(Message::Instrument(link)).is_some() {
            self.stats.queue_full.fetch_add(1, Relaxed);
            self.stats.reset.store(true, Relaxed);
        }
    }
    pub(crate) fn switching(&self, loading: bool) {
        self.stats.switching.store(loading, Relaxed);
    }
    pub(crate) fn is_switching(&self) -> bool {
        self.stats.switching.load(Relaxed)
    }
    pub(crate) fn audition(&self, now: f64) {
        let note = Event {
            at: 0.,
            bus: 0,
            key: 60,
            vel: 72,
            id: 1,
        };
        self.start(
            Clock {
                epoch: now + self.lead(),
                rate: 1.,
                limit: 550.,
                beat: 500.,
                ..Default::default()
            },
            Arc::new(Plan {
                events: vec![
                    note,
                    Event {
                        at: 460.,
                        vel: 0,
                        ..note
                    },
                ],
                ..Default::default()
            }),
        )
    }
    pub fn start(&self, clock: Clock, plan: Arc<Plan>) {
        self.push(Message::Start(clock, plan))
    }
    pub fn shift(&self, clock: Clock) {
        self.push(Message::Move(clock))
    }
    pub fn stop(&self) {
        self.push(Message::Stop)
    }
    pub fn metronome(&self, on: bool) {
        self.push(Message::Metro(on))
    }
    pub fn configure(&self, p: &Preferences) {
        self.push(Message::Mix(Mix::from(p)))
    }
    pub fn input(&self, e: KeyInput) {
        self.play_input(e, false)
    }
    pub(crate) fn play_input(&self, e: KeyInput, screen: bool) {
        // A newly opened device may still be restoring a VST3. Don't
        // start a note on its temporary piano or on the outgoing patch.
        // Always forward releases, so cancel cannot strand a held key.
        if self.is_switching() && matches!(e, KeyInput::On(..) | KeyInput::Pedal(true)) {
            return;
        }
        self.push(if screen {
            Message::Screen(e)
        } else {
            Message::Input(e)
        })
    }
}
const BLOCK: usize = 32;
struct Mixer {
    out: Output,
    external: External,
    rate: f64,
    synth: [Synthesizer; 3],
    mix: Mix,
    clock: Clock,
    plan: Option<Arc<Plan>>,
    prime: bool,
    first_pass: bool,
    cursor: usize,
    count_index: u8,
    released: bool,
    last: [[usize; 128]; 2],
    click_left: usize,
    click_freq: f32,
    metro: bool,
    next_sample: f64,
}
impl Mixer {
    fn new(out: Output, rate: u32, bank: Arc<SoundFont>) -> Result<Self, String> {
        let mut settings = SynthesizerSettings::new(rate as i32);
        settings.block_size = BLOCK;
        settings.maximum_polyphony = 96;
        settings.enable_reverb_and_chorus = false;
        let make = || Synthesizer::new(&bank, &settings).map_err(|e| e.to_string());
        let mut synth = [make()?, make()?, make()?];
        for s in &mut synth {
            s.set_master_volume(0.82)
        }
        Ok(Self {
            out,
            external: External::default(),
            rate: rate as f64,
            synth,
            mix: Mix::from(&Preferences::default()),
            clock: Clock::default(),
            plan: None,
            prime: false,
            first_pass: true,
            cursor: 0,
            count_index: 0,
            released: false,
            last: [[0; 128]; 2],
            click_left: 0,
            click_freq: 0.,
            metro: false,
            next_sample: 0.,
        })
    }
    fn clear_voices(&mut self) {
        self.external.clear(ALL, false);
        for synth in &mut self.synth {
            synth.reset()
        }
        self.last = [[0; 128]; 2];
        self.click_left = 0;
    }
    fn silence(&mut self) {
        self.clear_voices();
        self.external.clear(ALL, true);
        if let Some(old) = self.plan.take() {
            let _ = self.out.retired.push(old);
        }
    }
    fn apply(&mut self, m: Message) {
        match m {
            Message::Instrument(link) => {
                self.external.attach(link, &self.out);
                self.silence()
            }
            Message::Start(clock, plan) => {
                self.metro = plan.metro;
                self.silence();
                self.clock = clock;
                self.cursor = plan.skip;
                self.plan = Some(plan);
                self.first_pass = true;
                self.count_index = 0;
                self.prime = true;
                self.released = false;
            }
            Message::Move(clock) => {
                self.clock = clock;
                self.count_index = clock.count;
                self.released = false
            }
            Message::Stop => self.silence(),
            Message::Metro(on) => self.metro = on,
            Message::Mix(mix) => {
                if self.mix.monitor && !mix.monitor {
                    self.external.clear(2, true);
                    self.synth[2].reset()
                }
                self.mix = mix
            }
            // Monitoring applies only to the physical instrument, which may
            // have its own speakers. Screen keys always use the selected voice.
            Message::Input(_) if !self.mix.monitor => (),
            Message::Input(e) | Message::Screen(e) => {
                if self.external.enabled() {
                    match e {
                        KeyInput::On(k, v) => self.external.note(2, k, v),
                        KeyInput::Off(k) => self.external.note(2, k, 0),
                        KeyInput::Pedal(down) => self.external.sustain(down),
                        KeyInput::Reset => self.external.clear(2, true),
                    }
                    return;
                }
                let s = &mut self.synth[2];
                match e {
                    KeyInput::On(k, v) => s.note_on(0, k.into(), v.into()),
                    KeyInput::Off(k) => s.note_off(0, k.into()),
                    KeyInput::Pedal(down) => {
                        s.process_midi_message(0, 0xb0, 64, if down { 127 } else { 0 })
                    }
                    KeyInput::Reset => s.reset(),
                }
            }
        }
    }
    fn click(&mut self, accent: bool) {
        self.click_left = (self.rate * 0.033) as usize;
        self.click_freq = if accent { 1520. } else { 1070. };
    }
    fn event(&mut self, ev: Event) {
        if ev.bus == 3 {
            if self.metro {
                self.click(ev.key > 0)
            }
            return;
        }
        let slot = &mut self.last[ev.bus][ev.key as usize];
        let s = &mut self.synth[ev.bus];
        if ev.vel > 0 {
            if *slot != 0 && !self.external.enabled() {
                s.note_off(0, ev.key.into())
            }
            *slot = ev.id;
            if self.external.enabled() {
                self.external.note(ev.bus, ev.key, ev.vel)
            } else {
                s.note_on(0, ev.key.into(), ev.vel.into())
            }
        } else if *slot == ev.id {
            if self.external.enabled() {
                self.external.note(ev.bus, ev.key, 0)
            } else {
                s.note_off(0, ev.key.into());
            }
            *slot = 0
        }
    }
    fn schedule(&mut self, wall: f64) {
        if self.plan.is_none() {
            return;
        }
        let wall = wall - self.mix.offset;
        if wall >= self.clock.wall_of(self.clock.limit)
            && let Some(cycle) = &self.plan.as_ref().unwrap().cycle
        {
            self.clock
                .wrap(wall, cycle.a, cycle.beat, self.mix.loop_count);
            self.clear_voices();
            self.first_pass = false;
            self.cursor = 0;
            self.count_index = 0;
            self.prime = true;
            self.released = false;
        }
        let c = self.clock;
        let pos = c.raw(wall);
        while self.count_index < c.count
            && pos >= c.start - (c.count - self.count_index) as f64 * c.beat
        {
            self.click(self.count_index == 0);
            self.count_index += 1;
        }
        if pos < c.start {
            return;
        }
        if self.prime {
            self.prime = false;
            let len = self.plan.as_ref().unwrap().initial(self.first_pass).len();
            for i in 0..len {
                let ev = self.plan.as_ref().unwrap().initial(self.first_pass)[i];
                self.event(ev)
            }
        }
        let max = pos.min(c.limit) + 0.001;
        while let Some(&ev) = self.plan.as_ref().unwrap().events.get(self.cursor) {
            if ev.at > max {
                break;
            }
            self.event(ev);
            self.cursor += 1;
        }
        if !self.released && pos > c.limit + c.rate * 120. {
            self.released = true;
            if self.external.enabled() {
                // A wait releases the keys but leaves the damper resonance
                // to the instrument. A pause/seek above is a hard reset.
                for (bus, keys) in self.last.iter_mut().enumerate() {
                    for (pitch, id) in keys.iter_mut().enumerate() {
                        if std::mem::take(id) != 0 {
                            self.external.note(bus, pitch as u8, 0)
                        }
                    }
                }
            }
            for s in &mut self.synth[..2] {
                s.note_off_all(false)
            }
        }
    }
    fn render<T: SizedSample + FromSample<f32>>(
        &mut self,
        data: &mut [T],
        channels: usize,
        now: f64,
        latency: f64,
    ) {
        while let Some(m) = self.out.queue.pop() {
            self.apply(m)
        }
        if self.out.stats.reset.swap(false, Relaxed) {
            self.silence()
        }
        let prediction = now + latency;
        let drift = prediction - self.next_sample;
        if self.next_sample > 0. && drift > 18. {
            self.out.stats.gaps.fetch_add(1, Relaxed);
        }
        // Sample count drives progression. Nudge the mapping to the DAC clock,
        // starting a fresh epoch only on a device discontinuity.
        if self.next_sample == 0. || drift.abs() > 18. {
            self.next_sample = prediction
        } else {
            self.next_sample += drift * 0.045
        }
        let mut peak = 0.0f32;
        let extra = self.external.begin(data.len() / channels, self.rate);
        self.out.extra_us.store((extra * 1000.) as u64, Relaxed);
        let target = self.next_sample;
        for (index, chunk) in data.chunks_mut(BLOCK * channels).enumerate() {
            let frames = chunk.len() / channels;
            self.external.position(index * BLOCK);
            self.schedule(self.next_sample + extra);
            let mut l = [0f32; BLOCK];
            let mut r = l;
            let mut a = [0f32; BLOCK];
            let mut b = a;
            for (bus, s) in self.synth.iter_mut().enumerate() {
                if self.external.enabled() {
                    break;
                }
                if bus != 2 && self.plan.is_none() {
                    continue;
                }
                s.render(&mut a[..frames], &mut b[..frames]);
                let volume = self.mix.gains[bus];
                for i in 0..frames {
                    l[i] += a[i] * volume;
                    r[i] += b[i] * volume
                }
            }
            for (i, frame) in chunk.chunks_exact_mut(channels).enumerate() {
                if self.click_left > 0 {
                    let t = 0.033 - self.click_left as f32 / self.rate as f32;
                    let click = (t * self.click_freq * std::f32::consts::TAU).sin()
                        * (-t * 143.).exp()
                        * 0.32
                        * self.mix.gains[3];
                    l[i] += click;
                    r[i] += click;
                    self.click_left -= 1
                }
                self.external
                    .sample(index * BLOCK + i, &mut l[i], &mut r[i]);
                peak = peak.max(l[i].abs().max(r[i].abs()));
                let limit = |v: f32| {
                    if v.abs() < 0.83 {
                        v
                    } else {
                        v.signum() * (0.83 + 0.17 * ((v.abs() - 0.83) / 0.17).tanh())
                    }
                };
                if channels == 1 {
                    frame[0] = T::from_sample(limit((l[i] + r[i]) * 0.5))
                } else {
                    frame[0] = T::from_sample(limit(l[i]));
                    frame[1] = T::from_sample(limit(r[i]));
                    frame[2..].fill(T::from_sample(0.));
                }
            }
            self.next_sample += frames as f64 * 1000. / self.rate;
        }
        self.external.finish(target, self.mix.gains);
        let m = &self.out.stats;
        m.callbacks.fetch_add(1, Relaxed);
        m.block_frames
            .store((data.len() / channels) as u64, Relaxed);
        m.latency_us.store((latency * 1000.) as u64, Relaxed);
        m.peak.fetch_max((peak * 1e6) as u64, Relaxed);
    }
}

fn stream<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    conf: cpal::StreamConfig,
    mut mixer: Mixer,
    mono: Mono,
) -> Result<cpal::Stream, String> {
    let stats = mixer.out.stats.clone();
    let stream = device
        .build_output_stream(
            conf,
            move |data: &mut [T], info| {
                let now = mono.now();
                let stamps = info.timestamp();
                let delay = stamps
                    .playback
                    .duration_since(stamps.callback)
                    .as_secs_f64()
                    * 1000.;
                mixer.render(data, conf.channels as usize, now, delay.clamp(0., 500.));
            },
            move |err| {
                if err.kind() == cpal::ErrorKind::Xrun {
                    stats.xruns.fetch_add(1, Relaxed);
                } else {
                    stats.errors.fetch_add(1, Relaxed);
                }
            },
            None,
        )
        .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok(stream)
}
fn read_bank(path: &Path) -> Result<Arc<SoundFont>, String> {
    let mut file = BufReader::new(
        File::open(path)
            .map_err(|_| "Не найден банк piano.sf2. Восстановите папку resources из архива.")?,
    );
    let bank = Arc::new(
        SoundFont::new(&mut file)
            .map_err(|e| format!("Не удалось прочитать тембр пианино. {e}"))?,
    );
    Ok(bank)
}
pub fn start(path: &Path, mono: Mono, out: Output) -> Result<(cpal::Stream, AudioStatus), String> {
    let bank = read_bank(path)?;
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("Не выбрано устройство вывода звука.")?;
    let name = device
        .description()
        .map(|d| d.to_string())
        .unwrap_or_else(|_| cpal::default_host().id().name().into());
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let mut cfg: cpal::StreamConfig = supported.into();
    cfg.buffer_size = if cfg!(windows) {
        cpal::BufferSize::Fixed(256)
    } else {
        cpal::BufferSize::Default
    };
    let mixer = Mixer::new(out, cfg.sample_rate, bank)?;
    let play = match supported.sample_format() {
        cpal::SampleFormat::F32 => stream::<f32>(&device, cfg, mixer, mono),
        cpal::SampleFormat::I16 => stream::<i16>(&device, cfg, mixer, mono),
        cpal::SampleFormat::I32 => stream::<i32>(&device, cfg, mixer, mono),
        cpal::SampleFormat::U16 => stream::<u16>(&device, cfg, mixer, mono),
        _ => Err("Выберите формат звука 16 или 32 бита.".to_owned()),
    }?;
    Ok((
        play,
        AudioStatus {
            device: name,
            rate: cfg.sample_rate,
            ..Default::default()
        },
    ))
}
