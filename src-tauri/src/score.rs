use crate::{fingering::JOIN, model::*};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Grade {
    Hit,
    Early,
    Late,
    Miss,
    Extra,
}
#[derive(Clone, Copy, Default, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Totals {
    pub hit: u32,
    pub early: u32,
    pub late: u32,
    pub miss: u32,
    pub extra: u32,
}
impl Totals {
    pub fn expected(&self) -> u32 {
        self.hit + self.miss + self.early + self.late
    }
    fn record(&mut self, grade: Grade) {
        match grade {
            Grade::Hit => self.hit += 1,
            Grade::Early => self.early += 1,
            Grade::Late => self.late += 1,
            Grade::Miss => self.miss += 1,
            Grade::Extra => self.extra += 1,
        }
    }
    fn trouble(self) -> u32 {
        self.extra + self.miss + self.late + self.early
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Summary {
    pub start: f64,
    pub end: f64,
    pub percent: u8,
    pub speed: f64,
    pub total: Totals,
    pub hands: [Totals; 2],
    pub hard: usize,
    pub success: bool,
    pub streak: u32,
    pub date: u64,
    pub part: Part,
    pub late: Option<(Part, usize, f64)>,
}
#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub summary: Summary,
    pub bars: BTreeMap<usize, Totals>,
    pub detail: BTreeMap<usize, [Totals; 2]>,
}

#[derive(Clone, Copy, Debug)]
struct Target {
    at: f64,
    part: Part,
    bar: usize,
    grade: Option<Grade>,
}
#[derive(Debug)]
pub struct Attempt {
    targets: [Vec<Target>; 128],
    extras: BTreeMap<usize, u32>,
    pub start: f64,
    pub end: f64,
    pub part: Part,
}
impl Attempt {
    pub fn new(song: &Song, start: f64, end: f64, part: Part) -> Self {
        let mut targets: [Vec<Target>; 128] = std::array::from_fn(|_| vec![]);
        let i = song.notes.partition_point(|n| n.start < start - 0.001);
        for n in song.notes[i..]
            .iter()
            .take_while(|n| n.start < end - 0.001)
            .filter(|n| part.includes(n.part))
        {
            let keys = &mut targets[n.pitch as usize];
            if keys.last().is_some_and(|t| (t.at - n.start).abs() < 0.001) {
                continue;
            }
            keys.push(Target {
                at: n.start,
                part: n.part,
                bar: n.bar,
                grade: None,
            })
        }
        Self {
            targets,
            extras: BTreeMap::new(),
            start,
            end,
            part,
        }
    }
    // A matched target retains its Voronoi interval. A duplicate strike doesn't
    // jump to the neighbouring repeat merely because this target was consumed.
    pub fn attack(&mut self, pitch: u8, at: f64, rate: f64, tolerance: f64, bar: usize) -> Grade {
        let notes = &mut self.targets[pitch as usize];
        let right = notes.partition_point(|t| t.at < at);
        let nearest = match (right.checked_sub(1), notes.get(right)) {
            (Some(l), Some(r)) if at - notes[l].at <= r.at - at => l,
            (Some(l), None) => l,
            _ => right,
        };
        if let Some(t) = notes.get(nearest).copied() {
            let error = (at - t.at) / rate;
            let neighbour = if error < 0. {
                nearest.checked_sub(1).and_then(|i| notes.get(i))
            } else {
                notes.get(nearest + 1)
            };
            let window = neighbour.map_or(tolerance, |n| {
                tolerance.min((n.at - t.at).abs() / rate * 0.38)
            });
            if t.grade.is_none() && error.abs() <= (tolerance * 2.35).max(260.) {
                let grade = if error < -window {
                    Grade::Early
                } else if error > window {
                    Grade::Late
                } else {
                    Grade::Hit
                };
                notes[nearest].grade = Some(grade);
                return grade;
            }
        }
        *self.extras.entry(bar).or_default() += 1;
        Grade::Extra
    }
    pub fn finish(self, song: &Song, speed: f64, history: &[Summary]) -> Report {
        let mut report = Report::default();
        let s = &mut report.summary;
        s.date = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        s.speed = speed;
        s.start = self.start;
        s.end = self.end;
        s.part = self.part;
        let mut late_hits: BTreeMap<(usize, usize), (u32, f64)> = BTreeMap::new();
        for row in self.targets {
            for target in row {
                let g = target.grade.unwrap_or(Grade::Miss);
                let hand = target.part.index();
                s.total.record(g);
                s.hands[hand].record(g);
                report.bars.entry(target.bar).or_default().record(g);
                report.detail.entry(target.bar).or_default()[hand].record(g);
                if g == Grade::Late {
                    let entry = late_hits
                        .entry((target.bar, hand))
                        .or_insert((0, target.at));
                    entry.0 += 1;
                    entry.1 = entry.1.min(target.at)
                }
            }
        }
        for (bar, n) in self.extras {
            report.bars.entry(bar).or_default().extra += n;
            s.total.extra += n;
        }
        let count = s.total.expected();
        s.percent = (s.total.hit * 100).checked_div(count).unwrap_or_default() as u8;
        s.success = count > 0 && s.total.hit * 10 >= count * 9 && s.total.extra == 0;
        if s.success {
            s.streak = 1 + history
                .last()
                .filter(|h| {
                    h.success
                        && h.start == s.start
                        && h.end == s.end
                        && h.speed == speed
                        && h.part == self.part
                })
                .map_or(0, |h| h.streak)
        }
        let first = song.bar_at(self.start);
        let last = song.bar_at((self.end - 0.01).max(0.));
        s.hard = first;
        let mut worst = 0;
        for bar in first..=last.saturating_sub(1).max(first) {
            let err = (bar..=(bar + 1).min(last))
                .map(|k| report.bars.get(&k).copied().unwrap_or_default().trouble())
                .sum();
            if err > worst {
                s.hard = bar;
                worst = err
            }
        }
        // Keep the first attack of the most frequently late part. A repeated
        // delay in this bar across recent passes breaks ties.
        if let Some((&(bar, hand), &(_, at))) =
            late_hits.iter().max_by_key(|&(&(bar, hand), &(n, _))| {
                let prior = history
                    .iter()
                    .rev()
                    .take(3)
                    .filter(|h| {
                        h.late
                            .is_some_and(|(p, b, _)| p.index() == hand && b == bar)
                    })
                    .count();
                (n, prior, std::cmp::Reverse(bar))
            })
        {
            let side = if hand == 0 { Part::Left } else { Part::Right };
            s.late = Some((side, bar, at))
        }
        report
    }
}

#[derive(Clone, Debug, Default)]
pub struct Group {
    pub at: f64,
    pub pitches: Vec<u8>,
    pub done: Vec<u8>,
}
impl Group {
    pub fn take(&mut self, pitch: u8) -> Grade {
        if self.pitches.contains(&pitch) && !self.done.contains(&pitch) {
            self.done.push(pitch);
            Grade::Hit
        } else {
            Grade::Extra
        }
    }
    pub fn complete(&self) -> bool {
        self.done.len() == self.pitches.len()
    }
}
pub fn groups(song: &Song, start: f64, end: f64, part: Part) -> Vec<Group> {
    let mut list: Vec<Group> = vec![];
    let i = song.notes.partition_point(|n| n.start < start - 0.001);
    for n in song.notes[i..]
        .iter()
        .take_while(|n| n.start < end - 0.001)
        .filter(|n| part.includes(n.part))
    {
        if let Some(last) = list.last_mut() {
            if n.start - last.at < JOIN && !last.pitches.contains(&n.pitch) {
                last.pitches.push(n.pitch);
                continue;
            }
            if n.start == last.at {
                continue;
            }
        }
        list.push(Group {
            at: n.start,
            pitches: vec![n.pitch],
            done: vec![],
        });
    }
    list
}
