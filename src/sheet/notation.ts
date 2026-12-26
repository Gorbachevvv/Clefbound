import { upper, type Bar, type Note, type Side, type Song } from '../types'
import { spell } from './pitch'

// Local display grid only. Triplet eighths and straight 32nds both fit exactly.
export const quarter = 24
const durations = [96, 72, 48, 36, 24, 18, 12, 9, 6, 3]
export interface Head {
  note: Note
  step: number // diatonic steps above the middle line
  sign?: number // -1 flat, 0 natural, 1 sharp
  column: number
  tiedIn: boolean
  tiedOut: boolean
}
export interface Chord {
  at: number
  end: number
  base: number
  dotted: boolean
  triplet: boolean
  staccato: boolean
  stem?: 'up' | 'down'
  heads: Head[]
}
export interface Measure {
  index: number
  bar: Bar
  length: number
  right: Chord[]
  left: Chord[]
  anchors: { at: number; ms: number }[]
}
interface Span {
  note: Note
  start: number
  end: number
  staccato?: boolean
}

// Integrate the original tempo map, including changes inside a measure. Practice
// speed changes the transport only and must never affect the written rhythm.
export function musicalTime(tempos: Song['tempos']) {
  let total = 0
  const points = tempos.map(({ at, bpm }, i) => {
    if (i) total += ((at - tempos[i - 1].at) * tempos[i - 1].bpm * quarter) / 60000
    return { at, total, rate: (bpm * quarter) / 60000 }
  })
  return {
    ticks(ms: number) {
      const t = points[Math.max(0, upper(points, ms, (p) => p.at) - 1)]
      return t.total + (ms - t.at) * t.rate
    },
    ms(tick: number) {
      const t = points[Math.max(0, upper(points, tick, (p) => p.total) - 1)]
      return t.at + (tick - t.total) / t.rate
    },
  }
}

function headsAt(
  active: Span[],
  at: number,
  end: number,
  side: Side,
  fifths: number,
  signs: Map<number, number>
) {
  const columns: number[] = []
  return active
    .sort((a, b) => b.note.pitch - a.note.pitch)
    .map(({ note, start, end: stop }) => {
      const { line, alter, key } = spell(note.pitch, fifths)
      const tiedIn = start < at
      const head: Head = {
        note,
        step: line - (side === 'right' ? 41 : 29),
        column: 0,
        tiedIn,
        tiedOut: stop > end,
      }
      if (!tiedIn && (signs.get(line) ?? key) !== alter) {
        head.sign = alter
        while (columns[head.column] - line < 6) head.column++
        columns[head.column] = line
        signs.set(line, alter)
      }
      return head
    })
}

// A triplet needs both subdivisions. A single off-grid attack is usually
// expressive timing, and should not turn its neighbours into tuplets.
function tripletBeats(spans: Span[]) {
  const beats = new Map<number, number>()
  for (const { start } of spans) {
    if (start < 0) continue
    const beat = Math.floor((start + 1) / quarter)
    const phase = start - beat * quarter
    const flag = Math.abs(phase - 8) < 1 ? 1 : Math.abs(phase - 16) < 1 ? 2 : phase > 1 ? 4 : 0
    beats.set(beat, (beats.get(beat) ?? 0) | flag)
  }
  return (at: number) => beats.get(Math.floor(at / quarter)) === 3
}

function pulseAt(times: number[], i: number, length: number) {
  const at = times[i]
  const next = times[i + 1] ?? length
  const gap = next - at
  if (![6, 8, 12, 24].includes(gap)) return
  const prev = at - times[i - 1]
  if (prev === gap || (next < length && (times[i + 2] ?? length) - next === gap)) return gap
  // An eighth after a dotted quarter completes the pair even when played short.
  if (prev === 3 * gap && times[i - 1] % quarter === 0) return gap
}

// Keep the rhythmic context of a MIDI track when its chords are distributed
// between hands. This never changes the assigned staff or the playback data.
function lanePulses(spans: Span[], length: number) {
  const lanes = new Map<number, Set<number>>()
  for (const { note, start } of spans) {
    if (start < 0) continue
    let times = lanes.get(note.lane)
    if (!times) lanes.set(note.lane, (times = new Set()))
    times.add(start)
  }
  const pulses = new Map<number, number>()
  for (const [lane, values] of lanes) {
    const times = [...values].sort((a, b) => a - b)
    for (const [i, at] of times.entries()) {
      const gap = pulseAt(times, i, length)
      if (gap) pulses.set(lane * length + at, gap)
    }
  }
  return pulses
}

// Note-off is the end of the key press, not necessarily the written duration.
// Only infer a short articulation when another onset confirms the same pulse.
function quantize(
  spans: Span[],
  length: number,
  triplet: (at: number) => boolean,
  pulses: Map<number, number>
) {
  const starts = new Map<number, Map<number, Span>>()
  for (const span of spans) {
    const at = Math.max(0, span.start)
    let group = starts.get(at)
    if (!group) starts.set(at, (group = new Map()))
    const prev = group.get(span.note.pitch)
    // Prefer a new attack to a carried note, and the longer of doubled unisons.
    if (!prev || prev.start < span.start || (prev.start === span.start && prev.end < span.end))
      group.set(span.note.pitch, span)
  }

  const times = [...starts.keys()].sort((a, b) => a - b)
  const repeats = new Map<number, number>()
  for (let i = times.length - 1; i >= 0; i--) {
    const at = times[i]
    const next = times[i + 1] ?? length
    const gap = next - at
    const pulse = pulseAt(times, i, length)
    for (const span of starts.get(at)!.values()) {
      const raw = span.end - at
      const total = span.end - span.start
      const step = pulses.get(span.note.lane * length + at) ?? pulse
      const repeat = repeats.get(span.note.pitch) ?? Infinity
      repeats.set(span.note.pitch, at)
      if (span.end > length + 1.5) span.end = length + 1
      else if (span.start >= 0 && step && raw >= step * 0.34 && raw <= step * 0.64) {
        span.end = at + step
        span.staccato = true
      } else if (raw >= gap * 0.8 && raw <= gap * 1.13 && Math.abs(raw - gap) < quarter / 4) span.end = next
      else if (span.start < 0 && length - span.end < Math.min(total * 0.08, quarter * 0.66)) {
        // A release slightly before the final bar line of a multi-bar note.
        span.end = length
      } else {
        const unit = triplet(at) ? 8 : raw < 4.5 || gap === 3 ? 3 : 6
        let value = Math.max(unit, Math.round(raw / unit) * unit)
        if (unit === 6 && Math.abs(raw - 9) < 0.75) value = 9
        // Match long values even while another voice is moving underneath.
        const written = durations.find((d) => d >= 24 && Math.abs(raw - d) <= d * 0.08)
        span.end = Math.min(length, at + (written ?? value), raw < gap ? next : Infinity)
      }
      span.end = Math.min(span.end, repeat)
    }
  }
  return times.flatMap((at) => [...starts.get(at)!.values()])
}

function snapStarts(spans: Span[], length: number) {
  const isTriplet = tripletBeats(spans)
  for (const span of spans) {
    if (span.start < 0) continue
    const unit = isTriplet(span.start) ? 8 : 3
    span.start = Math.min(length - 3, Math.round(span.start / unit) * unit)
  }
  return isTriplet
}

function rhythm(
  spans: Span[],
  length: number,
  bar: Bar,
  side: Side,
  isTriplet: (at: number) => boolean,
  pulses: Map<number, number>
): Chord[] {
  if (!spans.length)
    return [{ at: 0, end: length, base: 96, dotted: false, triplet: false, staccato: false, heads: [] }]
  const notes = quantize(spans, length, isTriplet, pulses)
  const groups = new Map<number, { at: number; end: number; triplet: boolean; notes: Span[] }>()
  const beat = (quarter * 4) / bar.denom
  const restUnit = bar.beats >= 6 && bar.beats % 3 === 0 && bar.denom >= 8 ? beat * 3 : beat

  function write(at: number, stop: number, note?: Span) {
    while (at < stop) {
      let remaining = stop - at
      if (!note) {
        const partial = at % restUnit
        if (partial || bar.beats === 3 || restUnit !== quarter)
          remaining = Math.min(remaining, restUnit - partial)
        else if (at % (2 * quarter)) remaining = Math.min(remaining, quarter)
      }
      const triplet = isTriplet(at) && (remaining < quarter || at % quarter !== 0)
      const size = triplet ? Math.min(8, remaining) : (durations.find((d) => d <= remaining) ?? remaining)
      const end = at + size
      const key = at * (length + 1) + end
      let group = groups.get(key)
      if (!group) groups.set(key, (group = { at, end, triplet, notes: [] }))
      if (note) group.notes.push(note)
      at = end
    }
  }

  // Write each voice independently. A chord in the middle of a held bass
  // is not a reason to split or tie the bass. Only silence in ALL voices
  // needs a rest on this staff.
  let covered = 0
  for (const note of notes) {
    const at = Math.max(0, note.start)
    if (at > covered) write(covered, at)
    const stop = Math.min(length, note.end)
    write(at, stop, note)
    covered = Math.max(covered, stop)
  }
  if (covered < length) write(covered, length)

  const signs = new Map<number, number>()
  const result: Chord[] = []
  for (const { at, end, triplet, notes } of [...groups.values()].sort(
    (a, b) => a.at - b.at || b.end - a.end
  )) {
    const size = end - at
    const dotted = !triplet && [72, 36, 18, 9].includes(size)
    const chord: Chord = {
      at,
      end,
      triplet,
      dotted,
      base: triplet ? 12 : dotted ? (size * 2) / 3 : Math.max(3, size),
      staccato: notes.some((n) => n.staccato && n.start === at && n.end === end),
      heads: headsAt(notes, at, end, side, bar.fifths, signs),
    }
    const previous = result.at(-1)
    if (previous?.at === at) {
      const higher = previous.heads[0].step > chord.heads[0].step
      previous.stem = higher ? 'up' : 'down'
      chord.stem = higher ? 'down' : 'up'
    }
    result.push(chord)
  }
  return result
}

export class Notation {
  readonly time: ReturnType<typeof musicalTime>
  private ends: number[]
  constructor(readonly song: Song) {
    this.time = musicalTime(song.tempos)
    let last = 0
    this.ends = song.notes.map((n) => (last = Math.max(last, n.end)))
  }
  // Build only the bars visible on the current line, even after a long seek.
  measure(index: number, preview: number | null): Measure {
    const { notes, bars } = this.song
    const bar = bars[index]
    const origin = this.time.ticks(bar.start)
    const actual = this.time.ticks(bar.end) - origin
    // Exporters often stop the file at the last note-off, just short of
    // the bar line. Preserve actual short measures and the transport end.
    const nominal = (bar.beats * 4 * quarter) / bar.denom
    const fullEnding =
      index === bars.length - 1 &&
      actual >= nominal * 0.88 &&
      actual <= nominal &&
      nominal - actual < quarter / 2
    const length = Math.max(3, Math.round((fullEnding ? nominal : actual) / 3) * 3)
    const parts: Record<Side, Span[]> = { left: [], right: [] }
    const first = upper(this.ends, bar.start, (end) => end)
    for (let i = first; i < notes.length && notes[i].start < bar.end; i++) {
      const n = notes[i]
      if (n.end <= bar.start || (n.part !== 'left' && n.part !== 'right')) continue
      if (preview !== null && n.lane !== preview) continue
      const start = this.time.ticks(n.start) - origin
      const end = this.time.ticks(n.end) - origin
      if (start < 0 && end <= 1.5) continue
      parts[n.part].push({ note: n, start, end })
    }
    const upperTriplets = snapStarts(parts.right, length)
    const lowerTriplets = snapStarts(parts.left, length)
    const pulses = lanePulses([...parts.left, ...parts.right], length)
    const right = rhythm(parts.right, length, bar, 'right', upperTriplets, pulses)
    const left = rhythm(parts.left, length, bar, 'left', lowerTriplets, pulses)
    const times = new Map<number, number>()
    for (const chord of [...right, ...left]) {
      const attacks = chord.heads.filter((h) => !h.tiedIn).map((h) => h.note.start)
      times.set(chord.at, Math.min(times.get(chord.at) ?? Infinity, ...attacks))
    }
    const anchors = [...times]
      .sort(([a], [b]) => a - b)
      .map(([at, ms]) => ({
        at,
        ms: Number.isFinite(ms) ? ms : this.time.ms(origin + at),
      }))
    return { index, bar, length, right, left, anchors }
  }
}
