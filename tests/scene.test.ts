import { describe, expect, it } from 'vitest'
import type { Note, Song, Snapshot } from '../src/types'
import { barAt, upper, tempoAt, clockText, preciseTime } from '../src/types'
import { Sync } from '../src/bridge'
import { rangeIssue, missingNotes, offscreen, selectedBars, beatBefore, beatLabel } from '../src/lesson'
import {
  keys,
  keyboard,
  fitView,
  fullView,
  projection,
  noteName,
  travel,
  labelY,
  barLabelX,
} from '../src/scene/geometry'
import { HandPlan, padRadius, BLACK_DEPTH, WHITE_DEPTH, BLACK_HEIGHT } from '../src/scene/plan'

const frame = (patch: Partial<Snapshot> = {}): Snapshot => ({
  pos: 1000,
  wall: 400,
  rate: 0.5,
  epoch: 400,
  origin: 1000,
  phase: 'playing',
  pass: 5,
  until: 3000,
  count: 0,
  countTotal: 0,
  beatMs: 0,
  expected: [],
  done: [],
  group: null,
  held: [],
  pedal: false,
  feedback: null,
  ...patch,
})
function study(notes: Partial<Note>[]): Song {
  let id = 0
  return {
    title: 'Клавиши',
    key: 'test',
    duration: 5000,
    alerts: [],
    tempos: [
      { at: 0, bpm: 120 },
      { at: 1400, bpm: 80 },
    ],
    bars: [
      { start: 0, end: 2300, beats: 4, denom: 4, fifths: 0 },
      { start: 2300, end: 5000, beats: 3, denom: 4, fifths: 0 },
    ],
    beats: [],
    pedals: [],
    lanes: [],
    notes: notes.map((n) => ({
      id: id++,
      pitch: 60,
      part: 'right',
      finger: 1,
      start: 0,
      end: 600,
      tail: 1300,
      velocity: 85,
      lane: 0,
      bar: 0,
      conflict: false,
      pinned: false,
      edited: false,
      ...n,
    })),
  }
}
describe('Монотонное время', () => {
  it('привязано к будущему началу блока, в том числе при отсчёте', () => {
    const c = new Sync()
    c.accept(frame({ wall: 200, phase: 'count', count: 1 }), 201)
    expect(c.position(200)).toBe(1000)
    expect(c.position(400)).toBe(1000)
    expect(c.position(500)).toBe(1050)
    expect(c.position(500, 80)).toBe(1090)
    expect(c.position(500, -200)).toBe(1000)
  })
  it('не накапливает длительности кадров и ограничивает ожидание', () => {
    for (const hz of [29, 60, 85, 144, 240]) {
      const c = new Sync()
      c.accept(frame(), 400)
      for (let t = 400; t < 4444; t += 1000 / hz)
        expect(c.position(t)).toBeCloseTo(Math.min(3000, 1000 + (t - 400) / 2), 8)
      expect(c.position(12000)).toBe(3000)
    }
  })
  it('сбрасывает дрейф при паузе, ожидании и перемотке, отклоняет старые пакеты', () => {
    const c = new Sync()
    c.accept(frame(), 400)
    c.accept(frame({ epoch: 410, wall: 450 }), 450)
    expect(c.position(450)).toBeCloseTo(1025)
    expect(c.position(550)).toBeCloseTo(1070)
    expect(c.accept(frame({ wall: 650, origin: 1100, phase: 'waiting', rate: 0, pos: 1100 }), 650)).toBe(true)
    expect(c.position(4000, 220)).toBe(1100)
    expect(c.accept(frame({ wall: 500 }), 650)).toBe(false)
    expect(c.accept(frame({ pass: 6, pos: 25, phase: 'paused', rate: 0, wall: 700 }), 700)).toBe(true)
    expect(c.accept(frame({ wall: 805, pass: 5 }), 805)).toBe(false)
    expect(c.position(1100, 80)).toBe(25)
  })
  it('ориентируется в сменах размера и темпа', () => {
    const s = study([])
    expect(barAt(s, 2299)).toBe(0)
    expect(barAt(s, 2300)).toBe(1)
    expect(tempoAt(s, 1399)).toBe(120)
    expect(tempoAt(s, 1400)).toBe(80)
    expect(upper([1, 1, 1, 2], 1, (n) => n)).toBe(3)
    expect(clockText(125650)).toBe('2:05')
    expect(preciseTime(59999.8)).toBe('1:00,000')
    expect(preciseTime(20)).toBe('0:00,020')
  })
})
describe('Общая геометрия клавиш', () => {
  it('переносит номер такта от ноты у края и уступает нотам оба края при тесном кадре', () => {
    const p = projection(1280, 612, { first: 28, count: 24 })
    const notes = study([{ pitch: 69 }, { pitch: 108 }]).notes
    expect(barLabelX(p, notes, 0, 1, 0, 0.1, 2)).toBe(1258)
    expect(barLabelX(p, notes, 0, 2, 0, 0.1, 2)).toBeNull()
    notes[0].part = 'off'
    expect(barLabelX(p, notes, 0, 2, 0, 0.1, 2)).toBe(22)
    expect(barLabelX(p, notes, 0, 2, 1500, 0.1, 2)).toBe(22)
  })
  it('разводит номера соседних пальцев и подсказок в пределах клавиатуры', () => {
    const xs = Float32Array.of(200, 218, 237, 256, 274, 288, 305)
    const ys = new Float32Array(xs.length)
    for (let i = 0; i < xs.length; i++) {
      ys[i] = labelY(xs[i], i === 6 ? 326 : 414, 328, 440, 29, xs, ys, i)
      expect(ys[i]).toBeGreaterThanOrEqual(328)
      expect(ys[i]).toBeLessThanOrEqual(440)
      for (let j = 0; j < i; j++) expect(Math.hypot(xs[i] - xs[j], ys[i] - ys[j])).toBeGreaterThan(28.99)
    }
  })
  it('начинает ход на атаке, быстро нажимает и возвращает клавишу, сокращает ход на повторах', () => {
    expect(travel(10, 500, 9.9)).toBe(0)
    expect(travel(10, 500, 10)).toBe(0)
    expect(travel(10, 500, 24)).toBeCloseTo(0.5)
    expect(travel(10, 500, 38)).toBe(1)
    expect(travel(10, 500, 534)).toBeCloseTo(0.5)
    expect(travel(10, 500, 568)).toBe(0)
    expect(travel(10, 30, 16)).toBe(1)
    expect(travel(10, 30, 38)).toBe(0)
  })
  it('покрывает все клавиши A0–C8 с группами по две и три', () => {
    expect(keyboard).toHaveLength(88)
    expect(keyboard.filter((k) => !k.black)).toHaveLength(52)
    expect(keys[21].x).toBe(0.5)
    expect(keys[108].x).toBe(51.5)
    expect(keys[60].x).toBe(23.5)
    expect(noteName(21)).toBe('Ля0')
    expect(noteName(63)).toBe('Ре♯4')
    expect(noteName(108)).toBe('До8')
    for (let i = 22; i <= 108; i++) expect(keys[i].x).toBeGreaterThan(keys[i - 1].x)
    expect(
      keys
        .slice(60, 72)
        .map((k) => Number(k.black))
        .join('')
    ).toBe('010100101010')
  })
  it('сохраняет центр каждой полосы, когда меняются область и плотность пикселей', () => {
    for (const [w, h] of [
      [1280, 612],
      [1920, 970],
      [880, 452],
      [1134, 593],
    ])
      for (const ratio of [1, 1.25, 1.5, 2]) {
        for (const view of [fullView(), fitView(21, 27), fitView(55, 74), fitView(101, 108)]) {
          const p = projection(w, h, view)
          expect(p.strike + p.board).toBeCloseTo(h)
          for (const k of keyboard)
            expect(((p.x(k.pitch) * ratio) / (w * ratio)) * p.count + p.first).toBeCloseTo(k.x, 7)
        }
      }
  })
  it('умещает крайние фрагменты с доступным запасом', () => {
    for (const [a, b] of [
      [21, 24],
      [41, 75],
      [105, 108],
      [21, 108],
    ]) {
      const p = projection(1280, 612, fitView(a, b))
      expect(p.x(a)).toBeGreaterThanOrEqual(0)
      expect(p.x(b)).toBeLessThanOrEqual(1280)
    }
  })
})
describe('Подсказки для совместной игры', () => {
  it('отклоняет недопустимые границы вместо подмены тактов', () => {
    for (const [a, b] of [
      [0, 2],
      [5, 2],
      [1, 9],
      [NaN, 2],
      [2.5, 4],
      [1, Infinity],
    ])
      expect(rangeIssue(a, b, 8)).not.toBe('')
    expect(rangeIssue(1, 8, 8)).toBe('')
    expect(rangeIssue(3, 3, 8)).toBe('')
    expect(selectedBars(study([]), 0, 2300)).toBe('1')
    expect(selectedBars(study([]), 0, 2301)).toBe('1–2')
  })
  it('показывает нужную сторону и ноты после частичного аккорда', () => {
    const song = study([
      { pitch: 48, part: 'left' },
      { pitch: 55, part: 'left' },
      { pitch: 63 },
      { pitch: 67 },
    ])
    const s = frame({
      phase: 'waiting',
      rate: 0,
      pos: 0,
      expected: [48, 55, 63, 67],
      done: [63, 67],
      group: 0,
    })
    const left = missingNotes(song, s)
    expect(left.left).toEqual(['До3', 'Соль3'])
    expect(left.right).toHaveLength(0)
    const opts = {
      a: 0,
      b: 2200,
      hand: 'auto',
      mode: 'study',
      stage: 4,
      looping: false,
      speed: 50,
      preview: null,
      metro: false,
    } as const
    expect(offscreen(song, opts, s, { first: 22, count: 22 })).toContain('левее')
    expect(offscreen(song, opts, s, fitView(48, 67))).toBeUndefined()
    expect(offscreen(song, opts, s, { first: 0, count: 15 })).toContain('правее')
  })
  it('начинает за музыкальную долю при смене темпа', () => {
    const song = study([])
    song.beats = [0, 500, 1000, 1500, 2300, 3200, 4100].map((at) => ({ at, down: at === 0 || at === 2300 }))
    expect(beatBefore(song, 0)).toBe(0)
    expect(beatBefore(song, 2300)).toBe(1500)
    expect(beatBefore(song, 2750)).toBe(1900)
    expect(beatLabel(song, 3000)).toBe(1)
    expect(beatLabel(song, 3250)).toBe(2)
  })
})
describe('Аппликатура и кинематика', () => {
  const press = new Float32Array(128),
    pending = new Uint8Array(128)
  it('поворачивает кисть и меняет глубину при смене интервала над удержанным басом', () => {
    const song = study([
      { pitch: 48, part: 'left', finger: 5, end: 2000 },
      { pitch: 55, part: 'left', finger: 1, end: 360 },
      { pitch: 58, part: 'left', finger: 1, start: 600, end: 980 },
      { pitch: 60, part: 'left', finger: 1, start: 1200, end: 1700 },
    ])
    const p = new HandPlan(song, 'left'),
      down = press.slice().fill(1)
    const poses = [50, 670, 1250].map((t) => structuredClone(p.sample(t, down, pending)))
    for (const field of ['yaw', 'pitch', 'roll', 'x', 'z'] as const) {
      const axis = poses.map((s) => s[field])
      expect(Math.max(...axis) - Math.min(...axis), field).toBeGreaterThan(0.001)
    }
    for (const h of poses) expect(h.fingers[4]).toEqual(poses[0].fingers[4])
    expect(p.sample(670, down, pending)).toEqual(poses[1])
    expect(p.releases[0]).toBe(2000)
  })
  it('готовит перенос на скачке и не сокращает MIDI или педаль', () => {
    const song = study([
      { pitch: 60, finger: 2, end: 500 },
      { pitch: 84, finger: 2, start: 500, end: 950 },
    ])
    const original = structuredClone(song)
    const p = new HandPlan(song, 'right')
    expect(p.releases[0]).toBeLessThan(500)
    expect(p.releases[0]).toBeGreaterThan(150)
    expect(p.sample(500, press, pending).fingers[1].x).toEqual(keys[84].x)
    expect(song).toEqual(original)
  })
  const chord = study([
    { pitch: 49, finger: 5, part: 'left' },
    { pitch: 55, finger: 1, part: 'left' },
    { pitch: 63, finger: 2 },
    { pitch: 67, finger: 4 },
  ])
  it('ставит кончики обеих рук на общую геометрию, чёрные выше и дальше', () => {
    for (const side of ['left', 'right'] as const) {
      const p = new HandPlan(chord, side)
      const h = p.sample(10, press.slice().fill(1), pending)
      for (const n of chord.notes.filter((n) => n.part === side)) {
        const key = keys[n.pitch],
          f = n.finger - 1,
          t = h.fingers[f]
        expect(t.x * p.sign).toBeCloseTo(key.x, 6)
        expect(t.z).toBeGreaterThan(0)
        expect(t.z).toBeLessThan(key.black ? BLACK_DEPTH : WHITE_DEPTH)
        expect(t.y).toBeCloseTo(padRadius[f] + (key.black ? BLACK_HEIGHT - 0.21 : -0.28), 6)
      }
    }
  })
  it('на ожидании опускает только принятый палец', () => {
    const p = new HandPlan(chord, 'right')
    const down = press.slice(),
      wait = pending.slice()
    wait[63] = wait[67] = 1
    const a = structuredClone(p.sample(0, down, wait))
    wait[63] = 0
    down[63] = 1
    const b = p.sample(0, down, wait)
    expect(a.fingers[1].active).toBe(false)
    expect(b.fingers[1].active).toBe(true)
    expect(b.fingers[1].y).toBeLessThan(a.fingers[1].y)
    expect(b.fingers[3]).toEqual(a.fingers[3])
  })
  it('не сдвигает опорный палец, одинаково определяет позу при перемотке', () => {
    const s = study([
      { pitch: 48, finger: 5, part: 'left', end: 2500 },
      { pitch: 55, finger: 1, part: 'left', start: 800, end: 1100 },
      { pitch: 53, finger: 2, part: 'left', start: 1600, end: 2100 },
    ])
    const plan = new HandPlan(s, 'left')
    const down = press.slice().fill(1)
    const saved = structuredClone(plan.sample(500, down, pending))
    for (let i = 0; i < 2500; i += 7)
      expect(plan.sample(i, down, pending).fingers[4]).toEqual(saved.fingers[4])
    expect(plan.sample(500, down, pending)).toEqual(saved)
  })
  it('не изображает неразрешимую позу и заранее отмечает скачок', () => {
    const s = study([
      { pitch: 55, finger: 2 },
      { pitch: 86, finger: 4, start: 1200, end: 1400 },
      { pitch: 96, finger: 1, start: 1200, end: 1500, conflict: true },
    ])
    const plan = new HandPlan(s, 'right')
    expect(plan.sample(850, press, pending).hint?.pitch).toBe(86)
    expect(plan.sample(1200, press, pending).fingers[0].note).toBeNull()
    expect(new HandPlan(s, 'left').sample(0, press, pending).visible).toBe(false)
  })
})
