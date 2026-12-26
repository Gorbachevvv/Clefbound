import type { Part, Side, Bar } from '../types'
import type { Chord } from './notation'
import { quarter } from './notation'
import { keyWidth, type Line } from './layout'

// SMuFL (Bravura). Glyphs are positioned relative to a staff line, with
// four staff spaces per em. All coordinates below are in staff spaces.
const signs = ['\uE260', '\uE261', '\uE262']
const filled = '\uE0A4'
type Context = CanvasRenderingContext2D
function glyph(c: Context, value: string, x: number, y: number, em = 4) {
  c.font = em + 'px Bravura'
  c.fillText(value, x, y)
}
function rule(c: Context, x: number, y: number, end: number, bottom: number, width: number) {
  c.strokeStyle = c.fillStyle
  c.lineWidth = width
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(end, bottom)
  c.stroke()
}
function meter(c: Context, bar: Bar, x: number, y: number) {
  const size = Math.max(String(bar.beats).length, String(bar.denom).length)
  for (const [i, value] of [bar.beats, bar.denom].entries()) {
    const digits = String(value)
    for (let j = 0; j < digits.length; j++)
      glyph(
        c,
        String.fromCharCode(0xe080 + Number(digits[j])),
        x + ((size - digits.length) / 2 + j) * 1.9,
        y - 1 + 2 * i
      )
  }
}
function key(c: Context, count: number, x: number, y: number, bass: boolean, cancel = false) {
  const steps = count > 0 ? [4, 1, 5, 2, -1, 3, 0] : [0, 3, -1, 2, -2, 1, -3]
  for (let i = 0; i < Math.abs(count); i++)
    glyph(c, signs[cancel ? 1 : 1 + Math.sign(count)], x + 1.12 * i, y - steps[i] / 2 + Number(bass))
}

function tie(c: Context, x: number, end: number, y: number, up: boolean) {
  if (end <= x) return
  const side = up ? 1 : -1
  const bend = side * Math.min(1.05, 0.26 * (end - x))
  y += side * 0.45
  c.beginPath()
  c.moveTo(x, y)
  c.quadraticCurveTo((x + end) / 2, y + bend, end, y)
  c.quadraticCurveTo((x + end) / 2, y + bend + side * 0.24, x, y)
  c.fill()
}

function dots(c: Context, x: number, y: number) {
  c.beginPath()
  c.arc(x, y, 0.17, 0, Math.PI * 2)
  c.fill()
}

function rest(c: Context, chord: Chord, x: number, y: number) {
  const index = Math.round(Math.log2(96 / chord.base))
  glyph(c, String.fromCharCode(0xe4e3 + index), x - 0.55, y - Number(index === 0))
  if (chord.dotted) dots(c, x + 1, y - 0.5)
}

const beams = (chord: Chord) => Math.max(0, Math.round(Math.log2(quarter / chord.base)))
function group(c: Context, line: Line, index: number, side: Side, chords: Chord[], y: number) {
  const bar = line.bars[index]
  const next = line.bars[index + 1]
  const steps = chords.flatMap((chord) => chord.heads.map((h) => h.step))
  const lowest = Math.min(...steps),
    highest = Math.max(...steps)
  // Keep the articulation below mid-staff bass chords, away from low treble notes.
  const bassChord =
    side === 'left' &&
    chords.length === 1 &&
    steps.length > 1 &&
    lowest <= 0 &&
    highest < 4 &&
    !bar.measure.right.some(
      (c) => c.at <= chords[0].at && c.end > chords[0].at && c.heads.some((h) => h.tiedOut && h.step < -4)
    )
  const up = chords[0].stem ? chords[0].stem === 'up' : bassChord || lowest + highest < 0
  const dir = up ? -1 : 1
  const beamed = chords.length > 1
  const edge = up ? highest : lowest
  const tip = y - edge / 2 + dir * 3.35
  const stems: number[] = []
  for (const chord of chords) {
    const x = bar.x.get(chord.at)!
    const whole = chord.base === 96
    const radius = whole ? 0.844 : 0.59
    const stem = x - dir * (radius - 0.06)
    const heads = up ? [...chord.heads].reverse() : chord.heads
    const low = Math.min(...heads.map((h) => h.step))
    const high = Math.max(...heads.map((h) => h.step))
    for (let i = 6; i <= Math.max(high, -low); i += 2) {
      if (high >= i) rule(c, x - radius - 0.36, y - i / 2, x + radius + 0.36, y - i / 2, 0.15)
      if (low <= -i) rule(c, x - radius - 0.36, y + i / 2, x + radius + 0.36, y + i / 2, 0.15)
    }
    const seconds = heads.some((h, i) => i > 0 && Math.abs(h.step - heads[i - 1].step) < 2)
    let flip = false
    for (const [i, h] of heads.entries()) {
      flip = !flip && i > 0 && Math.abs(h.step - heads[i - 1].step) < 2
      const xx = x - (flip ? dir * radius * 1.86 : 0)
      const yy = y - h.step / 2
      if (h.sign !== undefined)
        glyph(c, signs[h.sign + 1], x - radius - 1.3 - h.column * 1.16 - Number(seconds && !up) * 1.15, yy)
      glyph(c, whole ? '\uE0A2' : chord.base === 48 ? '\uE0A3' : filled, xx - radius, yy)
      if (chord.dotted) {
        const flag = up && !beamed && beams(chord) > 0
        dots(c, xx + radius + (flag ? 1.4 : 0.45), yy - (h.step % 2 === 0 ? 0.5 : 0))
      }
      if (h.tiedOut) {
        const across = next && !next.key && !next.meter ? next.x.get(0) : undefined
        const to = bar.x.get(chord.end) ?? across ?? bar.right
        // Keep the arc outside intervening voices on the same staff.
        const lowerVoice = bar.measure[side].some(
          (other) => other.at > chord.at && other.at < chord.end && other.heads.some((o) => o.step < h.step)
        )
        tie(c, xx + (lowerVoice ? 0.65 : 0.38), to - 0.38, yy, up && !lowerVoice)
      }
      if (h.tiedIn && chord.at === 0 && (!index || bar.key || bar.meter)) tie(c, xx - 1.6, xx - 0.38, yy, up)
    }
    if (chord.staccato) {
      // One articulation for the chord, opposite the stem, clear of staff lines.
      const outer = up ? low : high
      dots(c, x, y - outer / 2 - dir * (outer % 2 === 0 && Math.abs(outer) < 4 ? 1.5 : 1))
    }
    if (!whole) {
      const flags = beams(chord)
      const end = beamed ? tip : tip + dir * Math.max(0, flags - 2) * 0.65
      rule(c, stem, y - (up ? low : high) / 2 + dir * 0.17, stem, end, 0.135)
      stems.push(stem)
      if (!beamed && flags)
        glyph(c, String.fromCharCode(0xe240 + (flags - 1) * 2 + Number(!up)), stem - 0.065, end)
    }
  }
  if (!beamed) return
  const levels = chords.map(beams)
  for (let level = 1; level <= Math.max(...levels); level++) {
    for (let i = 0; i < levels.length; i++) {
      if (levels[i] < level) continue
      const first = i
      while (levels[i + 1] >= level) i++
      const hook = first === i
      const x = stems[first] - (hook && i > 0 ? 0.94 : 0.065)
      const end = stems[i] + (hook && i === 0 ? 0.94 : 0.065)
      c.fillRect(x, tip - dir * (level - 1) * 0.76, end - x, -dir * 0.48)
    }
  }
  if (chords[0].triplet) glyph(c, '\uE883', (stems[0] + stems.at(-1)!) / 2 - 0.48, tip + dir * 1.12, 3.8)
}

function staff(c: Context, line: Line, index: number, side: Side, y: number) {
  const b = line.bars[index]
  const chords = b.measure[side]
  const { beats, denom } = b.measure.bar
  const unit = ((quarter * 4) / denom) * (denom >= 8 && beats >= 6 && beats % 3 === 0 ? 3 : 1)
  for (let i = 0; i < chords.length;) {
    const first = chords[i]
    if (!first.heads.length) {
      const x = chords.length === 1 ? (b.left + b.right) / 2 : b.x.get(first.at)!
      rest(c, first, x, y)
      i++
      continue
    }
    const run = [first]
    i++
    if (beams(first) && !first.stem) {
      const beat = first.triplet ? quarter : unit
      while (
        i < chords.length &&
        !chords[i].stem &&
        run.at(-1)!.end === chords[i].at &&
        chords[i].heads.length &&
        beams(chords[i]) &&
        chords[i].triplet === first.triplet &&
        Math.floor(chords[i].at / beat) === Math.floor(first.at / beat)
      )
        run.push(chords[i++])
    }
    group(c, line, index, side, run, y)
  }
}

export function printLine(canvas: HTMLCanvasElement, line: Line, hand: Part, last: boolean) {
  const { unit, top, bottom, bars } = line
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(canvas.clientWidth * dpr)
  canvas.height = Math.round(canvas.clientHeight * dpr)
  const c = canvas.getContext('2d')!
  const style = getComputedStyle(canvas)
  const color = (name: string) => style.getPropertyValue('--sheet-' + name).trim()
  const ink = color('ink'),
    lines = color('lines')
  c.scale(dpr * unit, dpr * unit)
  const right = bars.at(-1)!.right
  const first = bars[0].measure.bar
  c.fillStyle = ink
  glyph(c, '\uE000', 0.8, bottom + 2, bottom - top + 4)
  rule(c, 2.4, top - 2, 2.4, bottom + 2, 0.17)

  for (const side of ['right', 'left'] as const) {
    const bass = side === 'left',
      y = bass ? bottom : top
    c.fillStyle = lines
    for (let i = -2; i <= 2; i++) rule(c, 2.4, y + i, right, y + i, 0.11)
    c.fillStyle = ink
    glyph(c, bass ? '\uE062' : '\uE050', 3.3, y + (bass ? -1 : 1))
    key(c, first.fifths, 6.8, y, bass)
    meter(c, first, 7.25 + keyWidth(first.fifths), y)
    for (const [i, b] of bars.entries()) {
      let x = b.left + 0.65
      const { bar } = b.measure
      c.fillStyle = ink
      if (b.key) {
        const count = bar.fifths || bars[i - 1].measure.bar.fifths
        key(c, count, x, y, bass, !bar.fifths)
        x += keyWidth(count) + 0.8
      }
      if (b.meter) meter(c, bar, x, y)
      c.fillStyle = color(side)
      c.globalAlpha = hand === 'auto' || hand === side ? 1 : 0.57
      staff(c, line, i, side, y)
      c.globalAlpha = 1
    }
  }
  for (const b of bars) {
    c.fillStyle = lines
    rule(c, b.right, top - 2, b.right, bottom + 2, 0.135)
    c.fillStyle = color('number')
    c.font = '550 ' + Math.max(1.2, 11 / unit) + 'px Inter, sans-serif'
    c.fillText(String(b.measure.index + 1), b.left + 0.35, 1.65)
  }
  if (last) {
    c.fillStyle = ink
    rule(c, right + 0.55, top - 2, right + 0.55, bottom + 2, 0.43)
  }
}
