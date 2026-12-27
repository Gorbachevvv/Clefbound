import { t } from '../i18n.svelte'
import type { Song } from '../types'
import { preciseTime, upper } from '../types'
import { LOOK_AHEAD, clamp, type Projection } from './geometry'

export type PedalCue = { at: number; action: 'press' | 'lift' | 'change' }
const time = (cue: PedalCue) => cue.at

// CC64 is channel-wide. Merge overlapping hands and simultaneous staff copies.
// A one-tick release followed by a press must survive even a missed frame.
// This is a visual reduction only: the original pedal data and tails stay intact.
export function pedalCues(song: Song) {
  const cues: PedalCue[] = []
  if (!song.pedals.length) return cues
  let piano = 0
  for (const n of song.notes) {
    if (n.part !== 'off' && n.part !== 'back') piano |= 1 << song.lanes[n.lane].channel
  }
  let held = 0
  for (let i = 0; i < song.pedals.length;) {
    const at = song.pedals[i].at
    const before = held
    let lifted = 0
    do {
      const e = song.pedals[i++]
      const bit = (1 << e.channel) & piano
      if (e.down) held |= bit
      else {
        lifted |= bit
        held &= ~bit
      }
    } while (i < song.pedals.length && song.pedals[i].at === at)
    if (!held) {
      if (before) cues.push({ at, action: 'lift' })
    } else if (!before) {
      const last = cues.at(-1)
      if (last?.action === 'lift' && at - last.at <= 90) {
        last.action = 'change'
        last.at = at
      } else cues.push({ at, action: 'press' })
    } else if (!(before & ~lifted)) {
      cues.push({ at, action: 'change' })
    }
  }
  return cues
}

export type Obstacle = { left: number; right: number; top: number; bottom: number }
export type PedalMark = {
  cue: PedalCue
  x: number
  y: number
  label: boolean
  emphasis: number
  alpha: number
}

// The tip arrives at the strike line at the same instant as a note. For a
// brief time after that, keep the mark legible instead of dropping a frame.
export function pedalMarks(
  cues: PedalCue[],
  pos: number,
  p: Projection,
  rate: number,
  obstacles: Obstacle[]
) {
  const marks: PedalMark[] = []
  const linger = 185 * (rate || 1)
  const next = upper(cues, pos, time)
  const through = upper(cues, pos + LOOK_AHEAD, time)
  const inset = clamp(Math.round(p.width * 0.02), 22, 36)
  // When scrubbing or waiting, never prompt the player to repeat a past
  // action. During playback, give the next cue priority over a fading one.
  const since = next ? pos - cues[next - 1].at : Infinity
  const space = next === through || (cues[next].at - pos) * p.strike >= 24 * LOOK_AHEAD
  const first = since < 1 || (rate > 0 && since < linger && space) ? next - 1 : next
  for (let i = first; i < through; i++) {
    const cue = cues[i]
    const delta = cue.at - pos
    const bottom = p.strike * (1 - Math.max(delta, 0) / LOOK_AHEAD)
    if (bottom < 2) break
    const y = bottom - 12
    if (marks.length && marks[marks.length - 1].y - y < 24) continue
    // Keep a steady right margin. Only step inwards for a high note or
    // a bar number that would otherwise be covered by the symbol.
    const clear = (left: number, right: number) =>
      !obstacles.some((o) => o.bottom > y - 13 && o.top < y + 13 && o.right > left && o.left < right)
    let x = p.width - inset
    while (x >= p.width - 112 && !clear(x - 13, x + 13)) x -= 26
    // At a high zoom a single chord can fill the right margin completely.
    // Keep the symbol visible on the opposite edge when there is room.
    if (x < p.width - 112) {
      x = inset
      while (x <= 112 && !clear(x - 13, x + 13)) x += 26
      if (x > 112) continue
    }
    const label = marks.length === 0 && x >= 60 && clear(x - 54, x - 13)
    const emphasis = 1 - clamp(Math.abs(delta) / linger, 0, 1)
    const alpha = delta < 0 ? 1 - Math.pow(-delta / linger, 2) : clamp(bottom / 26, 0, 1)
    marks.push({ cue, x, y, label, emphasis, alpha })
  }
  return marks
}

const instructions = () => ({
  press: t('pedalDown'),
  lift: t('pedalUp'),
  change: t('pedalChange'),
})
export function pedalHint(marks: PedalMark[], x: number, y: number) {
  const mark = marks.find((m) => Math.abs(m.y - y) <= 12 && x >= m.x - (m.label ? 54 : 13) && x <= m.x + 13)
  return mark ? instructions()[mark.cue.action] + ' · ' + preciseTime(mark.cue.at) : undefined
}

function arrow(c: CanvasRenderingContext2D, x: number, direction: number) {
  c.moveTo(x, -8 * direction)
  c.lineTo(x, 8 * direction)
  c.moveTo(x - 4.5, 3.5 * direction)
  c.lineTo(x, 8 * direction)
  c.lineTo(x + 4.5, 3.5 * direction)
}

export function drawPedals(c: CanvasRenderingContext2D, marks: PedalMark[]) {
  for (const m of marks) {
    c.save()
    c.translate(m.x, m.y)
    c.globalAlpha = m.alpha
    c.lineCap = c.lineJoin = 'round'
    c.beginPath()
    if (m.cue.action === 'change') {
      arrow(c, -5, -1)
      arrow(c, 5, 1)
    } else arrow(c, 0, m.cue.action === 'press' ? 1 : -1)
    // A dark keyline keeps the arrows readable over the beat grid.
    c.strokeStyle = '#191a1c'
    c.lineWidth = 5
    c.stroke()
    c.lineWidth = 2 + 0.7 * m.emphasis
    c.strokeStyle = c.fillStyle = m.label ? '#e5cda3' : '#c1b399'
    c.stroke()
    if (m.label) {
      c.font = 'italic 600 16px Georgia, serif'
      c.textBaseline = 'middle'
      c.textAlign = 'right'
      c.fillText('Ped.', -17, 1)
    }
    if (m.emphasis > 0) {
      c.globalAlpha = m.alpha * m.emphasis
      c.strokeStyle = '#fff6db'
      c.stroke()
    }
    c.restore()
  }
}
