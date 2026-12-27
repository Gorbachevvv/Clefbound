//! Pre-allocated side of the optional external instrument in the WASAPI mixer.
//! Keep at least 6.5 ms of look-ahead, in whole periods. This is one period
//! on typical WASAPI hardware, three for 256-frame ASIO at 96 kHz.
//! No blocking IPC, filesystem, plugin code or window work in the callback.
use super::Output;
use crate::tone::bridge::*;
use std::collections::VecDeque;
use std::sync::{
    Arc,
    atomic::Ordering::{Acquire, Relaxed},
};
pub(super) struct External {
    route: Option<Arc<Link>>,
    frame: u16,
    frames: usize,
    pending: VecDeque<(u64, bool)>,
    depth: usize,
    delay: usize,
    click_at: usize,
    next_events: Vec<Event>,
    stereo: Vec<f32>,
    clicks: Vec<f32>,
    active: [bool; 3],
    down: [u128; 3],
    quiet: [usize; 3],
    tail: usize,
    pedal: bool,
    overflow: bool,
    stalled_frames: usize,
}
impl Default for External {
    fn default() -> Self {
        Self {
            route: None,
            frame: 0,
            frames: 0,
            pending: VecDeque::with_capacity(SLOTS),
            depth: 1,
            delay: 0,
            click_at: 0,
            next_events: Vec::with_capacity(CAP),
            stereo: vec![0.; FRAMES * 2],
            clicks: vec![0.; FRAMES * 4],
            active: [false; 3],
            down: [0; 3],
            quiet: [0; 3],
            pedal: false,
            tail: 0,
            overflow: false,
            stalled_frames: 0,
        }
    }
}
impl External {
    pub fn enabled(&self) -> bool {
        self.route.is_some()
    }
    pub fn attach(&mut self, new: Option<Arc<Link>>, out: &Output) {
        let prior = std::mem::replace(&mut self.route, new);
        if let Some(old) = prior {
            let _ = out.unplugged.push(old);
        }
        self.next_events.clear();
        self.overflow = false;
        self.stalled_frames = 0;
        self.stereo.fill(0.);
        self.click_at = 0;
        self.pending.clear();
        self.active = [false; 3];
        self.down.fill(0);
        self.quiet.fill(0);
        self.pedal = false;
        self.clicks.fill(0.);
        self.frame = 0;
    }
    fn push(&mut self, bus: u8, kind: u8, key: u8, value: u8) {
        if self.route.is_none() {
            return;
        }
        if self.next_events.len() >= CAP {
            self.overflow = true;
            return;
        }
        self.next_events.push(Event {
            frame: self.frame,
            bus,
            kind,
            key,
            value,
        });
    }
    pub fn note(&mut self, bus: usize, key: u8, value: u8) {
        if key > 127 || bus > 2 {
            return;
        }
        self.quiet[bus] = 0;
        let bit = 1u128 << key;
        if value > 0 {
            self.active[bus] = true;
            self.down[bus] |= bit;
        } else {
            self.down[bus] &= !bit;
        }
        self.push(bus as u8, NOTE, key, value)
    }
    pub fn sustain(&mut self, down: bool) {
        self.pedal = down;
        self.quiet[2] = 0;
        self.push(2, PEDAL, 64, if down { 127 } else { 0 })
    }
    pub fn clear(&mut self, bus: u8, immediate: bool) {
        if self.route.is_none() {
            return;
        }
        if bus == ALL {
            self.active.fill(false);
            self.down.fill(0);
            self.quiet.fill(0);
            self.pedal = false;
            if immediate {
                self.pending.clear();
                self.clicks.fill(0.);
                self.next_events.clear();
            }
        } else {
            self.active[bus as usize] = false;
            self.down[bus as usize] = 0;
            self.quiet[bus as usize] = 0;
            if bus == 2 {
                self.pedal = false
            }
        }
        self.push(bus, CLEAR, u8::from(immediate), 0);
    }
    pub fn position(&mut self, n: usize) {
        self.frame = n as u16
    }
    pub fn begin(&mut self, frames: usize, rate: f64) -> f64 {
        self.tail = (rate * 6.) as usize;
        if frames != self.frames {
            self.pending.clear();
            self.clicks.fill(0.);
            self.frames = frames;
        }
        let Some(link) = self.route.as_ref().filter(|l| l.vst) else {
            return 0.;
        };
        if frames > FRAMES || frames == 0 {
            link.mem().failed.store(2, Relaxed);
            return 0.;
        }
        self.depth = ((rate * 0.0065 / frames as f64).ceil() as usize).clamp(1, SLOTS - 1);
        self.delay = (frames * self.depth + link.mem().latency.load(Acquire) as usize)
            .min(self.clicks.len());
        let pcm = &mut self.stereo[..frames * 2];
        if self.pending.len() >= self.depth
            && let Some((seq, audible)) = self.pending.pop_front()
        {
            if !link.read(seq, pcm) {
                pcm.fill(0.);
                if audible {
                    link.mem().dropouts.fetch_add(1, Relaxed);
                }
            }
        } else {
            pcm.fill(0.)
        }
        self.delay as f64 * 1000. / rate
    }
    pub fn sample(&mut self, offset: usize, l: &mut f32, r: &mut f32) {
        if !self.route.as_ref().is_some_and(|link| link.vst) || offset >= FRAMES {
            return;
        }
        if self.click_at >= self.delay {
            self.click_at = 0;
        }
        let click = std::mem::replace(&mut self.clicks[self.click_at], *l);
        self.click_at += 1;
        *l = self.stereo[offset * 2] + click;
        *r = self.stereo[offset * 2 + 1] + click;
    }
    pub fn finish(&mut self, target_ms: f64, gains: [f32; 4]) {
        let Some(link) = &self.route else { return };
        self.frame = 0;
        if self.overflow {
            link.mem().failed.store(2, Relaxed);
            return;
        }
        // A sample library can briefly block its processor when a preset
        // changes. Keep note-offs and pedal changes for the next free slot
        // without playing stale PCM or prematurely switching to the piano.
        let m = link.mem();
        if link.vst
            && m.sent
                .load(Relaxed)
                .saturating_sub(m.processed.load(Acquire))
                >= SLOTS as u64
        {
            self.stalled_frames += self.frames;
            self.pending.clear();
            self.clicks.fill(0.);
            m.dropouts.fetch_add(1, Relaxed);
            for event in &mut self.next_events {
                event.frame = 0;
            }
            if self.stalled_frames > self.tail / 6 {
                m.failed.store(2, Relaxed);
            }
            return;
        }
        self.stalled_frames = 0;
        for i in 0..3 {
            if self.active[i] && self.down[i] == 0 && !(i == 2 && self.pedal) {
                self.quiet[i] += self.frames;
                if self.quiet[i] > self.tail {
                    self.active[i] = false;
                }
            }
        }
        let audible = self
            .active
            .iter()
            .enumerate()
            .fold(0, |mask, (i, &on)| mask | ((on as u32) << i));
        if link.mem().failed.load(Acquire) == 0
            && let Some(id) = link.send(Request {
                frames: self.frames,
                target_ms,
                gains: [gains[0], gains[1], gains[2]],
                events: &self.next_events,
                audible,
            })
            && link.vst
            && self.pending.len() < SLOTS
        {
            self.pending.push_back((id, audible != 0));
        }
        self.next_events.clear();
    }
}
