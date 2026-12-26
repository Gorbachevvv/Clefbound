import type { Note, NoteNames } from '../types'
import { clamp, keys, pitchName } from './geometry'

// Work in key widths. A long label may use free space on either side of
// its key, but it must not cover an overlapping note in the next column.
// The two sweeps also handle long bass notes spanning several short ones.
export function columnSpace(notes: readonly Note[]) {
  const space = new Float32Array(notes.length).fill(2.2)
  const times = new Float64Array(128)
  for (const forward of [true, false]) {
    times.fill(forward ? -Infinity : Infinity)
    const step = forward ? 1 : -1
    for (let i = forward ? 0 : notes.length - 1; i >= 0 && i < notes.length; i += step) {
      const n = notes[i]
      if (n.part === 'off') continue
      const k = n.pitch
      for (let j = Math.max(0, k - 5); j <= Math.min(k + 5, 127); j++) {
        if (j === k || (forward ? times[j] <= n.start : times[j] >= n.end)) continue
        space[i] = Math.min(space[i], Math.abs(keys[k].x - keys[j].x))
      }
      times[k] = forward ? Math.max(times[k], n.end) : n.start
    }
  }
  return space
}

export function pitchMetrics(context: CanvasRenderingContext2D, names: NoteNames) {
  context.save()
  context.font = captionFont(100)
  const widths = new Map<string, number>()
  const result = Array.from({ length: 16 }, (_, key) =>
    Array.from({ length: 12 }, (_, pc) => {
      const label = pitchName(pc, names, key === 15 ? undefined : key - 7)
      if (!widths.has(label)) widths.set(label, context.measureText(label).width / 100)
      return { label, em: widths.get(label)! }
    })
  )
  context.restore()
  return (pitch: number, fifths?: number) => result[fifths === undefined ? 15 : fifths + 7][pitch % 12]
}
const captionFont = (size: number) => '670 ' + size + 'px Inter, "Segoe UI Symbol", sans-serif'

export function stripWidth(pitch: number, unit: number, space: number, em: number) {
  const base = unit * (keys[pitch].black ? 0.593 : 0.855)
  // Keep the distinction between the narrow black and wider white keys.
  // Relax it only when the syllable would otherwise become illegible.
  const readable = Math.max(unit * (keys[pitch].black ? 0.8 : 0.94), em * 8.45 + 4)
  const cap = Math.max(4, Math.min(space * unit - 2, base + 14, readable))
  const target = Math.min(13, Math.max(9, Math.round(unit * 0.43))) * em + 5
  return Math.min(cap, Math.max(base, target))
}

export function caption(
  c: CanvasRenderingContext2D,
  n: Note,
  label: string,
  em: number,
  unit: number,
  x: number,
  end: number,
  height: number,
  fullHeight: number,
  width: number,
  faint: boolean
) {
  // Avoid shrinking or rotating the lettering while a note passes the strike line.
  const pad = n.pinned || n.conflict ? 3 : 1
  const room = width - 2 * (pad + 0.6)
  if (height < 7.8 || room < 6) return false
  const size = clamp(Math.floor(Math.min(unit * 0.5, room / em + 2.3, fullHeight - 2 * pad)), 9, 15)
  const vertical = room < em * 7 && room >= 10 && fullHeight >= Math.ceil(em * size) + 2 * pad
  const length = vertical ? Math.ceil(em * Math.min(size, room)) : size
  if (height < length + (pad - 1) * 2 - 1.2 || (!vertical && room < em * 4.85)) return false
  const y = end - Math.min(height / 2, length / 2 + pad + 2.5)
  if (y < length * 0.5) return false
  c.fillStyle = faint ? '#f2f2eb' : '#20272f'
  c.font = captionFont(size)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  if (vertical) {
    c.save()
    c.translate(x, y)
    c.rotate(-Math.PI / 2)
    c.fillText(label, 0, 0.4, length)
    c.restore()
  } else c.fillText(label, x, y + (size < 12 ? 0.05 : 0.4), room)
  return true
}
