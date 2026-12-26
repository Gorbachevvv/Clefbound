import { clamp, mix } from './geometry'
import spec from './hand-spec.json'

export const { base: bases, length: lengths, unit: UNIT } = spec
export const padRadius = spec.radii.map((r) => r[0])
export const reach = lengths.map(([a, b, c]) => a + b + c)
export const DEG = Math.PI / 180
export const maxOut = [0, 20, 21, 23, 36.9].map((v) => v * DEG)
export const maxIn = [0, 31.9, 22, 18, 18].map((v) => v * DEG)
export const flexRatio = [0.49, 0.57, 0.6, 0.59, 0.56]
export const minCurl = [5, 9, 9, 9, 9].map((v) => v * DEG)
export const maxCurl = [59, 88, 89, 87, 86].map((v) => v * DEG)
export const MCPLow = -9 * DEG,
  MCPHigh = 73 * DEG

// A three-link chain is parameterised by a single fold q at the PIP.
// The DIP follows it with a smaller positive angle. Tabulate the inverse
// by distance, not time, so continuous motion remains reversible at any tempo.
const SIZE = 2048
const tables = lengths.map(([a, b, c], f) => {
  const ratio = flexRatio[f]
  const distance = (q: number) =>
    Math.hypot(
      a + b * Math.cos(q) + c * Math.cos((1 + ratio) * q),
      b * Math.sin(q) + c * Math.sin((1 + ratio) * q)
    )
  const min = distance(maxCurl[f]),
    max = distance(minCurl[f])
  const curl = new Float64Array(SIZE + 1),
    alpha = new Float64Array(SIZE + 1)
  for (let i = 0; i <= SIZE; i++) {
    const d = mix(min, max, i / SIZE)
    let lo = minCurl[f],
      hi = maxCurl[f]
    for (let k = 0; k < 23; k++) {
      const m = (lo + hi) * 0.5
      if (distance(m) > d) lo = m
      else hi = m
    }
    const q = (lo + hi) * 0.5
    curl[i] = q
    alpha[i] = Math.atan2(
      b * Math.sin(q) + c * Math.sin((1 + ratio) * q),
      a + b * Math.cos(q) + c * Math.cos((1 + ratio) * q)
    )
  }
  return { min, max, curl, alpha, scale: SIZE / (max - min) }
})
export const minReach = tables.map((t) => t.min)
export const maxReach = tables.map((t) => t.max)
export function curlFor(f: number, distance: number, alpha = false) {
  const t = tables[f],
    data = alpha ? t.alpha : t.curl
  const p = clamp((distance - t.min) * t.scale, 0, SIZE)
  const i = Math.min(SIZE - 1, p | 0)
  return mix(data[i], data[i + 1], p - i)
}

export interface Point {
  x: number
  y: number
  z: number
}
export interface Palm extends Point {
  yaw: number
  pitch: number
  roll: number
}
export const point = (): Point => ({ x: 0, y: 0, z: 0 })
export const palm = (): Palm => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 })

// Same YXZ basis as the visible wrist. Positive pitch raises the knuckles.
// Both hands are solved in right-hand coordinates before the final reflection.
export class Basis {
  xx = 1
  xy = 0
  xz = 0
  yx = 0
  yy = 1
  yz = 0
  zx = 0
  zy = 0
  zz = 1
  set(p: Palm) {
    const c = Math.cos(p.yaw),
      s = Math.sin(p.yaw),
      a = Math.cos(p.pitch),
      b = Math.sin(p.pitch),
      m = Math.cos(p.roll),
      n = Math.sin(p.roll)
    this.xx = c * m + s * b * n
    this.xy = -c * n + s * b * m
    this.xz = s * a
    this.yx = a * n
    this.yy = a * m
    this.yz = -b
    this.zx = -s * m + c * b * n
    this.zy = s * n + c * b * m
    this.zz = c * a
    return this
  }
  world(p: Palm, x: number, y: number, z: number, out: Point) {
    out.x = p.x + this.xx * x + this.xy * y + this.xz * z
    out.y = p.y + this.yx * x + this.yy * y + this.yz * z
    out.z = p.z + this.zx * x + this.zy * y + this.zz * z
    return out
  }
  relative(p: Palm, x: number, y: number, z: number, out: Point) {
    const dx = x - p.x,
      dy = y - p.y,
      dz = z - p.z
    out.x = this.xx * dx + this.yx * dy + this.zx * dz
    out.y = this.xy * dx + this.yy * dy + this.zy * dz
    out.z = this.xz * dx + this.yz * dy + this.zz * dz
    return out
  }
  base(p: Palm, f: number, out: Point) {
    const [x, y, z] = bases[f]
    return this.world(p, x, y, z, out)
  }
}
