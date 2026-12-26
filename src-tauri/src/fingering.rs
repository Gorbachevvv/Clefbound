//! Offline voice separation and fingering. All times are score milliseconds.
//! A state remembers depressed keys, never pedal tails. Each beam is traced back
//! only after seeing the following transitions, including future pinned notes.
use crate::model::*;
use std::cmp::Ordering;

const BEAM: usize = 24;
const INF: f64 = 1e10;
pub const JOIN: f64 = 27.0;

pub fn assign(song: &mut Song, edits: &Edits) {
    for lane in &mut song.lanes {
        lane.choice = edits.lanes.get(&lane.id).copied().unwrap_or_default();
    }
    for n in &mut song.notes {
        let lane = &song.lanes[n.lane];
        let choice = if lane.choice == Part::Auto {
            lane.guess
        } else {
            lane.choice
        };
        let edit = edits.notes.get(&n.id).copied().unwrap_or_default();
        n.part = if edit.part == Part::Auto {
            choice
        } else {
            edit.part
        };
        if !(21..=108).contains(&n.pitch) && n.part != Part::Off {
            n.part = Part::Back
        }
        n.edited = edit.part != Part::Auto;
        n.pinned = (1..=5).contains(&edit.finger) && !matches!(n.part, Part::Back | Part::Off);
        n.finger = if n.pinned { edit.finger } else { 0 };
        n.conflict = false
    }
    coalesce_short_unisons(song);
    if song.notes.iter().any(|n| n.part == Part::Auto) {
        separate(&mut song.notes)
    }
    redistribute(song);
    for side in [Part::Left, Part::Right] {
        plan(&mut song.notes, side)
    }
}

// Some exporters write an extra on/off pair on another staff at exactly
// the same tick, channel and key. The importer gives a zero-length event
// a one-tick duration. It isn't a second key to be struck with both thumbs.
// Keep the event and ID for editing. A lane assignment or pin takes priority.
fn coalesce_short_unisons(song: &mut Song) {
    let lanes = &song.lanes;
    for group in song
        .notes
        .chunk_by_mut(|a, b| a.start == b.start && a.pitch == b.pitch)
    {
        if group.len() < 2 {
            continue;
        }
        let mut sustained = [None; 16];
        for n in group
            .iter()
            .filter(|n| (n.part.hand() || n.part == Part::Auto) && n.end - n.start >= JOIN)
        {
            sustained[lanes[n.lane].channel as usize] = Some(n.lane)
        }
        for n in group {
            let lane = &lanes[n.lane];
            if n.end - n.start <= 2.
                && !n.edited
                && !n.pinned
                && lane.choice == Part::Auto
                && (n.part.hand() || n.part == Part::Auto)
                && sustained[lane.channel as usize].is_some_and(|id| id != n.lane)
            {
                n.part = Part::Off;
            }
        }
    }
}

// A track is not necessarily a hand. A sustained voice and the moving
// line can share a single track. If the moving voice leaves
// the span of the hand, look for a quiet interval in the opposite part.
// Move a coherent line, never alternate hands on isolated outliers.
fn redistribute(song: &mut Song) {
    let auto = |n: &Note| !n.pinned && !n.edited && song.lanes[n.lane].choice == Part::Auto;
    let notes = &mut song.notes;
    let mut until = [f64::NEG_INFINITY; 2];
    for i in 0..notes.len() {
        let n = &notes[i];
        if !n.part.hand() {
            continue;
        }
        let side = n.part.index();
        let part = n.part;
        let spare = if part == Part::Left {
            Part::Right
        } else {
            Part::Left
        };
        let sign = if part == Part::Left { 1.0 } else { -1.0 };
        let base = key_x(n.pitch);
        let end = n.end;
        let from = n.start + JOIN;
        until[side] = until[side].max(end);
        if !auto(n) || end - n.start < 420. || until[1 - side] > n.start - 120. {
            continue;
        }
        let mut line = vec![(i, 0.)];
        let mut outer = 0.0_f64;
        let mut inner = 0.0_f64;
        let mut wide = false;
        let mut finish = end;
        let mut valid = true;
        let first = notes[..i].partition_point(|m| m.start < n.start - JOIN);
        for (j, m) in notes.iter().enumerate().skip(first).take(129) {
            if m.start >= finish + 145. {
                break;
            }
            if j - first >= 128 || m.part == spare {
                valid = false;
                break;
            }
            if j == i || m.start >= end - 20. || m.part != part {
                continue;
            }
            let dx = sign * (key_x(m.pitch) - base);
            if !auto(m) {
                valid = false;
                break;
            }
            wide |= m.start >= from && dx.abs() > 7.65;
            outer = outer.max(dx);
            inner = inner.min(dx);
            finish = finish.max(m.end);
            line.push((j, dx))
        }
        if !valid || !wide {
            continue;
        }
        // Choose a split near the middle of the two voices, favouring
        // a real gap in pitch and a relaxed (roughly fifth-wide) grip.
        let mut best = f64::INFINITY;
        let mut split = outer;
        for &(_, boundary) in &line {
            if boundary <= inner {
                continue;
            }
            let edge = line
                .iter()
                .filter(|(_, x)| *x < boundary)
                .fold(inner, |a, (_, x)| a.max(*x));
            let lower = edge - inner;
            let upper = outer - boundary;
            if lower > 7.5 || upper > 7.5 {
                continue;
            }
            let cost = (lower - 4.).max(0.).powi(2)
                + (upper - 4.).max(0.).powi(2)
                + 0.15 * (lower - upper).abs()
                - 0.7 * (boundary - edge).min(3.);
            if cost < best {
                best = cost;
                split = boundary
            }
        }
        if best.is_finite() {
            for (j, dx) in line {
                if dx >= split {
                    notes[j].part = spare;
                    until[1 - side] = until[1 - side].max(notes[j].end)
                }
            }
        }
    }
}

#[derive(Clone, Copy)]
struct Voice {
    cost: f64,
    center: [f64; 2],
    last: [f64; 2],
    edge: [f64; 2],
    split: usize,
    parent: usize,
}
fn order(a: f64, b: f64) -> Ordering {
    a.total_cmp(&b)
}
fn separate(notes: &mut [Note]) {
    let mut groups = Vec::new();
    let mut start = 0;
    while start < notes.len() {
        let mut end = start + 1;
        while end < notes.len() && notes[end].start - notes[start].start < JOIN {
            end += 1
        }
        let mut ids: Vec<_> = (start..end)
            .filter(|&i| !matches!(notes[i].part, Part::Off | Part::Back))
            .collect();
        ids.sort_by_key(|&i| notes[i].pitch);
        if !ids.is_empty() {
            groups.push(ids)
        }
        start = end;
    }
    let mut states = vec![Voice {
        cost: 0.,
        center: [key_x(50), key_x(67)],
        last: [-10_000.; 2],
        edge: [key_x(50), key_x(67)],
        split: 0,
        parent: 0,
    }];
    let mut history: Vec<Vec<(usize, usize)>> = Vec::with_capacity(groups.len());
    for ids in &groups {
        let at = notes[ids[0]].start;
        let mut next = Vec::new();
        // Keep the search bounded for pathological clusters (drums, glissandi).
        let step = (ids.len() / 16).max(1);
        for split in (0..ids.len()).step_by(step).chain([ids.len()]) {
            let mut rows = [[0.0, 100., -100., 0.]; 2];
            for (j, &id) in ids.iter().enumerate() {
                let n = &notes[id];
                let side = if n.part == Part::Auto {
                    usize::from(j >= split)
                } else {
                    n.part.index()
                };
                let x = key_x(n.pitch);
                let r: &mut [f64; 4] = &mut rows[side];
                r[0] += x;
                r[1] = r[1].min(x);
                r[2] = r[2].max(x);
                r[3] += 1.;
            }
            let mut local = 0.;
            for (i, &[sum, low, high, num]) in rows.iter().enumerate() {
                if num == 0. {
                    continue;
                }
                let width = high - low;
                let x = sum / num;
                let wrong = if i == 0 { x - key_x(60) } else { key_x(58) - x };
                local += 0.12 * wrong.max(0.).powi(2)
                    + (width - 3.5).max(0.).powi(2) * 0.45
                    + (width - 7.5).max(0.) * 140.
                    + (num - 5.).max(0.) * 120.;
            }
            if rows[0][3] > 0. && rows[1][3] > 0. {
                let gap = rows[1][1] - rows[0][2];
                local += (1.9 - gap).max(0.) * 2.7;
                if gap > 3.1 {
                    local -= 1.35
                }
            }
            for (parent, prev) in states.iter().enumerate() {
                let mut v = *prev;
                v.parent = parent;
                v.split = split;
                v.cost += local;
                for (i, &[sum, low, high, num]) in rows.iter().enumerate() {
                    if num == 0. {
                        continue;
                    }
                    let x = sum / num;
                    let edge = if i == 0 { low } else { high };
                    let dt = (at - prev.last[i]).max(0.);
                    let shift = (x - prev.center[i]).abs();
                    let continuity = 1. / (1. + dt / 800.);
                    v.cost += continuity
                        * (shift * 0.52
                            + (edge - prev.edge[i]).abs() * 0.43
                            + (shift - 4.5).max(0.).powi(2) * 0.24)
                        + (1. - continuity)
                            * (x - key_x(if i == 0 { 51 } else { 67 })).abs()
                            * 0.23;
                    if rows[1 - i][3] == 0. && dt > 850. && at - prev.last[1 - i] < 500. {
                        v.cost += 1.55
                    }
                    v.last[i] = at;
                    v.center[i] = x;
                    v.edge[i] = edge;
                }
                next.push(v)
            }
        }
        next.sort_by(|x, y| order(x.cost, y.cost));
        states.clear();
        for v in next {
            if states
                .iter()
                .any(|p| p.center == v.center && p.last == v.last)
            {
                continue;
            }
            states.push(v);
            if states.len() == 8 {
                break;
            }
        }
        history.push(states.iter().map(|s| (s.split, s.parent)).collect());
    }
    let mut path = 0;
    for (ids, row) in groups.iter().zip(history).rev() {
        let (split, parent) = row[path];
        for (j, &idx) in ids.iter().enumerate() {
            if notes[idx].part == Part::Auto {
                notes[idx].part = if j < split { Part::Left } else { Part::Right }
            }
        }
        path = parent;
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct Pose {
    cost: f64,
    wrist: f64,
    at: f64,
    pitches: [u8; 5],
    until: [f64; 5],
    moved: u8,
    fingers: [u8; 5],
    parent: usize,
}

const REST: [f64; 5] = [-2.07, -1.02, 0.0, 0.96, 1.91];
// Distances here are in actual key widths, not semitone counts. A maximum
// span is an outer limit for simultaneous contacts, not a preferred grip.
const SPAN: [[f64; 5]; 5] = [
    [0., 4.55, 5.87, 6.75, 7.65],
    [0., 0., 2.70, 3.85, 5.58],
    [0., 0., 0., 2.28, 3.93],
    [0., 0., 0., 0., 2.68],
    [0., 0., 0., 0., 0.],
];
const RELAXED: [[f64; 5]; 5] = [
    [0., 2.32, 3.35, 4.36, 5.25],
    [0., 0., 1.24, 2.29, 3.42],
    [0., 0., 0., 1.14, 2.26],
    [0., 0., 0., 0., 1.34],
    [0.; 5],
];
fn tension(i: usize, j: usize, dx: f64) -> f64 {
    let extra = (dx - RELAXED[i][j]).max(0.);
    let stretch = (dx - (REST[j] - REST[i])).max(0.);
    let squeeze = (REST[j] - REST[i] - dx).max(0.);
    let thumb = i == 0;
    extra.powi(2) * if thumb { 0.8 } else { 2.8 }
        + stretch.powi(2) * if thumb { 0.055 } else { 0.33 }
        + squeeze.powi(2) * if thumb { 0.46 } else { 0.89 }
}

fn candidates(group: &[usize], notes: &[Note]) -> Vec<[u8; 5]> {
    let mut out = vec![];
    if group.len() > 5 {
        return out;
    }
    for mask in 1u32..32 {
        if mask.count_ones() as usize != group.len() {
            continue;
        }
        let mut fingers = [0; 5];
        let mut bits = mask;
        let mut valid = true;
        for (j, &id) in group.iter().enumerate() {
            let f = bits.trailing_zeros() as u8 + 1;
            bits &= bits - 1;
            if notes[id].pinned && notes[id].finger != f {
                valid = false;
                break;
            }
            fingers[j] = f;
        }
        if valid {
            out.push(fingers)
        }
    }
    out
}

fn evaluate(group: &[usize], notes: &[Note], fs: [u8; 5], sign: f64, prev: &Pose) -> Option<Pose> {
    let t = group
        .iter()
        .map(|&id| notes[id].start)
        .fold(f64::INFINITY, f64::min);
    let dt = (t - prev.at).max(1.);
    let mut v = Pose {
        at: t,
        cost: prev.cost,
        fingers: fs,
        ..Default::default()
    };
    for f in 0..5 {
        // Preserve tied voices. A few milliseconds of key overlap between
        // separate attacks are common in played legato; different fingers
        // may pass each other without holding a static chord.
        let overlap = prev.until[f] - t;
        if overlap > 0.001 && (overlap > (dt * 0.16).min(36.) || dt < 60.) {
            v.pitches[f] = prev.pitches[f];
            v.until[f] = prev.until[f];
        }
    }
    for (&id, &finger) in group.iter().zip(&fs) {
        let n = &notes[id];
        let f = finger as usize - 1;
        if v.pitches[f] != 0 || v.pitches.contains(&n.pitch) || prev.until[f] > n.start + 0.001 {
            return None;
        }
        v.pitches[f] = n.pitch;
        v.until[f] = n.end;
        v.moved |= 1 << f;
        v.cost += if black(n.pitch) && group.len() > 1 {
            [0.50, 0., 0., 0.18, 0.25][f]
        } else if black(n.pitch) {
            [1.06, 0., 0., 0.10, 0.74][f]
        } else {
            [0.06, 0.06, 0., 0.10, 0.19][f]
        };
        // A chord followed by a single note (or the other way round) can
        // leave just a few milliseconds for the same finger to change keys.
        // Prefer releasing a neighbouring finger prepared over the next key.
        let last = prev.pitches[f];
        if last != 0 && last != n.pitch {
            let gap = (n.start - prev.until[f]).max(0.);
            let travel = (key_x(n.pitch) - key_x(last)).abs()
                + if black(last) != black(n.pitch) {
                    1.1
                } else {
                    0.
                };
            let urgency = (1. - gap / 135.).max(0.);
            let transfer = if group.len() > 1 && prev.moved.count_ones() as usize == group.len() {
                0.21
            } else {
                1.
            };
            v.cost += urgency * urgency * (0.5 + travel.min(4.) * 0.98) * transfer;
        }
        for j in 1..5 {
            let other = prev.pitches[j];
            if other == 0 || f == 0 || f == j || other == n.pitch {
                continue;
            }
            let dx = sign * (key_x(n.pitch) - key_x(other));
            let df = f as f64 - j as f64;
            if df * dx < 0. && dx.abs() < 3. {
                v.cost += (1. - (n.start - prev.until[j]).max(0.) / 180.).max(0.) * 4.8;
            }
        }
    }
    let mut sum = 0.;
    let mut count = 0.;
    let oriented = |pitch| key_x(pitch) * sign;
    for i in 0..5 {
        let p = v.pitches[i];
        if p == 0 {
            continue;
        }
        let x = oriented(p);
        sum += x - REST[i];
        count += 1.;
        for j in i + 1..5 {
            let q = v.pitches[j];
            if q == 0 {
                continue;
            }
            let dx = oriented(q) - x;
            if dx < 0.24 || dx > SPAN[i][j] {
                return None;
            }
            if v.moved & ((1 << i) | (1 << j)) != 0 {
                v.cost += tension(i, j, dx);
            }
        }
    }
    v.wrist = sum / count;
    if group.len() > 1 {
        let span = (oriented(notes[*group.last()?].pitch) - oriented(notes[group[0]].pitch)).abs();
        if (3.45..=5.45).contains(&span) {
            // A compact triad or open fifth can move as one shape.
            if fs[0] == 1 && fs[group.len() - 1] == 5 {
                v.cost -= if group.len() == 3 { 1.86 } else { 1.07 };
            }
            if group.len() == 3 && fs[1] == 3 {
                v.cost -= if fs[2] == 5 { 0.72 } else { 0.08 };
            }
        }
    }
    if prev.moved == 0 || dt > 1700. {
        return Some(v);
    }
    let rush = (315. / dt).clamp(0.55, 1.85);
    let shift = (v.wrist - prev.wrist).abs();
    // Once there is a position change, moving the whole hand is cheaper
    // than reaching with the outside fingers to save another key of travel.
    let mut reposition = (shift * 0.69).min(1.16) + shift.min(6.) * 0.12;
    if group.len() > 1 && prev.moved.count_ones() as usize == group.len() {
        let repeated = group.iter().all(|&id| {
            prev.pitches
                .iter()
                .enumerate()
                .any(|(i, &pitch)| pitch == notes[id].pitch && prev.moved & (1 << i) != 0)
        });
        if repeated && fs != prev.fingers {
            v.cost += 5.8;
        }
        let mut same = true;
        let mut origin = None;
        for (f, &pitch) in prev.pitches.iter().enumerate() {
            if prev.moved & (1 << f) == 0 {
                continue;
            }
            let delta = i16::from(v.pitches[f]) - i16::from(pitch);
            if v.moved & (1 << f) == 0 || origin.is_some_and(|x: i16| (x - delta).abs() > 1) {
                same = false;
                break;
            }
            origin = Some(delta);
        }
        if same {
            reposition *= 0.22;
            v.cost -= 1.12;
        }
    }
    if group.len() == 1 && prev.moved.count_ones() == 1 {
        let a = prev.moved.trailing_zeros() as usize;
        let b = fs[0] as usize - 1;
        let p = prev.pitches[a];
        let q = v.pitches[b];
        let delta = oriented(q) - oriented(p);
        let df = b as f64 - a as f64;
        if delta == 0. {
            if a != b {
                v.cost += if dt > 120. { 2.2 } else { 0.2 }
            }
        } else if delta.abs() <= 4.2 {
            if a == b {
                v.cost += 3.8 * rush
            } else if delta * df < 0. {
                // Thumb crossing under the hand, or a long finger over the thumb.
                if (b == 0 && (1..=3).contains(&a)) || (a == 0 && (1..=3).contains(&b)) {
                    v.cost += if (a == 0 && black(p)) || (b == 0 && black(q)) {
                        3.8
                    } else {
                        1.07
                    };
                    v.cost += if a.max(b) == 2 { 0. } else { 0.48 };
                    v.cost += (delta.abs() - 1.35).max(0.) * 2.1;
                    reposition *= 0.19
                } else {
                    v.cost += 6.2
                }
            } else {
                let i = a.min(b);
                let j = a.max(b);
                let effort = tension(i, j, delta.abs());
                v.cost += (delta.abs() - df.abs()).abs() * 0.39 + effort.min(2.1);
                if delta.abs() > SPAN[i][j] {
                    v.cost += 1.3
                }
            }
        } else {
            reposition *= 0.6;
            if delta * df < 0. && delta.abs() < 5.8 {
                v.cost += 0.68;
            }
            v.cost += if a == b && dt < 220. { 0.5 } else { 0. };
        }
    }
    v.cost += reposition * rush;
    Some(v)
}
// Recognise complete, unbroken octave runs, not arbitrary groups of three
// notes. This is a soft recommendation. Holds and user edits still win.
fn pattern_hints(notes: &[Note], ids: &[usize], side: Part) -> Vec<u8> {
    let mut hints = vec![0; ids.len()];
    let pitch = |i: usize| notes[ids[i]].pitch;
    let mut begin = 0;
    while begin + 3 < ids.len() {
        let rising = pitch(begin + 1) > pitch(begin);
        let step = pitch(begin).abs_diff(pitch(begin + 1));
        let arpeggio = (3..=5).contains(&step);
        let stride = if arpeggio { 3 } else { 7 };
        let mut end = begin;
        while end + 1 < ids.len() {
            let a = &notes[ids[end]];
            let b = &notes[ids[end + 1]];
            let interval = b.pitch.abs_diff(a.pitch);
            let valid = if arpeggio {
                (3..=5).contains(&interval)
            } else {
                (1..=2).contains(&interval) && !black(a.pitch) && !black(b.pitch)
            };
            if !valid
                || (b.pitch > a.pitch) != rising
                || b.start - a.start < JOIN
                || b.start - a.end > 320.
                || a.end > b.start + 42.
            {
                break;
            }
            if end + 1 - begin >= stride && b.pitch.abs_diff(pitch(end + 1 - stride)) != 12 {
                break;
            }
            end += 1;
        }
        let count = (end - begin) / stride * stride;
        if count == 0 || black(pitch(begin)) {
            begin += 1;
            continue;
        }
        let outward = rising == (side == Part::Right);
        let middle = if side == Part::Left && pitch(begin) % 12 == 0 && arpeggio {
            4
        } else {
            3
        };
        for offset in 0..=count {
            let i = begin + if outward { offset } else { count - offset };
            hints[i] = if offset == count {
                5
            } else if arpeggio {
                [1, 2, middle][offset % 3]
            } else {
                [1, 2, 3, 1, 2, 3, 4][offset % 7]
            };
        }
        begin += count
    }
    hints
}

fn plan(notes: &mut [Note], side: Part) {
    type FingeringLayer = (Vec<usize>, Vec<([u8; 5], usize)>);
    let ids: Vec<_> = notes
        .iter()
        .filter(|n| n.part == side)
        .map(|n| n.id)
        .collect();
    let sign = if side == Part::Left { -1. } else { 1. };
    let hints = pattern_hints(notes, &ids, side);
    let mut other_until = [f64::NEG_INFINITY; 128];
    let mut opposite = 0;
    let mut prev = vec![Pose::default()];
    let mut history: Vec<FingeringLayer> = vec![];
    let mut begin = 0;
    while begin < ids.len() {
        let t = notes[ids[begin]].start;
        let mut end = begin + 1;
        while end < ids.len()
            && notes[ids[end]].start - t < JOIN
            && notes[ids[begin]].end > notes[ids[end]].start
        {
            end += 1
        }
        let mut group = ids[begin..end].to_vec();
        group.sort_by_key(|&id| notes[id].pitch);
        if sign < 0. {
            group.reverse()
        }
        while opposite < notes.len() && notes[opposite].start < t + JOIN {
            let n = &notes[opposite];
            if n.part.hand() && n.part != side {
                other_until[n.pitch as usize] = other_until[n.pitch as usize].max(n.end);
            }
            opposite += 1;
        }
        // When the two voices converge, leave the inner keys to the
        // thumbs (or the index on a black key) to keep both palms apart.
        let inner = key_x(notes[group[0]].pitch) * sign;
        let gap = (21u8..=108)
            .filter(|k| other_until[*k as usize] > t)
            .map(|k| inner - key_x(k) * sign)
            .fold(f64::INFINITY, f64::min);
        let proximity = ((3.92 - gap) * 0.51).clamp(0., 1.);
        let mut next = Vec::new();
        for fingers in candidates(&group, notes) {
            for (parent, p) in prev.iter().enumerate() {
                if let Some(mut pose) = evaluate(&group, notes, fingers, sign, p) {
                    pose.cost += proximity * [0., 0.94, 3.8, 6., 9.][fingers[0] as usize - 1];
                    if group.len() == 1 && hints[begin] != 0 && hints[begin] != fingers[0] {
                        pose.cost += 2.9;
                    }
                    pose.parent = parent;
                    next.push(pose)
                }
            }
        }
        if next.is_empty() {
            // The score is still audible and editable. Never invent a bent or
            // stretched finger for a voicing that cannot actually be held.
            for &idx in &group {
                notes[idx].conflict = true;
                if !notes[idx].pinned {
                    notes[idx].finger = 0
                }
            }
            let mut v = prev[0];
            v.parent = 0;
            v.fingers = [0; 5];
            v.cost += INF;
            next.push(v);
        }
        next.sort_by(|a, b| order(a.cost, b.cost));
        prev.clear();
        for v in next {
            if prev
                .iter()
                .any(|p| p.pitches == v.pitches && p.moved == v.moved)
            {
                continue;
            }
            prev.push(v);
            if prev.len() >= BEAM {
                break;
            }
        }
        history.push((group, prev.iter().map(|v| (v.fingers, v.parent)).collect()));
        begin = end;
    }
    let mut path = 0;
    for (ids, row) in history.into_iter().rev() {
        let (fs, parent) = row[path];
        for (id, f) in ids.into_iter().zip(fs) {
            if !notes[id].conflict {
                notes[id].finger = f
            }
        }
        path = parent
    }
}
