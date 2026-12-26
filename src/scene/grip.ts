import type { Note } from '../types'
import { clamp, ease, keys, mix } from './geometry'
import {
  Basis,
  bases,
  curlFor,
  DEG,
  maxIn,
  maxOut,
  maxReach,
  minReach,
  padRadius,
  palm,
  point,
  reach,
  type Palm,
  type Point,
} from './physiology'

import { BLACK_HEIGHT } from './dimensions'
export { WHITE_DEPTH, BLACK_DEPTH, BLACK_HEIGHT } from './dimensions'
const rest = [-2.08, -1.03, -0.04, 0.93, 1.9]
const basis = new Basis(),
  base = point(),
  local = point(),
  trial = palm()
const sq = (x: number) => x * x
const beyond = (v: number, lo: number, hi: number) => Math.max(0, lo - v, v - hi)
const signum = (v: number) => (v === 0 ? 0 : v > 0 ? 1 : -1)

export interface Touch {
  note: Note
  x: number
  y: number
  z: number
  f: number
  black: boolean
  depth: number
  lo: number
  hi: number
  start: number
  end: number
  support?: Grip
  entry: Point
  exit: Point
}
export function touch(n: Note, sign: number): Touch {
  const k = keys[n.pitch],
    f = n.finger - 1
  return {
    note: n,
    x: sign * k.x,
    y: padRadius[f] + (k.black ? BLACK_HEIGHT : 0),
    z: 0,
    depth: k.black ? 0.21 : 0.28,
    f,
    black: k.black,
    lo: 0,
    hi: 0,
    start: n.start,
    end: n.end,
    entry: point(),
    exit: point(),
  }
}
export interface Grip extends Palm {
  at: number
  lead: number
  jump: boolean
  lift: number
  newKeys: Touch[]
  held: Touch[]
  origin: Palm
  under: number
  span: number
  guard: Touch[]
}
export function grip(newKeys: Touch[], held: Touch[], sign: number): Grip {
  const at = newKeys[0].start
  let left = Infinity,
    right = -Infinity,
    total = 0,
    blacks = 0,
    reachIn = 0,
    weight = 0
  for (const t of held) {
    const w = t.f === 0 ? 0.8 : 1
    left = Math.min(t.x, left)
    right = Math.max(t.x, right)
    total += w * (t.x - rest[t.f])
    weight += w
    if (t.black) {
      blacks++
      reachIn = Math.max(reachIn, t.f === 0 ? 1.48 : t.f === 4 ? 1.08 : 0.5)
    }
  }
  const span = right - left
  const spread = ease((span - 3.9) / 3.2)
  const center = total / weight + spread * 0.58
  const yaw = clamp(-(center - 25 * sign) * 0.007, -0.13, 0.14) - spread * 0.152
  const z = 9.95 - reachIn - (0.16 * blacks) / held.length - 0.77 * spread
  const y = 1.77 - 0.37 * spread + (0.07 * blacks) / held.length
  // Positive local roll lowers the thumb side. Use the incoming keys
  // as the balance point, even when an outside finger is still planted.
  const balance = newKeys.reduce((acc, t) => acc + 2 - t.f, 0) / newKeys.length
  const roll = (0.042 * balance - 0.01) * (1 - 0.48 * spread)
  const origin = { x: center + Math.sin(yaw) * 4.85, z, y, yaw, pitch: 0.128 - 0.041 * spread, roll }
  return { ...origin, at, lead: 0, jump: false, lift: 0, newKeys, held, origin, under: 0, span, guard: [] }
}

// Direction and depth are chosen for the whole grip. A thumb on a black
// key puts the other fingers further between the black keys. White-key
// contacts at the front are preferred whenever there is room.
function prepare(rows: Grip[]) {
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i],
      a = rows[i - 1]
    if (a && p.at - a.at < 650) {
      for (const t of a.held) {
        if (p.held.includes(t)) continue
        const gap = p.at - t.end
        const n = p.newKeys[0]
        if (
          gap < 95 &&
          p.newKeys.length === 1 &&
          a.newKeys.length === 1 &&
          Math.abs(n.x - t.x) < 2.57 &&
          (n.x - t.x) * (n.f - t.f) < 0 &&
          (n.f === 0 || t.f === 0)
        ) {
          const d = signum(n.x - t.x)
          // Translate while the long finger is still down. The thumb
          // goes underneath; the wrist never flips at the hand-off.
          p.under = d
          a.under = d
          const longer = n.f === 0 ? t : n
          const pivot = longer.x - bases[longer.f][0] + 0.43
          a.origin.x = mix(a.origin.x, pivot, 0.68)
          p.origin.x = mix(p.origin.x, pivot, 0.92)
          a.origin.y += 0.047
          p.origin.y += 0.047
        }
        if (
          gap < 78 &&
          p.newKeys.length === 1 &&
          !p.newKeys.some((n) => n.f === t.f && n.note.pitch !== t.note.pitch) &&
          Math.abs(p.origin.x - a.origin.x) < 3.05
        )
          p.guard.push(t)
      }
    }
  }
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i]
    if (i > 0) p.origin.z = Math.min(p.origin.z, rows[i - 1].origin.z + (p.at - rows[i - 1].at) * 0.002)
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const p = rows[i]
    if (i + 1 < rows.length)
      p.origin.z = Math.min(p.origin.z, rows[i + 1].origin.z + (rows[i + 1].at - p.at) * 0.002)
    const advance = ease((9.5 - p.origin.z) / 1.07)
    for (const t of p.newKeys) {
      t.lo = t.black
        ? t.f === 0
          ? 2.92
          : 1.04
        : t.f === 0
          ? 4.12
          : 4.08 - advance * (t.f === 4 ? 1.77 : 2.06)
      t.hi = t.black ? 3.53 : t.f === 0 ? 5.88 : t.f === 4 ? 5.75 : 5.58
    }
    Object.assign(p, p.origin)
  }
}

function digitCost(t: Touch, p: Palm, z: number, ty: number, hard: boolean) {
  const f = t.f
  basis.relative(p, t.x, ty, z, local)
  const x = local.x - bases[f][0],
    y = local.y - bases[f][1],
    forward = bases[f][2] - local.z
  const d = Math.sqrt(x * x + y * y + forward * forward)
  const excess = beyond(d, minReach[f] + 0.023, maxReach[f] - 0.028)
  if (f === 0) {
    const thumb = beyond(x, -3.69, 1.74)
    const edge = Math.max(0, 0.61 - forward)
    const penalty = 1800 * sq(excess) + 300 * sq(edge) + 220 * sq(thumb)
    if (hard) return penalty
    return penalty + 1.6 * sq(d - 3.71) + 0.24 * sq(x + 1.37) + 0.15 * sq(forward - 3.02)
  }
  const spread = Math.atan2(x, forward)
  const mcp = Math.atan2(-y, Math.sqrt(x * x + forward * forward)) - curlFor(f, d, true)
  const extra = beyond(spread, -maxIn[f] + 0.014, maxOut[f] - 0.014)
  const bend = beyond(mcp, -8 * DEG, 69 * DEG)
  const penalty = 2200 * sq(excess) + 5200 * sq(extra) + 1300 * sq(bend)
  if (hard) return penalty
  return penalty + 4.1 * sq(d - 0.875 * reach[f]) + 1.54 * sq(spread - (f - 2) * 0.08) + 2.5 * sq(mcp - 0.36)
}

function contactDepth(t: Touch, p: Palm) {
  const f = t.f
  basis.base(p, f, base)
  const dx = t.x - base.x,
    dy = t.y - t.depth - base.y
  const ideal = reach[f] * (f === 0 ? 0.932 : 0.875)
  const room = ideal * ideal - dx * dx - dy * dy
  let pre = base.z - Math.sqrt(Math.max(f === 0 ? 1.05 : 1.48, room))
  if (f > 0) {
    // Find the forward projection needed to stay in the abduction cone.
    // A little finger can play deeper instead of bending sideways.
    const side = dx * basis.xx + dy * basis.yx
    const forward = -dx * basis.xz - dy * basis.yz
    const out = Math.tan(maxOut[f] - 0.058),
      inn = Math.tan(maxIn[f] - 0.058)
    const depth = Math.max(
      (side - out * forward) / Math.max(0.06, basis.zx + out * basis.zz),
      (-side - inn * forward) / Math.max(0.06, -basis.zx + inn * basis.zz)
    )
    const safe = Math.sqrt(Math.max(0, sq(maxReach[f] - 0.075) - dx * dx - dy * dy))
    pre = Math.min(pre, base.z - Math.min(safe, Math.max(0, depth)))
  }
  return clamp(pre, t.lo, t.hi)
}

function fingerCost(t: Touch, p: Palm, z: number) {
  const full = digitCost(t, p, z, t.y - t.depth, false)
  const loose = digitCost(t, p, z, t.y + 0.22, true)
  return full + loose
}

function near(a: Palm, b: Palm, weight: number) {
  return (
    weight *
    (0.53 * sq(clamp(b.x - a.x, -2.8, 2.8)) +
      1.68 * sq(b.z - a.z) +
      21 * sq(b.yaw - a.yaw) +
      10 * sq(b.roll - a.roll) +
      14 * sq(b.pitch - a.pitch))
  )
}
function cost(g: Grip, p: Palm, a: Grip | undefined, b: Grip | undefined) {
  const o = g.origin
  let score =
    0.44 * sq(p.x - o.x - (p.yaw - o.yaw) * 4.6) +
    1.4 * sq(p.z - o.z) +
    8 * sq(p.yaw - o.yaw) +
    10 * sq(p.y - o.y) +
    29 * sq(p.roll - o.roll) +
    35 * sq(p.pitch - o.pitch)
  if (a) score += near(p, a, ease(1 - (g.at - a.at) / 940))
  if (b) score += near(p, b, ease(1 - (b.at - g.at) / 940))
  basis.set(p)
  for (const t of g.held) {
    const z = t.support && t.support !== g ? t.z : contactDepth(t, p)
    score += fingerCost(t, p, z)
  }
  for (const t of g.guard) score += 0.53 * (Math.sqrt(1 + digitCost(t, p, t.z, t.y - t.depth, true)) - 1)
  return score
}

function fit(g: Grip, a?: Grip, b?: Grip) {
  let best = cost(g, g, a, b)
  Object.assign(trial, { x: g.x, y: g.y, z: g.z, yaw: g.yaw, pitch: g.pitch, roll: g.roll })
  for (let j = 0; j < 7; j++) {
    const step = [0.48, 0.29, 0.17, 0.1, 0.057, 0.032, 0.016][j]
    for (let k = 0; k < 7; k++) {
      const dx = k === 0 ? step : k === 1 ? step * 0.84 : 0,
        dz = k === 2 ? step * 0.9 : 0,
        da = k === 1 ? step * 0.2 : k === 3 ? step * 0.087 : 0
      const dy = k === 4 ? step * 0.23 : 0,
        height = g.y
      const x = g.x,
        z = g.z,
        yaw = g.yaw,
        roll = g.roll,
        pitch = g.pitch
      for (let d = -1; d <= 1; d += 2) {
        trial.x = x + d * dx
        trial.z = z + d * dz
        trial.yaw = yaw + d * da
        trial.y = height + d * dy
        trial.pitch = pitch + (k === 5 ? d * step * 0.106 : 0)
        trial.roll = roll + (k === 6 ? d * step * 0.203 : 0)
        if (
          Math.abs(trial.roll) > 0.212 ||
          trial.pitch < -0.054 ||
          trial.pitch > 0.232 ||
          Math.abs(trial.yaw) > 0.372 ||
          trial.z < 7.16 ||
          trial.z > 10.9 ||
          trial.y < 1.32 ||
          trial.y > 2.1
        )
          continue
        const v = cost(g, trial, a, b)
        if (v < best) {
          best = v
          g.x = trial.x
          g.z = trial.z
          g.yaw = trial.yaw
          g.y = trial.y
          g.roll = trial.roll
          g.pitch = trial.pitch
        }
      }
    }
  }
  basis.set(g)
  for (const t of g.held) if (!t.support || t.support === g) t.z = contactDepth(t, g)
}

export function fitGrips(rows: Grip[]) {
  prepare(rows)
  // Initialise a phrase, then sweep with both neighbours in view. Keep
  // a held contact in world coordinates through every subsequent chord.
  for (let i = 0; i < rows.length; i++) {
    const g = rows[i]
    fit(g)
  }
  // Choose a sustained note's depth at the most demanding voicing,
  // then solve the entrance and departure around that fixed pivot.
  for (const g of rows) {
    for (const t of g.held) {
      const prev = t.support
      const demand = (row: Grip) => row.span + 1.65 * (9.95 - row.origin.z) + 0.23 * row.held.length
      if (!prev || demand(g) > demand(prev)) {
        t.support = g
        basis.set(g)
        t.z = contactDepth(t, g)
      }
    }
  }
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i],
      a = rows[i - 1]
    if (
      a &&
      p.at - a.at < 1300 &&
      p.newKeys.length === p.held.length &&
      p.held.length === a.held.length &&
      p.held.every((t, k) => t.x === a.held[k].x && t.f === a.held[k].f)
    ) {
      p.x = a.x
      p.y = a.y
      p.z = a.z
      p.yaw = a.yaw
      p.roll = a.roll
      p.pitch = a.pitch
      for (let j = 0; j < p.held.length; j++) p.held[j].z = a.held[j].z
    } else fit(p, a, rows[i + 1])
  }
}

export function interpolate(a: Grip, b: Grip, u: number, h: Palm) {
  h.x = mix(a.x, b.x, u)
  h.z = mix(a.z, b.z, u)
  const lift = b.lift * (16 * u * u * (1 - u) * (1 - u))
  h.y = mix(a.y, b.y, u) + lift
  h.yaw = mix(a.yaw, b.yaw, u)
  h.pitch = mix(a.pitch, b.pitch, u) - 0.052 * lift
  h.roll = mix(a.roll, b.roll, u)
  return lift
}

function possible(t: Touch, p: Palm) {
  basis.set(p)
  return digitCost(t, p, t.z, t.y - t.depth, true) < 0.06
}

function progress(a: Grip, b: Grip, t: Touch) {
  if (possible(t, b) && possible(t, interpolateInto(a, b, 0.5))) return 1
  let lo = 0,
    hi = 1
  for (let j = 0; j < 11; j++) {
    const m = (lo + hi) * 0.5
    if (possible(t, interpolateInto(a, b, ease(m)))) lo = m
    else hi = m
  }
  return lo
}
function interpolateInto(a: Grip, b: Grip, u: number) {
  interpolate(a, b, u, trial)
  return trial
}

export function transitions(rows: Grip[]) {
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i]
    const dt = b.at - a.at
    const distance = Math.hypot(b.x - a.x, b.z - a.z)
    const anchored = a.held.some((t) => b.held.includes(t))
    b.jump = distance > 3.74
    b.lead = Math.min(dt, 191 + Math.min(348, 48 * distance))
    b.lift = anchored ? 0 : 0.048 * ease(distance / 1.35) + 0.36 * ease((distance - 2.1) / 5.5)
    for (const t of a.held) {
      if (t.end <= b.at - b.lead || b.held.includes(t)) continue
      const available = progress(a, b, t)
      const same = b.newKeys.find((n) => n.f === t.f)
      const exchange =
        same && same.x !== t.x
          ? clamp(45 + Math.abs(same.x - t.x) * 10 + (same.black !== t.black ? 24 : 0), 52, 126)
          : same
            ? clamp((Math.abs(same.z - t.z) - 0.09) * 64, 0, 81)
            : 0
      const gap = b.at - t.end
      if (available >= 1 && gap >= exchange) continue
      const reserve = Math.min(b.lead, Math.max(66 + distance * 17 + Math.max(0, distance - 7) * 9, exchange))
      // At a MIDI join, a thumb passage can keep contact. If the same
      // finger must change keys or a leap cannot be reached in the
      // remaining gap, lift for the transfer. Never change sound, scoring
      // or the source event. An actual sustained voice stays anchored.
      const need = Math.max(reserve * (1 - available), exchange)
      if (gap < need)
        t.end = Math.min(
          t.end,
          Math.max(t.start + (b.at - t.start) * (distance > 8 ? 0.324 : b.jump ? 0.385 : 0.47), b.at - need)
        )
      if (available < 1) b.lead = Math.min(b.lead, Math.max(0.001, (b.at - t.end) / (1 - available)))
    }
  }
}
