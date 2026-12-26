import { fullView, fitView, projection, keyboard, keys } from '../src/scene/geometry'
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
export function draw(canvas: HTMLCanvasElement, ms: number, zoom: boolean) {
  const dpr = window.devicePixelRatio,
    w = canvas.clientWidth,
    h = canvas.clientHeight
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = w * dpr
    canvas.height = h * dpr
  }
  const c = canvas.getContext('2d')!
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  const p = projection(w, h, zoom ? fitView(48, 72) : fullView())
  const { unit: u, x } = p
  p.board = Math.min(h * 0.42, Math.max(h * 0.25, u * 7.1))
  const y = h - p.board
  const rect = (color: string, x1: number, y1: number, w1: number, h1: number, r = 0) => {
    c.fillStyle = color
    c.beginPath()
    c.roundRect(x1, y1, w1, h1, r)
    c.fill()
  }
  const text = (s: string, x1: number, y1: number, color: string, size = 12) => {
    c.fillStyle = color
    c.font = '600 ' + size + 'px Inter'
    c.textAlign = 'center'
    c.fillText(s, x1, y1 + size * 0.35)
  }
  rect('#191a1c', 0, 0, w, h)
  for (const k of keyboard) if (k.pitch % 12 === 0) rect('#2a2b2e', x(k.pitch) - u * 0.5, 0, 1, y)
  const t = ms / 375,
    dy = y / 9
  const active = new Map<number, [string, number]>()
  const colors = ['#a7c6af', '#a9c6e5']
  c.save()
  c.beginPath()
  c.rect(0, 0, w, y)
  c.clip()
  for (let j = Math.floor(t); j < t + 11; j++) {
    const Y = y - (j - t) * dy
    if (j % 2 === 0) rect(j % 8 === 0 ? '#44464a' : '#242528', 0, Y, w, 1)
    if (j % 8 === 0) text(String(3 + j / 8), 24, Y - 14, '#a3a8b1', 14)
    const [l, r] = chords[j % 16]
    rect('#8d9f9e', x(l[0]), Y - 2, x(r[r.length - 1]) - x(l[0]), 1)
    for (const [side, chord] of [l, r].entries()) {
      chord.forEach((v, i) => {
        const size = keys[v].black ? 0.62 : 0.87
        rect(colors[side], x(v) - (u * size) / 2, Y - dy * 0.85, u * size, dy * 0.85, 4)
        text(side ? 'П' : 'Л', x(v), Y - 12, '#293332', 11)
        if (j <= t && t - j < 0.85) active.set(v, [colors[side], side ? [1, 3, 5][i] : [5, 1][i]])
      })
    }
  }
  c.restore()
  const L = p.board * 0.88
  for (const k of keyboard) {
    const n = k.pitch,
      ww = u * k.w,
      depth = k.black ? L * 0.63 : L
    rect(k.black ? '#101114' : '#b8b5b1', x(n) - ww / 2 + 1, y, ww - 1.6, depth, 3)
    rect(
      active.get(n)?.[0] ?? (k.black ? '#242529' : '#f1eee7'),
      x(n) - ww / 2 + 1,
      y,
      ww - 1.6,
      depth - 5,
      3
    )
    if (n % 12 === 0) text('C' + (n / 12 - 1), x(n), y + depth - 16, '#676762', 11)
  }
  for (const [n, [col, num]] of active) {
    const Y = y + L * (keys[n].black ? 0.48 : 0.73)
    rect('#26272b', x(n) - 12, Y - 12, 24, 24, 12)
    text(String(num), x(n), Y, col, 16)
  }
}
