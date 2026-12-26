use crate::model::*;
use midly::{Format, MetaMessage, MidiMessage, Smf, Timing, TrackEventKind};
use std::collections::{BTreeMap, VecDeque};

const LIMIT: &str = "Слишком длинная пьеса. Выберите MIDI короче четырёх часов и до 150 000 нот.";
const MALFORMED: &str = "Не удалось прочитать MIDI. Файл повреждён или записан в другом формате. Попробуйте заново экспортировать его как SMF 0 или 1.";
pub const MAX_BYTES: usize = 24 * 1024 * 1024;

#[derive(Clone, Copy)]
struct Point {
    tick: u64,
    ms: f64,
    scale: f64,
}
struct Map(Vec<Point>);
impl Map {
    fn new(changes: &BTreeMap<u64, u32>, ppq: u16) -> Self {
        let mut points = vec![];
        let mut prev = Point {
            tick: 0,
            ms: 0.,
            scale: 0.,
        };
        for (&tick, &us) in changes {
            prev = Point {
                tick,
                ms: prev.ms + (tick - prev.tick) as f64 * prev.scale,
                scale: us as f64 / (ppq as f64 * 1000.),
            };
            points.push(prev)
        }
        Self(points)
    }
    fn ms(&self, tick: f64) -> f64 {
        let p = self.0[self
            .0
            .partition_point(|p| p.tick as f64 <= tick)
            .saturating_sub(1)];
        // Normalize to nanoseconds so bar starts and note attacks compare identically.
        ((p.ms + (tick - p.tick as f64) * p.scale) * 1_000_000.).round() / 1_000_000.
    }
}
#[derive(Clone, Copy)]
struct Raw {
    start: u64,
    end: u64,
    pitch: u8,
    vel: u8,
    lane: usize,
}

fn name(bytes: &[u8]) -> String {
    let text = match std::str::from_utf8(bytes) {
        Ok(s) => s.to_owned(),
        Err(_) => encoding_rs::WINDOWS_1251.decode(bytes).0.into_owned(),
    };
    text.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect()
}
fn infer(lanes: &mut [Lane]) {
    for lane in lanes.iter_mut() {
        let lower = lane.name.to_lowercase();
        let words: Vec<_> = lower.split(|c: char| !c.is_alphabetic()).collect();
        if lane.channel == 9 {
            lane.guess = Part::Off
        } else if words
            .iter()
            .any(|w| matches!(*w, "left" | "lh" | "левая" | "левой" | "lhpiano"))
        {
            lane.guess = Part::Left
        } else if words
            .iter()
            .any(|w| matches!(*w, "right" | "rh" | "правая" | "правой" | "rhpiano"))
        {
            lane.guess = Part::Right
        }
    }
    let ids: Vec<usize> = lanes
        .iter()
        .filter(|l| l.guess != Part::Off)
        .map(|l| l.id)
        .collect();
    if ids.len() == 2 {
        let (a, b) = (ids[0], ids[1]);
        let (l, r) = if lanes[a].mean < lanes[b].mean {
            (a, b)
        } else {
            (b, a)
        };
        if (lanes[r].mean - lanes[l].mean) > 4. || lanes[l].guess.hand() || lanes[r].guess.hand() {
            if lanes[l].guess == Part::Auto {
                lanes[l].guess = if lanes[r].guess == Part::Left {
                    Part::Right
                } else {
                    Part::Left
                }
            }
            if lanes[r].guess == Part::Auto {
                lanes[r].guess = if lanes[l].guess == Part::Right {
                    Part::Left
                } else {
                    Part::Right
                }
            }
        }
    }
}

pub fn parse(bytes: &[u8], title: String) -> Result<Song, String> {
    if bytes.len() > MAX_BYTES {
        return Err("Размер MIDI превышает 24 МБ.".into());
    }
    if bytes.len() < 14 || &bytes[0..4] != b"MThd" {
        return Err(MALFORMED.into());
    }
    let smf = Smf::parse(bytes).map_err(|_| MALFORMED.to_owned())?;
    if smf.header.format == Format::Sequential {
        return Err(
            "Формат SMF 2 содержит независимые пьесы. Сохраните нужную пьесу как MIDI 0 или 1."
                .into(),
        );
    }
    if smf.header.format == Format::SingleTrack && smf.tracks.len() != 1 {
        return Err(MALFORMED.into());
    }
    let Timing::Metrical(ppq) = smf.header.timing else {
        return Err(
            "Временная шкала SMPTE не поддерживается. Экспортируйте MIDI с делением PPQ.".into(),
        );
    };
    let ppq = ppq.as_int();
    if ppq == 0 {
        return Err("В MIDI указан нулевой шаг времени.".into());
    }
    let mut tempos = BTreeMap::from([(0u64, 500_000u32)]);
    let mut meters = BTreeMap::from([(0u64, (4u8, 4u16))]);
    let mut keys = BTreeMap::from([(0u64, 0i8)]);
    let mut raw: Vec<Raw> = vec![];
    let mut lanes: Vec<Lane> = vec![];
    let mut pedal_events = vec![];
    let mut last_tick = 0;
    let mut unpaired = 0;
    let mut outside = 0;
    for (ti, track) in smf.tracks.iter().enumerate() {
        let mut tick = 0u64;
        let mut active: BTreeMap<(u8, u8), VecDeque<usize>> = BTreeMap::new();
        let track_name = track
            .iter()
            .find_map(|e| {
                if let TrackEventKind::Meta(MetaMessage::TrackName(s)) = e.kind {
                    Some(name(s))
                } else {
                    None
                }
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Дорожка {}", ti + 1));
        let mut ids = [None; 16];
        for e in track {
            tick += u64::from(e.delta.as_int());
            match e.kind {
                TrackEventKind::Meta(MetaMessage::Tempo(t)) => {
                    if t.as_int() == 0 {
                        return Err("В MIDI найден нулевой темп.".into());
                    }
                    tempos.insert(tick, t.as_int());
                }
                TrackEventKind::Meta(MetaMessage::KeySignature(fifths @ -7..=7, _)) => {
                    keys.insert(tick, fifths);
                }
                TrackEventKind::Meta(MetaMessage::TimeSignature(n, d, _, _)) => {
                    if n == 0 || d > 7 {
                        return Err("Невозможно определить размер такта MIDI.".into());
                    }
                    meters.insert(tick, (n, 1u16 << d));
                }
                TrackEventKind::Midi { channel, message } => {
                    let ch = channel.as_int();
                    match message {
                        MidiMessage::NoteOn { key, vel } if vel.as_int() > 0 => {
                            if raw.len() >= 150_000 {
                                return Err(LIMIT.into());
                            }
                            let pitch = key.as_int();
                            let lane = *ids[ch as usize].get_or_insert_with(|| {
                                let id = lanes.len();
                                lanes.push(Lane {
                                    id,
                                    track: ti,
                                    channel: ch,
                                    name: track_name.clone(),
                                    count: 0,
                                    mean: 0.,
                                    guess: Part::Auto,
                                    choice: Part::Auto,
                                });
                                id
                            });
                            if !(21..=108).contains(&pitch) {
                                outside += 1
                            }
                            lanes[lane].count += 1;
                            lanes[lane].mean += pitch as f64;
                            active.entry((ch, pitch)).or_default().push_back(raw.len());
                            raw.push(Raw {
                                start: tick,
                                end: 0,
                                pitch,
                                vel: vel.as_int(),
                                lane,
                            });
                        }
                        MidiMessage::NoteOff { key, .. } | MidiMessage::NoteOn { key, .. } => {
                            if let Some(idx) = active
                                .get_mut(&(ch, key.as_int()))
                                .and_then(VecDeque::pop_front)
                            {
                                raw[idx].end = tick.max(raw[idx].start + 1);
                            }
                        }
                        MidiMessage::Controller { controller, value }
                            if controller.as_int() == 64 =>
                        {
                            pedal_events.push((tick, ch, value.as_int() >= 64));
                        }
                        _ => (),
                    }
                }
                _ => (),
            }
        }
        for id in active.into_values().flatten() {
            raw[id].end = tick.max(raw[id].start + u64::from(ppq) / 2 + 1);
            unpaired += 1;
        }
        last_tick = last_tick.max(tick);
    }
    if raw.is_empty() {
        return Err("В файле нет нот. Выберите MIDI с фортепианной партией.".into());
    }
    for l in &mut lanes {
        l.mean /= l.count as f64
    }
    infer(&mut lanes);
    last_tick = last_tick.max(raw.iter().map(|n| n.end).max().unwrap_or(1));
    let map = Map::new(&tempos, ppq);
    let duration = map.ms(last_tick as f64);
    if duration > 14_400_000. {
        return Err(LIMIT.into());
    }
    if duration < 1. {
        return Err("Пьеса короче одной миллисекунды.".into());
    }
    let mut bars = vec![];
    let mut beats = vec![];
    let mut meter_iter = meters.into_iter().peekable();
    while let Some((tick, (num, den))) = meter_iter.next() {
        let mut t = tick as f64;
        let end = meter_iter.peek().map(|m| m.0).unwrap_or(last_tick) as f64;
        let step = ppq as f64 * 4.0 / f64::from(den);
        while t < end - 1e-6 {
            if bars.len() >= 100_000 || beats.len() > 800_000 {
                return Err(LIMIT.into());
            }
            let next = (t + f64::from(num) * step).min(end);
            bars.push(Bar {
                start: map.ms(t),
                end: map.ms(next),
                beats: num,
                denom: den,
                fifths: *keys.range(..=t as u64).next_back().unwrap().1,
            });
            for i in 0..num {
                let b = t + f64::from(i) * step;
                if b >= next - 1e-6 {
                    break;
                }
                beats.push(Beat {
                    at: map.ms(b),
                    down: i == 0,
                });
            }
            t = next;
        }
    }
    let tempos = tempos
        .into_iter()
        .map(|(t, us)| Tempo {
            at: map.ms(t as f64),
            bpm: 60_000_000. / us as f64,
        })
        .collect();
    pedal_events.sort_by_key(|e| e.0);
    let mut by_channel: [Vec<(u64, bool)>; 16] = Default::default();
    let mut pedals = vec![];
    for (tick, ch, down) in pedal_events {
        let v = &mut by_channel[ch as usize];
        if v.last().is_some_and(|e| e.1) == down {
            continue;
        }
        v.push((tick, down));
        pedals.push(Pedal {
            at: map.ms(tick as f64),
            channel: ch,
            down,
        });
    }
    raw.sort_by_key(|n| (n.start, n.pitch, n.lane));
    let mut notes = Vec::with_capacity(raw.len());
    for (id, n) in raw.iter().enumerate() {
        let start = map.ms(n.start as f64);
        let end = map.ms(n.end as f64);
        let channel = lanes[n.lane].channel;
        let ped = &by_channel[channel as usize];
        let k = ped.partition_point(|p| p.0 <= n.end);
        let tail = if k > 0 && ped[k - 1].1 {
            map.ms(ped.get(k).map(|p| p.0).unwrap_or(last_tick) as f64)
        } else {
            end
        };
        let bar = bars
            .partition_point(|b| b.start <= start + 1e-6)
            .saturating_sub(1);
        notes.push(Note {
            id,
            pitch: n.pitch,
            velocity: n.vel,
            lane: n.lane,
            bar,
            start,
            end,
            tail,
            part: Part::Auto,
            finger: 0,
            pinned: false,
            edited: false,
            conflict: false,
        })
    }
    // A repeated attack damps the old string, even under a held pedal.
    let mut next = [[f64::INFINITY; 128]; 16];
    for note in notes.iter_mut().rev() {
        let slot = &mut next[lanes[note.lane].channel as usize][note.pitch as usize];
        if *slot > note.start {
            note.tail = note.tail.min(*slot).max(note.end)
        }
        *slot = note.start;
    }
    let mut alerts = vec![];
    if unpaired > 0 {
        alerts.push(format!(
            "Нет отпускания у {unpaired} нот. Их длительность ограничена концом дорожки."
        ))
    }
    if outside > 0 {
        alerts.push(format!(
            "{outside} нот за пределами A0–C8. Они отправлены в сопровождение."
        ))
    }
    if lanes.iter().any(|l| l.channel == 9) {
        alerts.push("Канал 10 обычно содержит ударные. Проверьте его назначение в партиях.".into())
    }
    Ok(Song {
        key: blake3::hash(bytes).to_hex().to_string(),
        title,
        duration,
        lanes,
        notes,
        tempos,
        bars,
        beats,
        pedals,
        alerts,
    })
}
