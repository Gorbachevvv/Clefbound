import { t } from '../i18n.svelte'
import type { Note, NoteNames } from '../types'
import { spell } from '../sheet/pitch'
import { BLACK_DEPTH, WHITE_DEPTH } from './dimensions'
export const LOW = 21,
  HIGH = 108,
  WHITES = 52
export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))
export const mix = (a: number, b: number, k: number) => a + (b - a) * k
export function ease(t: number) {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}
// The approach belongs to the finger. Travel of the key starts on the attack.
export function travel(start: number, end: number, pos: number) {
  const duration = Math.max(0.001, end - start)
  return pos < end
    ? ease((pos - start) / Math.min(28, duration * 0.3))
    : 1 - ease((pos - end) / Math.min(68, duration * 0.37))
}
const accidental: Record<number, number> = { 1: -0.12, 3: 0.12, 6: -0.15, 8: 0, 10: 0.15 }
const solfege = new Map<string, string[]>()
export const pitchClasses = {
  get solfege() {
    const names = t('solfege')
    const cached = solfege.get(names)
    if (cached) return cached
    const [doName, re, mi, fa, sol, la, si] = names.split(' ')
    const values = [doName, doName + '♯', re, re + '♯', mi, fa, fa + '♯', sol, sol + '♯', la, la + '♯', si]
    solfege.set(names, values)
    return values
  },
  letters: ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'],
}
export function pitchName(pitch: number, style: NoteNames = 'solfege', fifths?: number) {
  if (fifths === undefined) return pitchClasses[style][pitch % 12]
  const { line, alter } = spell(pitch, fifths)
  const letter = [0, 2, 4, 5, 7, 9, 11][((line % 7) + 7) % 7]
  return pitchClasses[style][letter] + ['♭', '', '♯'][alter + 1]
}
export function noteName(pitch: number, style: NoteNames = 'solfege', fifths?: number) {
  const octave = fifths === undefined ? pitch / 12 : spell(pitch, fifths).line / 7
  return pitchName(pitch, style, fifths) + (Math.floor(octave) - 1)
}
export interface Key {
  pitch: number
  x: number
  black: boolean
  w: number
}
export const BLACK_KEY_WIDTH = 0.585
let white = -12
// Positions are in natural key widths. Do not quantize to CSS pixels.
export const keys: Key[] = Array.from({ length: 128 }, (_, pitch) => {
  const offset = accidental[pitch % 12]
  const black = offset !== undefined
  const x = black ? white + offset : white++ + 0.5
  return { pitch, black, x, w: black ? BLACK_KEY_WIDTH : 1 }
})
export const keyboard = keys.slice(LOW, HIGH + 1).sort((a, b) => +a.black - +b.black)
export interface View {
  first: number
  count: number
}
export const fullView = (): View => ({ first: 0, count: WHITES })
export function fitView(low: number, high: number, minimum = 17): View {
  const a = keys[clamp(low, LOW, HIGH)].x,
    b = keys[clamp(high, LOW, HIGH)].x
  const count = clamp(Math.ceil(b - a) + 8, minimum, WHITES)
  return { first: clamp(Math.round((a + b - count) / 2), 0, WHITES - count), count }
}
export const LOOK_AHEAD = 3800
export const minimumKeys = (width: number, height: number) =>
  Math.min(WHITES, Math.ceil(width / (height * 0.088)))
export function projection(width: number, height: number, view: View, hands = true) {
  const count = clamp(view.count, minimumKeys(width, height), WHITES)
  const first = clamp(Math.round(view.first + (view.count - count) / 2), 0, WHITES - count)
  const unit = width / count
  // The key front is a fixed distance from the window edge. Only the
  // visible part of the wrist is cropped. Camera and keybed keep one scale.
  const inset = Math.min(hands ? 24 : 6, height * 0.055)
  const sy = Math.min(unit * 0.88, (height * 0.39) / WHITE_DEPTH)
  const board = WHITE_DEPTH * sy + inset
  const depth = board / sy
  const strike = height - board
  return {
    width,
    height,
    first,
    count,
    unit,
    board,
    strike,
    sy,
    depth,
    inset,
    x: (pitch: number) => (keys[pitch].x - first) * unit,
  }
}
export type Projection = ReturnType<typeof projection>

// Hit-test in CSS pixels, using the same fractional positions as the renderer.
export function keyAt(p: Projection, x: number, y: number) {
  if (x < 0 || x >= p.width || y < p.strike || y >= p.height - p.inset) return
  const q = x / p.unit + p.first
  if (y < p.strike + BLACK_DEPTH * p.sy) {
    const black = keyboard.find((k) => k.black && Math.abs(k.x - q) <= k.w / 2)
    if (black) return black.pitch
  }
  return keyboard[Math.floor(q)]?.pitch
}

// Bar labels move at the same speed as the notes. Test their score-time
// strip so that layout stays stable throughout a vertical scroll.
export function barLabelX(
  p: Projection,
  notes: readonly Note[],
  first: number,
  last: number,
  at: number,
  scale: number,
  digits: number,
  strip?: (i: number) => number
) {
  const radius = digits * 4.75 + 4
  const inset = Math.max(22, radius + 8)
  let left = true,
    right = true
  for (let i = first; i < last; i++) {
    const n = notes[i]
    if (n.start > at + 25 / scale) break
    if (n.end < at + 3 / scale || n.part === 'off') continue
    const reach = radius + (strip ? strip(i) * 0.5 : p.unit * (keys[n.pitch].black ? 0.3 : 0.43))
    const x = p.x(n.pitch)
    if (Math.abs(x - inset) < reach) left = false
    if (Math.abs(p.width - inset - x) < reach) right = false
    if (!left && !right) return null
  }
  return left ? inset : p.width - inset
}

// Keep a digit on its own key column. Try the nearest free space above and
// below without moving a label that is already marking an actual contact.
export function labelY(
  x: number,
  y: number,
  min: number,
  max: number,
  space: number,
  xs: Float32Array,
  ys: Float32Array,
  n: number
) {
  let up = clamp(y, min, max),
    down = up
  for (let pass = 0; pass < n; pass++) {
    let dirty = false
    for (let i = 0; i < n; i++) {
      const dx = x - xs[i]
      if (Math.abs(dx) >= space) continue
      const d = Math.sqrt(space * space - dx * dx)
      if (Math.abs(up - ys[i]) < d - 0.001) {
        up = ys[i] - d
        dirty = true
      }
      if (Math.abs(down - ys[i]) < d - 0.001) {
        down = ys[i] + d
        dirty = true
      }
    }
    if (!dirty) break
  }
  if (up < min && down > max) return NaN
  return up < min || (down <= max && down - y < y - up) ? down : up
}
