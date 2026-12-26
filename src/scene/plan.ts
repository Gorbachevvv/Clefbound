import type { Note, Side, Song } from '../types'
import { upper } from '../types'
import { clamp, ease, mix } from './geometry'
import { Basis, padRadius, palm, point, type Point, type Palm } from './physiology'
import { BLACK_HEIGHT, grip, touch, fitGrips, interpolate, transitions, type Grip, type Touch } from './grip'
export { WHITE_DEPTH, BLACK_DEPTH, BLACK_HEIGHT } from './grip'
export { padRadius } from './physiology'

export interface FingerState extends Point {
  note: Note | null
  active: boolean
  amount: number
  fixed: boolean
  free: number
}
export interface HandState extends Palm {
  visible: boolean
  freedom: number
  fingers: FingerState[]
  hint: Note | null
}
function finger(): FingerState {
  return { ...point(), note: null, active: false, amount: 0, fixed: false, free: 1 }
}
const byStart = (n: Touch) => n.start
const byAt = (n: Grip) => n.at
const restX = [-1.94, -1.17, -0.364, 0.44, 1.21]
const restZ = [-4.56, -5.88, -6.13, -5.88, -5.02]
const restY = [0.34, 0.34, 0.31, 0.34, 0.39]
const clearance = (z: number) => BLACK_HEIGHT * ease((4.25 - z) / 0.51)
const attackHeight = (t: Touch, down: Float32Array) => t.y - t.depth * down[t.note.pitch]

export class HandPlan {
  readonly sign: number
  readonly poses: Grip[] = []
  readonly parts: Touch[][] = Array.from({ length: 5 }, () => [])
  readonly state: HandState = {
    ...palm(),
    visible: false,
    freedom: 1,
    fingers: Array.from({ length: 5 }, finger),
    hint: null,
  }
  private basis = new Basis()
  private lateral = new Float64Array(5)
  private drag = new Float64Array(5)
  private local = point()
  private from = point()
  private to = point()
  readonly releases: Float64Array
  constructor(
    song: Song,
    readonly side: Side
  ) {
    const sign = (this.sign = side === 'right' ? 1 : -1)
    const list = song.notes
      .filter((n) => n.part === side && n.finger > 0 && !n.conflict)
      .map((n) => touch(n, sign))
    let i = 0,
      held: Touch[] = []
    while (i < list.length) {
      const at = list[i].start,
        group = [list[i++]]
      const prev = this.poses.at(-1)
      while (
        i < list.length &&
        list[i].start - at < 27 &&
        group[0].end > list[i].start &&
        !group.some((x) => x.f === list[i].f)
      )
        group.push(list[i++])
      const dt = prev ? at - prev.at : 0
      const overlap = dt < 60 ? 0 : Math.min(36, dt * 0.16)
      held = held.filter((t) => t.end > at + overlap + 0.001 && !group.some((n) => n.f === t.f))
      for (const t of group) {
        held.push(t)
        this.parts[t.f].push(t)
      }
      this.poses.push(grip(group, held, sign))
    }
    fitGrips(this.poses)
    transitions(this.poses)
    // Two tracks can pass the same physical key to one another with
    // overlapping MIDI tails. Make room for the incoming finger.
    const lastByPitch: (Touch | undefined)[] = []
    let task = 0
    for (const n of song.notes) {
      if (n.conflict || !n.finger || n.part === 'off' || n.part === 'back') continue
      const last = lastByPitch[n.pitch]
      if (n.part === side) {
        lastByPitch[n.pitch] = list[task++]
      } else {
        if (last && n.start - last.start >= 28 && n.start - last.end < 86) {
          last.end = Math.min(last.end, Math.max(last.start + 0.45 * (n.start - last.start), n.start - 86))
        }
        lastByPitch[n.pitch] = undefined
      }
    }
    this.releases = new Float64Array(song.notes.length)
    // The local contact on entry and release is evaluated on the exact
    // same reversible trajectory as playback. There is no frame history.
    for (const t of list) {
      this.releases[t.note.id] = t.end
      this.capture(t, t.start, t.entry)
      this.capture(t, t.end, t.exit)
    }
    this.state.visible = false
  }

  private capture(t: Touch, at: number, dst: Point) {
    this.move(at)
    this.basis.set(this.state).relative(this.state, t.x, t.y, t.z, dst)
  }

  private move(pos: number) {
    const h = this.state,
      rows = this.poses
    const next = upper(rows, pos, byAt),
      a = rows[Math.max(0, next - 1)],
      b = rows[next] ?? a
    const u = b === a ? 0 : ease(1 - (b.at - pos) / Math.max(0.00001, b.lead))
    const lift = interpolate(a, b, u, h)
    h.visible = true
    h.hint = b.jump && b.at - pos > 60 && b.at - pos <= 640 ? b.newKeys[0].note : null
    return lift
  }

  private clear() {
    const h = this.state,
      fingers = h.fingers,
      x = this.lateral,
      drag = this.drag,
      basis = this.basis
    // Contacts have zero mobility at both sides of a boundary. The support
    // of an approaching or departing tip grows continuously, so a neighbour
    // can never pop sideways just because a boolean 'held' changed.
    for (let i = 0; i < 5; i++) {
      const t = fingers[i]
      x[i] = basis.relative(h, t.x, t.y, t.z, this.local).x
      drag[i] = 1 - t.amount * t.amount
    }
    for (let pass = 0; pass < 5; pass++) {
      for (let j = 1; j < 4; j++) {
        const i = pass % 2 ? 4 - j : j
        const deficit = (i === 3 ? 0.741 : 0.79) - (x[i + 1] - x[i])
        if (deficit <= 0) continue
        const div = drag[i] + drag[i + 1] + 0.0001
        x[i] -= (deficit * drag[i]) / div
        x[i + 1] += (deficit * drag[i + 1]) / div
      }
    }
    for (let f = 1; f < 5; f++) {
      const t = fingers[f]
      if (t.fixed) continue
      const loc = basis.relative(h, t.x, t.y, t.z, this.local)
      const delta = x[f] - loc.x
      t.x += basis.xx * delta
      t.z += basis.zx * delta
      const squeeze = Math.min(f > 1 ? x[f] - x[f - 1] : 1, f < 4 ? x[f + 1] - x[f] : 1)
      const floor =
        padRadius[f] +
        clearance(t.z) +
        0.105 +
        Math.min(0.28, Math.abs(delta) * 0.23) +
        0.37 * ease((0.66 - squeeze) / 0.35)
      t.y = mix(Math.max(t.y, floor), t.y, t.amount ** 4)
      if (Math.abs(delta) > 0.36) t.note = null
    }
    const thumb = fingers[0]
    if (!thumb.fixed)
      thumb.y = mix(Math.max(thumb.y, padRadius[0] + clearance(thumb.z) + 0.08), thumb.y, thumb.amount ** 8)
    for (let i = 1; i < 5; i++) {
      const t = fingers[i],
        dx = thumb.x - t.x,
        dz = thumb.z - t.z
      if (Math.abs(dx) > 0.98 || Math.abs(dz) > 0.9) continue
      const gap = Math.sqrt(Math.max(0, 0.84 ** 2 - dx * dx))
      if (dz < gap && !thumb.fixed)
        thumb.z +=
          Math.max(0, gap - dz) * drag[0] * ease((0.9 + dz) / 0.41) * ease((0.98 - Math.abs(dx)) / 0.47)
      const h2 = 0.83 ** 2 - dx * dx - (thumb.z - t.z) ** 2
      if (!t.fixed && h2 > 0) t.y += Math.max(0, thumb.y + Math.sqrt(h2) - t.y) * drag[i]
    }
  }

  sample(pos: number, pressure: Float32Array, pending: Uint8Array) {
    const h = this.state
    if (!this.poses.length) return h
    const lift = this.move(pos),
      basis = this.basis.set(h)
    h.freedom = 1
    for (let f = 0; f < 5; f++) {
      const target = h.fingers[f],
        list = this.parts[f],
        i = upper(list, pos, byStart)
      const last = list[i - 1],
        next = list[i]
      const active = last && pos < last.end
      h.freedom = Math.min(
        h.freedom,
        ease(Math.min(pos - (last?.end ?? -Infinity), (next?.start ?? Infinity) - pos) / 157)
      )
      const cue = active ? last : next
      const waiting = cue && pending[cue.note.pitch] && (active || Math.abs(cue.start - pos) < 28)
      target.active = !!active && !waiting
      target.note = null
      target.amount = 0
      target.fixed = false
      target.free = 0
      if (active || waiting) {
        h.freedom = 0
        target.x = cue.x
        target.z = cue.z
        target.y = waiting ? cue.y + 0.22 : attackHeight(cue, pressure)
        target.fixed = true
        target.note = cue.note
        target.amount = 1
        continue
      }
      const gap = (next?.start ?? Infinity) - (last?.end ?? -Infinity)
      const after = last ? pos - last.end : Infinity,
        before = next ? next.start - pos : Infinity
      target.free = ease(Math.min(after, before) / 56)
      const release = last ? 1 - ease(after / Math.min(94, gap)) : 0
      const prepare = next ? 1 - ease(before / Math.min(f === 0 ? 295 : 212, gap)) : 0
      const free = Math.max(0, 1 - release - prepare)
      const arch = clamp(4 * release * prepare, 0, 1)
      const same = last && next && last.note.pitch === next.note.pitch
      // A low relaxed arch follows the hand; it does not point at a future
      // key across the keyboard. Only the last few frames aim at the key.
      const rx = restX[f],
        rz = restZ[f]
      basis.world(h, rx, -1.49, rz, target)
      target.y = padRadius[f] + restY[f] + clearance(target.z) + lift * 0.87
      let tx = target.x * free,
        ty = target.y * free,
        tz = target.z * free
      if (release > 0) {
        const id = last.exit
        const pt = basis.world(h, id.x, id.y, id.z, this.from)
        const lock = (1 - ease(after / Math.min(38, gap * 0.32))) * (1 - ease(lift / 0.17))
        tx += mix(pt.x, last.x, lock) * release
        tz += mix(pt.z, last.z, lock) * release
        ty += (attackHeight(last, pressure) + lift * ease(after / Math.min(38, gap * 0.32))) * release
      }
      if (prepare > 0) {
        const id = next.entry
        const pt = basis.world(h, id.x, id.y, id.z, this.to)
        const lock = (1 - ease(before / Math.min(40, gap * 0.32))) * (1 - ease(lift / 0.17))
        tx += mix(pt.x, next.x, lock) * prepare
        tz += mix(pt.z, next.z, lock) * prepare
        ty +=
          (attackHeight(next, pressure) +
            lift * ease(before / Math.min(40, gap * 0.32)) +
            0.204 * ease(before / 92)) *
          prepare
        if (prepare >= 0.45) target.note = next.note
      }
      target.x = tx
      target.z = tz
      target.y = ty + arch * (same ? 0.126 : 0.42) + free * (release + prepare) * 0.42
      target.amount = Math.max(release, prepare)
      if (same && gap < 156) {
        const u = ease(after / gap)
        const arc = 4 * u * (1 - u)
        target.x = last.x
        target.z = mix(last.z, next.z, u)
        target.y = attackHeight(last, pressure) + 0.128 * arc
        target.amount = 1
        target.free = 0
        target.fixed = true
      }
    }
    this.clear()
    return h
  }
}

// Use the same signed local coordinates on either side. An idle hand
// yields before a close entrance. When both hands are supporting notes
// only unoccupied fingertips can move, never a planted key contact.
export function coordinateHands(left: HandState, right: HandState) {
  if (!left.visible || !right.visible) return
  const gap = left.x + right.x
  const close = ease((7.65 - gap) / 3.2)
  if (!close) return
  const amount = Math.max(0, 5.95 - gap) * close
  const divisor = Math.max(1, left.freedom + right.freedom)
  for (let i = 0; i < 2; i++) {
    const h = i ? right : left
    const offset = (amount * h.freedom) / divisor
    const rise = close * (i ? 0.86 : 0.55) * h.freedom
    h.x += offset
    h.y += rise
    for (const f of h.fingers) {
      f.x += offset
      f.y += rise
    }
  }
  for (let i = 0; i < 2; i++) {
    const h = i ? right : left,
      other = i ? left : right
    for (let j = 0; j < 5; j++) {
      const tip = h.fingers[j]
      if (tip.fixed) continue
      let move = 0,
        over = 0
      for (let k = 0; k < 5; k++) {
        const p = other.fingers[k]
        const distance = Math.hypot(tip.x + p.x, tip.z - p.z, tip.y - p.y)
        // A passing thumb can approach the supporting thumb from its
        // far side. Moving only outwards would sweep through it. Lift
        // while their projected paths overlap, before they meet.
        if (j === 0 && k === 0) {
          const lateral = tip.x + p.x
          const depth = tip.z - p.z
          const crossing = ease((0.42 - lateral) / 0.82) * ease((1.02 - Math.abs(depth)) / 0.78)
          over = crossing * (1 - p.free)
        }
        const share = 0.65 + 0.35 * (1 - p.free)
        move = Math.max(move, ease((1.65 - distance) / 1.27) * share)
      }
      const yieldBy = move * tip.free
      tip.z += yieldBy * (j === 0 ? 0.26 : -0.32)
      tip.y += yieldBy * (j === 0 ? 0.38 + over * 0.84 : 0.94)
      tip.x += yieldBy * (j === 0 ? 1.04 : 0.3)
    }
  }
}
