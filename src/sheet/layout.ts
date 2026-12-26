import { clamp } from '../scene/geometry'
import { upper, type Bar } from '../types'
import { type Chord, type Measure, type Notation, quarter } from './notation'

export interface PrintedBar {
  measure: Measure
  left: number
  right: number
  key: boolean
  meter: boolean
  x: Map<number, number>
  anchors: { x: number; ms: number; tick: number }[]
}
export interface Line {
  bars: PrintedBar[]
  unit: number
  top: number
  bottom: number
  start: number
  end: number
}

export const meterWidth = (bar: Bar) => Math.max(String(bar.beats).length, String(bar.denom).length) * 1.9 + 1
export const keyWidth = (fifths: number) => Math.abs(fifths) * 1.12 + (fifths ? 0.6 : 0)

function spacing(measure: Measure) {
  const before = new Map<number, number>()
  const after = new Map<number, number>()
  for (const { at, heads, base, dotted } of [...measure.left, ...measure.right]) {
    const signs = Math.max(0, ...heads.map((h) => (h.sign === undefined ? 0 : h.column + 1)))
    const seconds = heads.some((h, i) => i && heads[i - 1].step - h.step < 2)
    before.set(at, Math.max(before.get(at) ?? 0, signs * 1.15 + Number(seconds)))
    const flag = heads.length && base < quarter ? 0.7 : 0
    after.set(at, Math.max(after.get(at) ?? 0, flag + Number(dotted) * 0.7 + Number(seconds)))
  }
  let width = 1.55
  const offsets = measure.anchors.map(({ at }, i) => {
    const next = measure.anchors[i + 1]
    const delta = (next?.at ?? measure.length) - at
    width += before.get(at)!
    const x = width
    const space = Math.max(2.1, 2.65 * Math.sqrt(delta / quarter))
    width += Math.max(space - (next ? 0 : 1), (next ? 1.95 : 1.45) + after.get(at)!)
    return x
  })
  return { offsets, width: Math.max(5.5, width) }
}

function limits(chords: Chord[]) {
  let above = 0,
    below = 0
  for (const chord of chords)
    for (const { step } of chord.heads) {
      above = Math.max(above, step / 2)
      below = Math.max(below, -step / 2)
    }
  return { above, below }
}

// Work in staff spaces. Both hands share one set of horizontal positions,
// so a chord and a rest starting on the same beat always align.
export function layout(
  notation: Notation,
  first: number,
  width: number,
  height: number,
  preview: number | null
): Line {
  let line = compose(notation, first, width, height, preview)
  // When seeking near the end, keep some of the lead-in visible rather
  // than leaving a single measure isolated at the far left.
  while (
    line.start > 0 &&
    line.end === notation.song.bars.length &&
    line.bars.at(-1)!.right * line.unit < width * 0.85
  ) {
    const previous = compose(notation, line.start - 1, width, height, preview)
    if (previous.end !== line.end) break
    line = previous
  }
  return line
}

function compose(
  notation: Notation,
  first: number,
  width: number,
  height: number,
  preview: number | null
): Line {
  const all = notation.song.bars
  const indent = 7.25
  const header = indent + keyWidth(all[first].fifths) + meterWidth(all[first])
  const available = width / (height / 19) - header - 2
  const row = []
  let used = 0
  let top = 5.7,
    gap = 8.6,
    bottom = 4.7
  for (let i = first; i < all.length; i++) {
    const measure = notation.measure(i, preview)
    const bar = all[i],
      prev = all[i - 1]
    const key = i !== first && bar.fifths !== prev.fifths
    const meter = i !== first && (bar.beats !== prev.beats || bar.denom !== prev.denom)
    const prefix = (key ? keyWidth(bar.fifths || prev.fifths) + 1 : 0) + (meter ? meterWidth(bar) + 0.8 : 0)
    const rhythm = spacing(measure)
    if (row.length && used + rhythm.width + prefix > available * 1.07) break
    row.push({ measure, key, meter, prefix, ...rhythm })
    used += rhythm.width + prefix
    const treble = limits(measure.right),
      bass = limits(measure.left)
    top = Math.max(top, treble.above + 2.2)
    gap = Math.max(gap, treble.below + bass.above + 2.5)
    bottom = Math.max(bottom, bass.below + 1.6)
  }
  const unit = height / (top + gap + bottom)
  const stretch = Math.min(1.7, (width / unit - header - 2) / used)
  let left = header
  const bars = row.map(({ measure, key, meter, prefix, offsets, width }) => {
    const start = left
    left += (width + prefix) * stretch
    const x = new Map<number, number>()
    const anchors = measure.anchors.map(({ at, ms }, i) => {
      const px = start + (prefix + offsets[i]) * stretch
      x.set(at, px)
      return { ms, x: px, tick: notation.time.ticks(ms) }
    })
    anchors.push({ ms: measure.bar.end, x: left, tick: notation.time.ticks(measure.bar.end) })
    return { measure, key, meter, left: start, right: left, x, anchors }
  })
  return { bars, unit, top, bottom: top + gap, start: first, end: first + bars.length }
}

export function cursorAt(bar: PrintedBar, tick: number) {
  const anchors = bar.anchors
  const i = clamp(
    upper(anchors, tick, (a) => a.tick),
    1,
    anchors.length - 1
  )
  const from = anchors[i - 1],
    to = anchors[i]
  return from.x + (to.x - from.x) * clamp((tick - from.tick) / Math.max(0.0001, to.tick - from.tick), 0, 1)
}

export function seekAt(line: Line, pixel: number) {
  const x = pixel / line.unit
  const bar = line.bars.find((b) => b.right > x)
  if (!bar || x < bar.left) return
  const anchors = bar.anchors
  const i = Math.min(
    upper(anchors, x, (a) => a.x),
    anchors.length - 2
  )
  const before = anchors[i - 1],
    after = anchors[i]
  return before && x - before.x < after.x - x ? before.ms : after.ms
}
