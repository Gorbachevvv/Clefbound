import { describe, it, expect } from 'vitest'
import type { Bar, Note, Part, Song } from '../src/types'
import { Notation, musicalTime, quarter } from '../src/sheet/notation'
import { spell } from '../src/sheet/pitch'
import { noteName } from '../src/scene/geometry'
import { cursorAt, layout, seekAt } from '../src/sheet/layout'

function note(pitch: number, start: number, end: number, part: Part = 'right'): Note {
  return {
    pitch,
    start,
    end,
    part,
    tail: end + 1500,
    lane: part === 'left' ? 1 : 0,
    bar: 0,
    id: 0,
    velocity: 80,
    finger: 0,
    conflict: false,
    edited: false,
    pinned: false,
  }
}
function score(notes: Note[], count = 2): Song {
  const bars: Bar[] = Array.from({ length: count }, (_, i) => ({
    start: i * 2000,
    end: (i + 1) * 2000,
    beats: 4,
    denom: 4,
    fifths: 0,
  }))
  return {
    key: 'test',
    title: 'Тест',
    bars,
    notes,
    duration: count * 2000,
    tempos: [{ at: 0, bpm: 120 }],
    pedals: [],
    beats: [],
    lanes: [],
    alerts: [],
  }
}

describe('Партитура из MIDI', () => {
  it('keeps pitch spelling in the key, cancels and resets accidentals in each octave and measure', () => {
    expect(spell(61, -5)).toEqual({ line: 36, alter: -1, key: -1 })
    expect(spell(59, -7)).toEqual({ line: 35, alter: -1, key: -1 })
    expect(spell(65, 6)).toEqual({ line: 37, alter: 1, key: 1 })
    expect(noteName(63, 'solfege', 0)).toBe('Ми♭4')
    expect(noteName(61, 'letters', -5)).toBe('D♭4')
    expect(noteName(59, 'letters', -7)).toBe('C♭4')
    expect(noteName(60, 'letters', 7)).toBe('B♯3')
    expect(noteName(63, 'letters')).toBe('D♯4')
    const s = score([
      note(66, 0, 500),
      note(65, 500, 1000),
      note(65, 1000, 1500),
      note(77, 1500, 2000),
      note(65, 2000, 2500),
    ])
    for (const bar of s.bars) bar.fifths = 1
    const n = new Notation(s)
    expect(n.measure(0, null).right.map((c) => c.heads[0].sign)).toEqual([undefined, 0, undefined, 0])
    expect(n.measure(1, null).right[0].heads[0].sign).toBe(0)
  })
  it('keeps both hands aligned and ignores pedal tails, background and muted parts', () => {
    const s = score([
      note(48, 0, 1000, 'left'),
      note(60, 0, 410),
      note(64, 10, 415),
      note(67, 50, 1300, 'back'),
      note(66, 400, 700, 'off'),
      note(69, 500, 1000),
    ])
    const original = structuredClone(s)
    const n = new Notation(s)
    const b = n.measure(0, null)
    expect(b.right.map((c) => c.base)).toEqual([24, 24, 48])
    expect(b.right[0].heads.map((h) => h.note.pitch)).toEqual([64, 60])
    expect(b.left.map((c) => c.base)).toEqual([48, 48])
    expect(b.left[1].heads).toHaveLength(0)
    expect(n.measure(0, 0).left[0].heads).toHaveLength(0)
    expect(s).toEqual(original)
    s.notes[0].part = 'right'
    expect(n.measure(0, null).left[0].heads).toHaveLength(0)
  })
  it('shows independent overlapping pitches and joins notes at the bar line without new attacks', () => {
    const n = new Notation(score([note(48, 0, 2500, 'left'), note(55, 500, 1000, 'left')]))
    const a = n.measure(0, null),
      b = n.measure(1, null)
    expect(a.left).toMatchObject([
      { at: 0, end: 96, base: 96, heads: [{ tiedIn: false, tiedOut: true }] },
      { at: 24, end: 48, base: 24, heads: [{ tiedIn: false, tiedOut: false }] },
    ])
    expect(b.left[0].heads[0]).toMatchObject({ tiedIn: true, tiedOut: false })
    expect(b.left[1].heads).toHaveLength(0)
    expect(b.right).toMatchObject([{ base: 96, heads: [] }])
  })
  it('keeps a sustained bass and two detached chords independent in triple time', () => {
    const s = score(
      [
        note(40, 0, 972, 'left'),
        note(69, 0, 475),
        note(55, 500, 749, 'left'),
        note(59, 510, 760, 'left'),
        note(55, 1000, 1249, 'left'),
        note(59, 1000, 1250, 'left'),
      ],
      1
    )
    Object.assign(s.bars[0], { beats: 3, end: 1500 })
    const { left, right, anchors } = new Notation(s).measure(0, null)
    expect(left).toMatchObject([
      { at: 0, base: 48, staccato: false, heads: [{ tiedOut: false }] },
      { at: 24, base: 24, staccato: true, heads: [{ tiedIn: false }, { tiedIn: false }] },
      { at: 48, base: 24, staccato: true, heads: [{ tiedIn: false }, { tiedIn: false }] },
    ])
    expect(right).toMatchObject([{ base: 24 }, { base: 24, heads: [] }, { base: 24, heads: [] }])
    expect(anchors.map((a) => a.ms)).toEqual([0, 500, 1000])
  })
  it('leaves real rests after an isolated short note and keeps the augmentation dot distinct', () => {
    const n = new Notation(score([note(60, 0, 250), note(64, 1000, 1750), note(67, 1750, 2000)]))
    expect(n.measure(0, null).right).toMatchObject([
      { at: 0, base: 12, staccato: false },
      { at: 12, base: 12, heads: [] },
      { at: 24, base: 24, heads: [] },
      { at: 48, base: 24, dotted: true, staccato: false },
      { at: 84, base: 12, staccato: false },
    ])
  })
  it('uses opposing stems for simultaneous voices and keeps repeated keys as separate attacks', () => {
    const n = new Notation(
      score([note(60, 0, 980), note(72, 0, 580), note(72, 500, 1000), note(60, 1000, 2000)])
    )
    const { right } = n.measure(0, null)
    expect(right).toMatchObject([
      { at: 0, base: 48, stem: 'down' },
      { at: 0, base: 24, stem: 'up' },
      { at: 24, base: 24 },
      { at: 48, base: 48 },
    ])
    expect(right.flatMap((c) => c.heads).every((h) => !h.tiedOut && !h.tiedIn)).toBe(true)
  })
  it('keeps the pulse of a split track without changing hands or separating mixed key releases', () => {
    const s = score(
      [
        note(43, 0, 965, 'left'),
        note(52, 500, 749, 'left'),
        note(55, 500, 985, 'left'),
        { ...note(60, 1000, 1249), lane: 1 },
        { ...note(64, 1000, 1252), lane: 1 },
      ],
      1
    )
    Object.assign(s.bars[0], { beats: 3, end: 1500 })
    const { left, right } = new Notation(s).measure(0, 1)
    expect(left).toMatchObject([
      { base: 48, heads: [{ tiedOut: false }] },
      { base: 24, staccato: true, heads: [{}, {}] },
      { base: 24, heads: [] },
    ])
    expect(right.at(-1)).toMatchObject({ at: 48, base: 24, staccato: true, heads: [{}, {}] })
  })
  it('keeps real ties to a written duration even with an intervening attack', () => {
    const s = score([note(60, 0, 1250), note(72, 500, 980), note(72, 1000, 1500)])
    const { right } = new Notation(s).measure(0, null)
    const bass = right.filter((c) => c.heads.some((h) => h.note.pitch === 60))
    expect(bass).toMatchObject([
      { at: 0, end: 48, base: 48, heads: [{ tiedOut: true }] },
      { at: 48, end: 60, base: 12, heads: [{ tiedIn: true, tiedOut: false }] },
    ])
  })
  it('finishes a held note without a spurious 32nd or a change to the playback end', () => {
    const s = score([note(64, 0, 2850)])
    Object.assign(s.bars[0], { beats: 3, end: 1500 })
    Object.assign(s.bars[1], { beats: 3, start: 1500, end: 2850 })
    s.duration = 2850
    const line = layout(new Notation(s), 0, 880, 150, null)
    const last = line.bars[1]
    expect(last.measure.right).toMatchObject([
      { base: 48, dotted: true, heads: [{ tiedIn: true, tiedOut: false }] },
    ])
    expect(last.anchors.at(-1)?.ms).toBe(s.duration)
  })
  it('keeps straight sixteenths, triplets and dotted values distinct', () => {
    const n = new Notation(
      score([
        ...[0, 1, 2].map((i) => note(60, (i * 500) / 3, ((i + 1) * 500) / 3)),
        ...[0, 1, 2, 3].map((i) => note(61, 500 + 125 * i, 625 + 125 * i)),
        note(62, 1000, 1750),
        note(64, 1750, 2000),
      ])
    )
    const { right } = n.measure(0, null)
    expect(right.map((c) => c.at)).toEqual([0, 8, 16, 24, 30, 36, 42, 48, 84])
    expect(right.filter((c) => c.triplet)).toHaveLength(3)
    expect(right[3].base).toBe(6)
    expect(right[7]).toMatchObject({ base: 24, dotted: true })
  })
  it('uses the original tempo curve between attacks including within a held note', () => {
    const s = score([note(60, 0, 3000)], 1)
    s.tempos.push({ at: 1000, bpm: 60 })
    s.duration = s.bars[0].end = 3000
    const time = musicalTime(s.tempos)
    expect(time.ticks(1000)).toBe(2 * quarter)
    expect(time.ms(3 * quarter)).toBe(2000)
    const line = layout(new Notation(s), 0, 1000, 154, null)
    const b = line.bars[0]
    expect(b.measure.right[0].base).toBe(96)
    expect(cursorAt(b, time.ticks(1000))).toBeCloseTo((b.x.get(0)! + b.right) / 2)
  })
  it('fits a compact accompaniment on one line while retaining separate click targets', () => {
    const s = score([], 24)
    for (const [i, bar] of s.bars.entries()) {
      const start = i * 1500
      Object.assign(bar, { start, end: start + 1500, beats: 3, fifths: -5 })
      s.notes.push(note(41, start, start + 965, 'left'))
      for (const t of [start + 500, start + 1000]) {
        s.notes.push(note(48, t, t + 250, 'left'), note(53, t, t + 249, 'left'))
      }
    }
    const line = layout(new Notation(s), 0, 1440, 184, null)
    expect(line.bars.length).toBeGreaterThanOrEqual(13)
    for (const b of line.bars) {
      expect(b.anchors).toHaveLength(4)
      for (const [i, a] of b.anchors.slice(0, -1).entries()) {
        expect((b.anchors[i + 1].x - a.x) * line.unit).toBeGreaterThan(12)
        expect(seekAt(line, a.x * line.unit)).toBe(a.ms)
      }
    }
  })
  it('turns the page at a complete bar and seeks to the actual MIDI attack, including small offsets', () => {
    const s = score([note(60, 0, 470), note(67, 518, 995)], 50)
    const n = new Notation(s)
    const line = layout(n, 0, 880, 124, null)
    const b = line.bars[0]
    expect(line.end).toBeLessThan(s.bars.length)
    expect(layout(n, line.end, 880, 124, null).bars[0].measure.index).toBe(line.end)
    expect(cursorAt(b, n.time.ticks(518))).toBeCloseTo(b.x.get(quarter)!)
    expect(seekAt(line, b.x.get(quarter)! * line.unit)).toBe(518)
    expect(seekAt(line, 0)).toBeUndefined()
    expect(b.right).toBeCloseTo(line.bars[1].left)
  })
  it('honours meter and key changes on a line and a short last bar', () => {
    const s = score([note(60, 2000, 2060)])
    Object.assign(s.bars[1], { beats: 3, denom: 4, fifths: -5, end: 2060 })
    const line = layout(new Notation(s), 0, 880, 124, null)
    expect(line.bars[1]).toMatchObject({ key: true, meter: true })
    expect(line.bars[1].measure.right[0].heads).toHaveLength(1)
    expect(seekAt(line, line.bars[1].left * line.unit + 50)).toBe(2000)
  })
})
