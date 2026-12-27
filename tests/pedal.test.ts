import { describe, expect, it } from 'vitest'
import type { Song } from '../src/types'
import { fullView, LOOK_AHEAD, projection } from '../src/scene/geometry'
import { pedalCues, pedalMarks, pedalHint, type PedalCue } from '../src/scene/pedal'

const event = (at: number, down: boolean, channel = 0) => ({ at, channel, down })
function song(...pedals: Song['pedals']): Song {
  return {
    pedals,
    lanes: [0, 1, 2, 3].map((channel) => ({ channel })),
    notes: ['left', 'right', 'back', 'off'].map((part, lane) => ({ part, lane })),
  } as Song
}

describe('Метки правой педали', () => {
  it('показывает смену длиной в один тик и сохраняет события MIDI', () => {
    const s = song(event(0, true), event(999.26, false), event(1000, true), event(2000, false))
    const original = structuredClone(s)
    expect(pedalCues(s)).toEqual([
      { at: 0, action: 'press' },
      { at: 1000, action: 'change' },
      { at: 2000, action: 'lift' },
    ])
    expect(s).toEqual(original)
  })
  it('сохраняет отдельные действия при заметной паузе и при смене в один и тот же момент', () => {
    const s = song(event(0, true), event(500, false), event(500, true), event(810, false), event(1010, true))
    expect(pedalCues(s).map((c) => c.action)).toEqual(['press', 'change', 'lift', 'press'])
  })
  it('объединяет совпадающие педали рук и не отпускает общую педаль раньше времени', () => {
    const s = song(
      event(0, true),
      event(0, true, 1),
      event(110, false),
      event(220, true),
      event(500, false, 1),
      event(520, false)
    )
    expect(pedalCues(s)).toEqual([
      { at: 0, action: 'press' },
      { at: 520, action: 'lift' },
    ])
  })
  it('показывает только педаль фортепиано, в том числе при переназначении дорожки', () => {
    const s = song(event(0, true, 2), event(200, true, 3))
    expect(pedalCues(s)).toEqual([])
    s.notes[2].part = 'left'
    expect(pedalCues(s)).toEqual([{ at: 0, action: 'press' }])
    expect(pedalCues(song())).toEqual([])
  })
  const p = projection(1280, 610, fullView())
  const cues: PedalCue[] = [
    { at: 1000, action: 'change' },
    { at: 1900, action: 'lift' },
  ]
  it('опускается с нотами, подписывает только ближайшую стрелку и показывает время', () => {
    const [a, b] = pedalMarks(cues, 0, p, 1, [])
    expect(a.y + 12).toBeCloseTo(p.strike * (1 - 1000 / LOOK_AHEAD))
    expect(a.label).toBe(true)
    expect(b.label).toBe(false)
    expect(pedalHint([a], a.x, a.y)).toContain('Смените педаль')
    expect(pedalHint([b], b.x, b.y)).toContain('0:01,900')
    expect(pedalHint([a], a.x - 100, a.y)).toBeUndefined()
  })
  it('остаётся на мгновение у клавиш при игре в разных темпах, исчезает при перемотке', () => {
    for (const rate of [0.25, 0.75, 1, 1.5]) {
      const [a] = pedalMarks(cues, 1000 + rate * 100, p, rate, [])
      expect(a.cue.action).toBe('change')
      expect(a.y + 12).toBeCloseTo(p.strike)
      expect(pedalMarks(cues, 1000 + rate * 200, p, rate, [])[0].cue.action).toBe('lift')
    }
    expect(pedalMarks(cues, 1050, p, 0, [])[0].cue.action).toBe('lift')
    expect(pedalMarks(cues, 1000, p, 0, [])[0].cue.action).toBe('change')
    expect(pedalMarks(cues, 2300, p, 1, [])).toEqual([])
  })
  it('уступает место высоким нотам, номеру такта и следующему близкому событию', () => {
    const right = { left: p.width - 155, right: p.width, top: 0, bottom: p.strike }
    const bar = { left: 0, right: 45, top: 0, bottom: p.strike }
    const [mark] = pedalMarks(cues, 0, p, 1, [right, bar])
    expect(mark.x - 13).toBeGreaterThanOrEqual(bar.right)
    expect(mark.x + 13).toBeLessThanOrEqual(right.left)
    const close: PedalCue[] = [
      { at: 1000, action: 'lift' },
      { at: 1150, action: 'press' },
    ]
    expect(pedalMarks(close, 1100, p, 1, []).map((m) => m.cue.action)).toEqual(['press'])
  })
})
