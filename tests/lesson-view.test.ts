import { describe, expect, it } from 'vitest'
import type { Note, Song, Snapshot, Practice } from '../src/types'
import {
  fullView,
  fitView,
  keys,
  keyboard,
  keyAt,
  LOOK_AHEAD,
  projection,
  pitchName,
  noteName,
} from '../src/scene/geometry'
import { BLACK_DEPTH, WHITE_DEPTH } from '../src/scene/dimensions'
import { columnSpace, stripWidth } from '../src/scene/captions'
import { pull, wheelPixels } from '../src/scene/scroll'
import { missingNotes, offscreen } from '../src/lesson'

function note(pitch: number, start = 0, end = 500, extra: Partial<Note> = {}): Note {
  return {
    pitch,
    start,
    end,
    id: 0,
    velocity: 85,
    lane: 0,
    bar: 0,
    tail: end,
    part: 'right',
    finger: 3,
    pinned: false,
    edited: false,
    conflict: false,
    ...extra,
  }
}

describe('Положение клавиатуры', () => {
  it('попадает во все 88 клавиш и учитывает сдвиг и масштаб', () => {
    for (const v of [fullView(), fitView(51, 63), { first: 33, count: 17 }]) {
      const p = projection(1441, 615, v)
      for (const k of keyboard) {
        const x = p.x(k.pitch)
        if (x < 0 || x >= p.width) continue
        expect(keyAt(p, x, p.strike + 5)).toBe(k.pitch)
        const front = keyAt(p, x, p.strike + BLACK_DEPTH * p.sy + 1)
        if (k.black) expect([k.pitch - 1, k.pitch + 1]).toContain(front)
        else expect(front).toBe(k.pitch)
      }
      expect(keyAt(p, p.width, p.strike)).toBeUndefined()
      expect(keyAt(p, -1, p.strike)).toBeUndefined()
      expect(keyAt(p, 15, p.strike - 0.1)).toBeUndefined()
      expect(keyAt(p, 15, p.height - p.inset)).toBeUndefined()
    }
  })
  it('нижний отступ ограничен и не растёт вместе с окном', () => {
    for (const [w, h] of [
      [880, 456],
      [1280, 610],
      [1510, 746],
      [1920, 966],
      [2560, 1326],
      [3840, 2050],
      [5120, 1326],
    ]) {
      for (const v of [fullView(), fitView(51, 63), { first: 33, count: 17 }]) {
        const p = projection(w, h, v)
        expect(h - (p.strike + WHITE_DEPTH * p.sy)).toBeCloseTo(24, 7)
        expect(p.board).toBeCloseTo(p.sy * p.depth)
        expect(p.strike).toBeGreaterThan(h * 0.55)
        const noHands = projection(w, h, v, false)
        expect(noHands.inset).toBe(6)
        expect(noHands.sy).toBe(p.sy)
        expect(noHands.strike - p.strike).toBeCloseTo(18)
        for (let k = 21; k <= 108; k++) expect(noHands.x(k)).toBe(p.x(k))
      }
    }
  })
  it('после экстремально широкого окна возвращается тот же диапазон', () => {
    const v = fitView(49, 62)
    const a = projection(1200, 690, v)
    const wide = projection(5600, 460, v)
    expect(wide.count).toBe(52)
    expect(wide.first).toBe(0)
    const b = projection(1200, 690, v)
    expect(b.count).toBe(a.count)
    expect(b.first).toBe(a.first)
    expect(b.x(61)).toBe(a.x(61))
    expect(b.x(61) / b.unit + b.first).toBeCloseTo(keys[61].x)
  })
})

describe('Перемотка на поле', () => {
  it('двигает ноты вместе с пальцем при каждом масштабе', () => {
    for (const strike of [210, 360, 600, 1080]) {
      const ms = 14300
      const time = 15500
      const y = (pos: number) => strike - ((time - pos) * strike) / LOOK_AHEAD
      for (const dy of [-120, -8, 0.5, 70, 200]) {
        const next = pull(ms, dy, strike, 40000, false)
        expect(y(next) - y(ms)).toBeCloseTo(dy, 7)
        expect(pull(next, -dy, strike, 40000, false)).toBeCloseTo(ms)
        expect(pull(ms, dy, strike, 40000, true) - ms).toBeCloseTo((next - ms) / 5)
      }
    }
  })
  it('нормализует строки, пиксели и страницы, ограничивает первую и последнюю позицию', () => {
    expect(wheelPixels(-100, 0, 500)).toBe(100)
    expect(wheelPixels(-3, 1, 500)).toBe(96)
    expect(wheelPixels(1, 2, 500)).toBe(-500)
    expect(wheelPixels(10000, 0, 500)).toBe(-500)
    expect(pull(40, -240, 230, 2000, false)).toBe(0)
    expect(pull(1780, 120, 255, 2000, false)).toBe(2000)
  })
})

describe('Подписи нот', () => {
  it('сохраняет пропорции чёрных и белых клавиш на поле и в тесных аккордах', () => {
    for (const unit of [880 / 52, 1440 / 52, 48, 80]) {
      for (const pitch of [61, 63, 66, 68, 70]) {
        for (const space of [2.2, ...columnSpace([note(pitch), note(pitch + 1)])]) {
          const black = stripWidth(pitch, unit, space)
          const white = stripWidth(pitch + 1, unit, space)
          expect(black / white).toBeCloseTo(keys[pitch].w)
          expect(black).toBeLessThan(0.6 * white)
        }
      }
    }
  })
  it('использует одну систему во всём диапазоне клавиатуры', () => {
    const ru = ['До', 'До♯', 'Ре', 'Ре♯', 'Ми', 'Фа', 'Фа♯', 'Соль', 'Соль♯', 'Ля', 'Ля♯', 'Си']
    const en = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
    for (let k = 21; k <= 108; k++) {
      expect(pitchName(k)).toBe(ru[k % 12])
      expect(pitchName(k, 'letters')).toBe(en[k % 12])
      expect(noteName(k, 'letters')).toBe(en[k % 12] + (Math.floor(k / 12) - 1))
    }
    expect(noteName(21, 'letters')).toBe('A0')
    expect(noteName(60)).toBe('До4')
    expect(noteName(108, 'letters')).toBe('C8')
  })
  it('недостающие ноты и подсказки за краем используют выбранные обозначения', () => {
    const song = { duration: 1000, notes: [note(48, 0, 500, { part: 'left' }), note(61), note(68)] } as Song
    const snap = { pos: 0, phase: 'waiting', group: 0, expected: [48, 61, 68], done: [61] } as Snapshot
    const opts = { mode: 'study', hand: 'auto', looping: false, stage: 0 } as Practice
    expect(missingNotes(song, snap).right).toEqual(['Соль♯4'])
    expect(missingNotes(song, snap, 'letters')).toEqual({ left: ['C3'], right: ['G♯4'], pitches: [48, 68] })
    expect(offscreen(song, opts, snap, { first: 22, count: 23 }, 'letters')).toBe('← C3 левее')
  })
  it('учитывает одновременные и длительные ноты с обеих сторон и пропускает выключенные', () => {
    const list = [
      note(60, 0, 2000),
      note(61, 0, 150, { part: 'off' }),
      note(67, 100, 200),
      note(62, 350, 400),
      note(61, 2000, 2400),
    ]
    const room = columnSpace(list)
    expect(room[0]).toBeCloseTo(1)
    expect(room[2]).toBeCloseTo(2.2)
    expect(room[3]).toBeCloseTo(1)
    expect(room[4]).toBeCloseTo(2.2)
  })
  it('разводит соседние подписи в плотном аккорде даже на малой ширине', () => {
    for (let pitch = 21; pitch < 106; pitch++) {
      for (let next = pitch + 1; next <= Math.min(108, pitch + 4); next++) {
        const space = columnSpace([note(pitch), note(next)])
        for (const unit of [16, 22, 32, 55]) {
          const a = stripWidth(pitch, unit, space[0])
          const b = stripWidth(next, unit, space[1])
          const distance = unit * (keys[next].x - keys[pitch].x)
          expect(distance - (a + b) / 2).toBeGreaterThan(1.5)
        }
      }
    }
  })
})
