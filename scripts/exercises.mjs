// Original two-hand coordination drills, no external score or performance.
import { mkdirSync, writeFileSync } from 'node:fs'
const ticks = 480
const be = (v, n = 4) => Array.from({ length: n }, (_, i) => (v >>> (8 * (n - 1 - i))) & 255)
function variable(n) {
  const b = [n & 127]
  while ((n >>= 7)) b.unshift(128 | (n & 127))
  return b
}
const txt = (s) => Array.from(Buffer.from(s))
const chunk = (id, data) => [...txt(id), ...be(data.length), ...data]
function track(name, data, end) {
  let prev = 0
  const body = [0, 255, 3, ...variable(txt(name).length), ...txt(name)]
  data.sort(([a], [b]) => a - b)
  for (const [t, ...event] of data) {
    body.push(...variable(t - prev), ...event)
    prev = t
  }
  body.push(...variable(Math.max(0, end - prev)), 255, 47, 0)
  return chunk('MTrk', body)
}
const meter = (t = 0, num = 4, den = 2) => [t, 255, 88, 4, num, den, 24, 8]
const tempo = (t = 0, bpm = 80) => [t, 255, 81, 3, ...be(Math.round(60000000 / bpm), 3)]
function hit(list, time, pitch, duration, channel = 0, velocity = 75, zero = false) {
  for (const p of [pitch].flat())
    list.push([time, 144 + channel, p, velocity], [time + duration, (zero ? 144 : 128) + channel, p, 0])
}
function save(file, tracks) {
  const head = chunk('MThd', [0, Number(tracks.length > 1), ...be(tracks.length, 2), ...be(ticks, 2)])
  writeFileSync(file, Buffer.from([...head, ...tracks.flat()]))
}
mkdirSync('tests/midi', { recursive: true })
const left = [],
  right = []
// Alternate held bass notes, groups, shifted entry, a repeat and a small transfer.
const drill = [
  [
    [48, 55],
    [63, 67],
  ],
  [null, 65],
  [50, 67],
  [null, 65],
  [51, 63],
  [53, 65],
  [55, 67],
  [null, 67],
  [[48, 55], 60],
  [null, 62],
  [51, 63],
  [53, 65],
  [55, [62, 67]],
  [null, 65],
  [53, 63],
  [51, 62],
  [48, [60, 63]],
  [null, 65],
  [55, 67],
  [null, 70],
  [50, 69],
  [53, 67],
  [58, 65],
  [55, 62],
  [
    [51, 58],
    [63, 67],
  ],
  [null, 65],
  [53, 69],
  [null, 67],
  [55, 62],
  [50, 63],
  [
    [48, 55],
    [60, 63, 67],
  ],
  [null, null],
]
for (const [i, [l, r]] of drill.entries()) {
  if (l) hit(left, i * ticks, l, drill[i + 1]?.[0] ? 395 : 850, 1, i % 4 ? 61 : 70)
  if (r) hit(right, i * ticks, r, i === 30 ? 850 : 398, 0, i % 4 ? 74 : 84, true)
}
left.push([0, 177, 64, 127], [914, 177, 64, 0])
const end = drill.length * ticks
save('src-tauri/resources/coordination.mid', [
  track('Две линии', [tempo(), meter()], end),
  track('Правая', right, end),
  track('Левая', left, end),
])
const mixed = [tempo(0, 120), meter(), tempo(960, 60), meter(1920, 3), [120, 176, 64, 127], [840, 176, 64, 0]]
hit(mixed, 0, [48, 64], 300, 0, 85, true)
hit(mixed, 480, [50, 64], 300)
hit(mixed, 960, [52, 67], 300)
hit(mixed, 1920, [48, 60], 600)
hit(mixed, 3360, [50, 62], 360)
save('tests/midi/mixed.midi', [track('Две руки на общем канале', mixed, 4800)])
const denseL = [],
  denseR = []
const chords = [
  [
    [48, 55],
    [63, 67, 72],
  ],
  [[50], [65, 69]],
  [
    [51, 58],
    [67, 70],
  ],
  [[53], [69]],
  [
    [55, 58],
    [62, 67],
  ],
  [[53], [63]],
  [
    [51, 58],
    [65, 69, 72],
  ],
  [[50], [67]],
  [
    [48, 55],
    [63, 67],
  ],
  [[51], [65]],
  [
    [53, 60],
    [67, 70],
  ],
  [[55], [72]],
  [
    [58, 62],
    [65, 70],
  ],
  [[55], [67]],
  [
    [53, 60],
    [63, 67],
  ],
  [[51], [65]],
]
for (let i = 0; i < 32 * 16; i++) {
  const [l, r] = chords[i % 16]
  hit(denseL, i * 120, l, 104, 1, 55)
  hit(denseR, i * 120, r, 100, 0, 63)
}
save(
  'tests/midi/Плотный фрагмент для проверки частоты кадров, расстояния между пальцами и длинного названия.mid',
  [track('Проба', [meter(), tempo(0, 90)], 61440), track('RH', denseR, 61440), track('LH', denseL, 61440)]
)
const lh = [],
  rh = []
for (let i = 0; i < 8; i++) hit(rh, i * 240, [60, 62, 64, 65, 67, 69, 71, 72][i], 230)
hit(lh, 0, 48, 1890, 1)
hit(lh, 480, 55, 360, 1)
hit(lh, 1200, 53, 370, 1)
hit(rh, 1920, [61, 65, 68], 410)
hit(rh, 2400, [61, 65, 68], 410)
hit(rh, 2880, 84, 430)
hit(rh, 3360, 63, 450)
hit(lh, 1920, [49, 56], 720, 1)
hit(lh, 2880, 36, 380, 1)
hit(lh, 3360, 60, 440, 1)
hit(rh, 3840, [60, 62, 64, 65, 67, 69], 360)
save('tests/midi/poses.mid', [
  track('Позы', [tempo(), meter()], 5760),
  track('Right', rh, 5760),
  track('Left', lh, 5760),
])
writeFileSync(
  'tests/midi/broken.mid',
  Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 1, 224, 77, 84, 114, 107, 0, 1, 77])
)

// Isolated technical movements. At 125 bpm one tick equals one millisecond.
// Exact joins, very short overlaps and different gate lengths are intentional.
const bass = [],
  treble = []
function passage(at, delta, duration, pitches, mirror = false) {
  for (const [i, p] of pitches.entries()) {
    hit(treble, at + i * delta, p, duration)
    if (mirror)
      hit(
        bass,
        at + i * delta,
        [p].flat().map((x) => 114 - x),
        duration,
        1
      )
  }
}
passage(0, 220, 220, [60, 62, 64, 65, 67, 69, 71, 72, 71, 69, 67, 65, 64, 62, 60], true)
passage(3750, 210, 218, [60, 64, 67, 72, 76, 79, 84, 79, 76, 72, 67, 64, 60])
passage(
  7000,
  450,
  450,
  [
    [60, 64, 67],
    [65, 69, 72],
    [69, 72, 76],
    [74, 77, 81],
    [67, 71, 74],
    [60, 64, 67],
  ],
  true
)
passage(10200, 380, 300, [
  [61, 65, 68],
  [63, 66, 70],
  [65, 68, 72],
  [66, 70, 73],
  [68, 72, 75],
  [66, 70, 73],
  [65, 68, 72],
  [63, 66, 70],
])
passage(
  13900,
  350,
  344,
  [
    [60, 72],
    [62, 74],
    [63, 75],
    [65, 77],
    [66, 78],
    [65, 77],
    [63, 75],
    [62, 74],
  ],
  true
)
passage(17200, 300, 265, [60, 79, 60, 79, 60, 79, 60, 79], true)
hit(bass, 20200, 43, 2210, 1)
for (const [i, p] of [50, 52, 54, 55, 54, 52, 50].entries()) hit(bass, 20200 + i * 310, p, 275, 1)
passage(20200, 310, 290, [64, 67, 66, 69, 67, 65, 64])
passage(23000, 142, 113, [69, 69, 69, 69, 69, 69, 69, 69])
passage(24700, 285, 230, [
  [60, 63, 67, 72],
  [61, 65, 68, 73],
  [63, 67, 70, 75],
  [65, 68, 72, 77],
  [67, 70, 74, 79],
])
save('tests/midi/transfer.mid', [
  track('Смена позиции', [tempo(0, 125), meter()], 26880),
  track('Right', treble, 26880),
  track('Left', bass, 26880),
])
