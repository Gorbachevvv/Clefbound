import { t } from '../i18n.svelte'
import * as T from 'three'
import { Batch, rgb } from './batch'
import { Piano, pianoRenderer, cream, white, ink } from './piano'
import { HandPlan, coordinateHands, WHITE_DEPTH } from './plan'
import type { HandState } from './plan'
import { caption, columnSpace, pitchMetrics, stripWidth } from './captions'
import {
  drawPedals,
  pedalCues,
  pedalHint,
  pedalMarks,
  type Obstacle,
  type PedalCue,
  type PedalMark,
} from './pedal'
import { Hands } from './hands'
import {
  clamp,
  ease,
  fullView,
  keyboard,
  projection,
  travel,
  labelY,
  barLabelX,
  LOOK_AHEAD,
} from './geometry'
import type { View } from './geometry'
import type { Note, Prefs, Practice, Song, Snapshot } from '../types'
import { upper } from '../types'
import type { Sync } from '../bridge'

const noteAt = (n: Note) => n.start
const beatAt = (n: { at: number }) => n.at
const tailColor = rgb('#a4aaa9'),
  cut = rgb('#283039')
const barColor = rgb('#515358'),
  grid = rgb('#323437')
const marks = ['', '1', '2', '3', '4', '5']
interface Link {
  at: number
  low: number
  high: number
  left: number
  right: number
}
function links(song: Song) {
  const result: Link[] = []
  let i = 0
  while (i < song.notes.length) {
    const at = song.notes[i].start
    let left = -1,
      right = -1,
      low = 128,
      high = 0
    do {
      const n = song.notes[i++]
      if (n.part === 'left') left = n.pitch
      else if (n.part === 'right') right = n.pitch
      else continue
      low = Math.min(n.pitch, low)
      high = Math.max(n.pitch, high)
    } while (i < song.notes.length && song.notes[i].start - at < 27)
    if (left >= 0 && right >= 0 && high > low) result.push({ at, low, high, left, right })
  }
  return result
}
function tails(song: Song) {
  const ends = new Float64Array(song.notes.length)
  let longest = 0
  for (let i = 0; i < ends.length; i++) {
    longest = Math.max(longest, song.notes[i].end)
    ends[i] = longest
  }
  return ends
}
function lowerEnd(list: Float64Array, x: number) {
  let lo = 0,
    hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (list[mid] < x) lo = mid + 1
    else hi = mid
  }
  return lo
}

export class Roll {
  private piano = new Piano()
  private renderer: T.WebGLRenderer
  private labels: CanvasRenderingContext2D
  private batch = new Batch()
  readonly hands = new Hands()
  private p = projection(1280, 612, fullView())
  private palette = this.piano.palette
  private left: HandPlan
  private right: HandPlan
  private joins: Link[]
  private pedals: PedalCue[]
  private marks: PedalMark[] = []
  private edge: Obstacle[] = []
  private ends: Float64Array
  private clearance: Float32Array
  private metrics: ReturnType<typeof pitchMetrics>
  private needSize = true
  private markerX = new Float32Array(16)
  private markerY = new Float32Array(16)
  private markCount = 0
  private dpr = 1
  private lastFeedback = -Infinity
  private lastDraw = 0
  private pos = 0
  private scrubPosition: number | null = null
  private v = fullView()
  private msToPx = 0
  private startIdx = 0
  private endIdx = 0
  private resizeObserver: ResizeObserver
  private raf = 0
  private until = 0
  private disposed = false
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private frameHook?: (pos: number, wall: number) => void
  private rangeHook?: (v: View) => void
  private wake = () => {
    this.needSize = true
    this.refresh()
  }
  constructor(
    private canvas: HTMLCanvasElement,
    private hud: HTMLCanvasElement,
    readonly song: Song,
    private prefs: Prefs,
    private opts: Practice,
    private state: Snapshot,
    private sync: Sync,
    private problem: (reason: string) => void
  ) {
    this.renderer = pianoRenderer(canvas)
    this.labels = this.hud.getContext('2d', { alpha: true })!
    this.left = new HandPlan(song, 'left')
    this.right = new HandPlan(song, 'right')
    this.joins = links(song)
    this.pedals = pedalCues(song)
    this.ends = tails(song)
    this.clearance = columnSpace(song.notes)
    this.metrics = pitchMetrics(this.labels, prefs.noteNames)
    this.resizeObserver = new ResizeObserver(this.wake)
    this.resizeObserver.observe(this.canvas)
    window.addEventListener('resize', this.wake)
    document.addEventListener('visibilitychange', this.wake)
    this.refresh()
    void this.hands
      .load()
      .then(() => this.refresh())
      .catch(() => this.problem(t('assetError')))
    void document.fonts.ready.then(() => {
      if (this.disposed) return
      this.piano.octaves.invalidate()
      this.metrics = pitchMetrics(this.labels, this.prefs.noteNames)
      this.refresh()
    })
  }
  onFrame(cb: (pos: number, wall: number) => void) {
    this.frameHook = cb
  }
  onRange(cb: (v: View) => void) {
    this.rangeHook = cb
  }
  private get showHands() {
    return this.prefs.hands && this.opts.mode !== 'timed'
  }
  update(state: Snapshot, prefs: Prefs, opts: Practice) {
    const changed = state.pass !== this.state.pass
    const hadHands = this.showHands
    if (prefs.noteNames !== this.prefs.noteNames || prefs.language !== this.prefs.language)
      this.metrics = pitchMetrics(this.labels, prefs.noteNames)
    this.prefs = prefs
    this.opts = opts
    if (hadHands !== this.showHands) this.needSize = true
    if (changed) this.piano.reset()
    const fb = state.feedback
    if (this.piano.update(state.held, state.wall, fb))
      this.until = Math.max(this.until, performance.now() + 135)
    if (fb && fb.wall > this.lastFeedback) {
      this.lastFeedback = fb.wall
      if (fb.grade === 'extra') this.piano.error[fb.pitch] = fb.wall
      else this.piano.flashes[fb.pitch] = fb.wall
      this.until = Math.max(this.until, performance.now() + 360)
    }
    this.state = state
    this.refresh()
  }
  replan() {
    this.left = new HandPlan(this.song, 'left')
    this.right = new HandPlan(this.song, 'right')
    this.joins = links(this.song)
    this.pedals = pedalCues(this.song)
    this.clearance = columnSpace(this.song.notes)
    this.refresh()
  }
  get view() {
    return this.v
  }
  setView(view: View) {
    this.v = view
    // Keep an open zoom slider and the off-screen warning in sync immediately.
    this.resize()
    this.refresh()
  }
  scrub(pos: number | null) {
    this.scrubPosition = pos
    this.refresh()
  }
  private resize() {
    const w = Math.max(this.canvas.clientWidth, 1),
      h = Math.max(this.canvas.clientHeight, 1)
    const dpr = window.devicePixelRatio || 1
    this.needSize = false
    this.p = projection(w, h, this.v, this.showHands)
    this.rangeHook?.({ first: this.p.first, count: this.p.count })
    // Resize and repaint both layers within a single frame, even when paused.
    if (
      this.dpr !== dpr ||
      this.hud.width !== Math.floor(w * dpr) ||
      this.hud.height !== Math.floor(h * dpr)
    ) {
      this.dpr = dpr
      this.renderer.setDrawingBufferSize(w, h, dpr)
      this.hud.width = this.canvas.width
      this.hud.height = this.canvas.height
      this.labels.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    if (this.showHands) this.hands.resize(this.p, dpr)
  }
  refresh() {
    if (this.disposed) return
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }
  private frame = (now: number) => {
    this.raf = 0
    if (this.disposed) return
    if (this.needSize || this.dpr !== window.devicePixelRatio) this.resize()
    this.draw(this.sync.now())
    this.frameHook?.(this.pos, this.sync.now())
    this.lastDraw = now
    if (this.state.phase === 'playing' || this.state.phase === 'count' || now < this.until) this.refresh()
  }
  get lastFrame() {
    return this.lastDraw
  }
  get range() {
    return this.p
  }
  private text(s: string, x: number, y: number, color: string, size: number, weight = 600) {
    const c = this.labels
    c.fillStyle = color
    c.font = weight + ' ' + size + 'px Inter, sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(s, x, y + 0.5)
  }
  private keyData(pos: number, wall: number) {
    const { state: s, opts, song } = this
    this.piano.pressure.fill(0)
    this.piano.pending.fill(0)
    this.piano.colors.fill('auto')
    const waiting =
      this.scrubPosition === null && opts.mode === 'study' && s.group !== null && Math.abs(s.group - pos) < 36
    const counting = this.scrubPosition === null && s.rate > 0 && wall + this.prefs.visualOffset < s.epoch
    if (waiting) for (const k of s.expected) if (!s.done.includes(k)) this.piano.pending[k] = 1
    const first = lowerEnd(this.ends, pos - 90)
    const notes = song.notes
    for (let i = first; i < notes.length; i++) {
      const n = notes[i]
      if (n.start > pos + 36) break
      if (n.end < pos - 85 || n.part === 'off' || (opts.preview !== null && n.lane !== opts.preview)) continue
      const k = n.pitch
      const student =
        opts.mode !== 'show' && n.part !== 'back' && (opts.hand === 'auto' || opts.hand === n.part)
      const hover =
        student &&
        ((opts.mode === 'study' && s.group === null && Math.abs(pos - n.start) < 27) ||
          (opts.mode === 'timed' &&
            n.start - pos < 30 &&
            pos < n.end &&
            !this.piano.live[k] &&
            wall - this.piano.flashes[k] > 100))
      if (hover || (counting && Math.abs(pos - n.start) < 27)) this.piano.pending[k] = 1
      if (this.piano.pending[k]) {
        this.piano.colors[k] = n.part
        continue
      }
      const release = (n.part === 'left' ? this.left : this.right).releases[n.id] || n.end
      let push = travel(n.start, release, pos)
      if ((s.phase === 'paused' || this.scrubPosition !== null) && pos === n.start && opts.mode === 'show')
        push = 1
      if (student) {
        this.piano.colors[k] = n.part
        push = waiting && s.done.includes(k) ? 1 : 0
      }
      if (push > this.piano.pressure[k]) {
        this.piano.colors[k] = n.part
        this.piano.pressure[k] = push
      }
    }
    this.piano.applyLive(wall)
    if (waiting) for (const k of s.done) this.piano.pressure[k] = 1
  }
  draw(wall: number) {
    const p = this.p,
      s = this.state,
      prefs = this.prefs,
      opts = this.opts,
      colors = this.palette
    const pos = (this.pos = this.scrubPosition ?? this.sync.position(wall, prefs.visualOffset))
    const w = p.width,
      h = p.height,
      y = p.strike,
      unit = p.unit
    const c = this.labels,
      b = this.batch
    c.clearRect(0, 0, w, h)
    this.keyData(pos, wall)
    this.renderer.setClearColor(colors.field, 1)
    this.renderer.clear()
    // 3.8 seconds of score time regardless of playback speed.
    const scale = (this.msToPx = y / LOOK_AHEAD)
    const limit = pos + LOOK_AHEAD + 100
    this.startIdx = lowerEnd(this.ends, pos - 35)
    this.endIdx = upper(this.song.notes, limit, noteAt)
    const showPedals = prefs.pedalMarks && this.pedals.length > 0
    this.edge.length = 0
    this.marks.length = 0
    if (prefs.blackKeyLanes) {
      for (const key of keyboard) {
        if (!key.black) continue
        const x = p.x(key.pitch)
        if (x < -unit || x > w + unit) continue
        const width = key.w * unit
        b.rect(x - width / 2, 0, width, y, ink, 0, 0.86)
      }
    }
    for (let k = 24; k <= 108; k += 12) {
      const x = p.x(k) - unit * 0.5
      b.rect(x, 0, 1, y, grid, 0, 0.78)
      if (k % 24 === 0) b.rect(x, 0, unit * 7, y, colors.hall, 0, 0.23)
    }
    const beats = this.song.beats,
      bars = this.song.bars
    for (let i = upper(beats, pos - 0.01, beatAt); i < beats.length && beats[i].at <= limit; i++) {
      const beat = beats[i],
        yy = y - (beat.at - pos) * scale
      if (!beat.down) b.rect(0, yy, w, 1, grid, 0, 0.58)
    }
    let previousLabel = Infinity
    for (let i = upper(bars, pos - 0.01, (n) => n.start); i < bars.length && bars[i].start <= limit; i++) {
      const yy = y - (bars[i].start - pos) * scale
      b.rect(0, yy, w, 1, barColor, 0, 0.86)
      if (previousLabel - yy < 22 || yy <= 2) continue
      const label = String(i + 1)
      const x = barLabelX(
        p,
        this.song.notes,
        this.startIdx,
        this.endIdx,
        bars[i].start,
        scale,
        label.length,
        this.strip
      )
      if (x !== null) {
        if (showPedals) this.edge.push({ left: x - 24, right: x + 24, top: yy - 25, bottom: yy - 3 })
        this.text(label, x, yy - 14, '#adb1b7', 14)
        previousLabel = yy
      }
    }
    if (prefs.guides) {
      for (
        let i = upper(this.joins, pos - 41, beatAt);
        i < this.joins.length && this.joins[i].at <= limit;
        i++
      ) {
        const j = this.joins[i],
          yy = Math.min(y - 1.6, y - (j.at - pos) * scale - 1.4)
        const close = Math.abs(j.at - pos) < 35
        const partFilled = close && this.scrubPosition === null && s.done.length > 0
        const opacity = (partFilled ? 0.93 : close ? 0.8 : 0.62) * (1 - ease((pos - j.at) / 40))
        b.rect(p.x(j.low), yy, p.x(j.high) - p.x(j.low), close ? 2 : 1.35, tailColor, 0.65, opacity)
      }
    }
    c.save()
    c.beginPath()
    c.rect(0, 0, w, y)
    c.clip()
    for (let i = this.startIdx; i < this.endIdx; i++) {
      const n = this.song.notes[i],
        k = n.pitch
      if (n.part === 'off' || n.end < pos) continue
      const x = p.x(k)
      if (x < -unit || x > w + unit) continue
      const ww = this.strip(i)
      const end = Math.min(y, y - (n.start - pos) * scale)
      const gap = Math.min(1.65, (n.end - n.start) * scale * 0.18)
      const top = Math.max(-12, y - (n.end - pos) * scale + gap)
      const size = end - top
      if (size <= 0) continue
      if (showPedals && (x + ww / 2 > w - 170 || x - ww / 2 < 125))
        this.edge.push({ left: x - ww / 2, right: x + ww / 2, top, bottom: end })
      const faint =
        (opts.preview !== null ? n.lane !== opts.preview : opts.hand !== 'auto' && opts.hand !== n.part) ||
        n.part === 'back'
      const color = colors.parts[n.part]
      b.rect(x - ww / 2, top, ww, size, color, Math.min(5, ww * 0.23), faint ? 0.46 : 1, 0, 3)
      if (n.pinned || n.conflict)
        b.rect(x - ww / 2, top, ww, size, n.conflict ? colors.alert : cream, 4, 1, 2.4)
      const guidePad =
        this.scrubPosition === null &&
        prefs.guides &&
        this.piano.pending[k] &&
        s.done.length &&
        s.phase === 'waiting' &&
        end >= y - 4
          ? 9
          : 0
      const { label, em } = this.captionFor(n)
      const named =
        prefs.showNoteNames &&
        caption(
          c,
          n,
          label,
          em,
          unit,
          x,
          end - guidePad,
          size - guidePad,
          (n.end - n.start) * scale - gap,
          ww,
          faint
        )
      if (!faint && size >= 4.5 && ww >= 6 && !n.conflict) {
        // A small mark on the hand side remains visible without relying on colour.
        const mark = Math.min(5.5, ww * 0.28)
        b.rect(
          x + (n.part === 'left' ? -1 : 1) * (ww * 0.5 - mark * 0.5 - 1.6) - mark * 0.5,
          top + (named ? 0.8 : (size - 2) * 0.5),
          mark,
          named ? (size < 15 ? 1 : 1.5) : 2,
          cut,
          0.75,
          named ? (size < 15 ? 0.41 : 0.62) : 0.87
        )
      }
      if (n.conflict && size > 36 && ww > 10) this.text('!', x, top + 9, '#432319', 12, 760)
    }
    if (showPedals) {
      const rate = this.scrubPosition === null && s.phase === 'playing' ? s.rate : 0
      this.marks = pedalMarks(this.pedals, pos, p, rate, this.edge)
      drawPedals(c, this.marks)
    }
    c.restore()
    if (this.scrubPosition === null && prefs.guides && s.done.length > 0 && s.phase === 'waiting') {
      for (const k of s.expected)
        if (this.piano.pending[k]) {
          const x = p.x(k)
          b.rect(x - 8, y - 9, 16, 8, ink, 4)
          b.rect(x - 6, y - 7, 12, 4, white, 2)
        }
    }
    this.piano.draw(this.renderer, b, p, prefs, this.dpr, wall, (x) =>
      this.text('×', x, y + 14, '#291e1a', clamp(unit * 0.6, 14, 20), 770)
    )
    if (!this.showHands && !prefs.digits) return
    const left = this.left.sample(pos, this.piano.pressure, this.piano.pending),
      right = this.right.sample(pos, this.piano.pressure, this.piano.pending)
    coordinateHands(left, right)
    if (this.showHands)
      this.hands.draw(this.renderer, p, left, right, prefs.opacity, prefs.effects && !this.reduced.matches)
    if (prefs.digits) {
      this.markCount = 0
      for (let priority = 0; priority < 3; priority++) {
        this.markers(left, -1, 'left', pos, priority)
        this.markers(right, 1, 'right', pos, priority)
      }
    }
  }
  private markers(hand: HandState, sign: number, side: 'left' | 'right', pos: number, priority: number) {
    if (!hand.visible) return
    const p = this.p,
      c = this.labels
    const rad = clamp(p.unit * 0.485, 11, 16)
    if (priority < 2)
      for (let f = 0; f < 5; f++) {
        const tip = hand.fingers[f],
          n = tip.note
        if (!n || (this.opts.preview !== null && n.lane !== this.opts.preview)) continue
        if (!tip.active && tip.amount < 0.65 && !this.piano.pending[n.pitch]) continue
        if (priority !== Number(!tip.active && !this.piano.pending[n.pitch])) continue
        const center = (tip.x * sign - p.first) * p.unit
        if (center < 0 || center > p.width) continue
        const x = clamp(center, rad + 1.5, p.width - rad - 1.5)
        let y = p.strike + tip.z * p.sy
        let bottom = p.strike + WHITE_DEPTH * p.sy - rad
        if (n.pitch % 12 === 0 && !this.piano.pressure[n.pitch] && !this.piano.pending[n.pitch]) {
          bottom = p.strike + (WHITE_DEPTH - 0.24) * p.sy - 22 - rad
        }
        const near = this.piano.pending[n.pitch] || Math.abs(n.start - pos) < 50
        y = labelY(
          x,
          y,
          p.strike + rad + 2,
          bottom,
          2 * rad + 2.25,
          this.markerX,
          this.markerY,
          this.markCount
        )
        if (!Number.isFinite(y)) continue
        this.markerX[this.markCount] = x
        this.markerY[this.markCount++] = y
        c.beginPath()
        c.arc(x, y, rad, 0, Math.PI * 2)
        c.fillStyle = tip.active ? '#202327' : this.palette.text[side]
        c.fill()
        c.strokeStyle = tip.active ? this.palette.text[side] : '#292d30'
        c.lineWidth = near ? 2 : 1.35
        c.stroke()
        this.text(
          marks[f + 1],
          x,
          y,
          tip.active ? this.palette.text[side] : '#202327',
          Math.round(rad * 1.35),
          760
        )
      }
    if (priority === 2 && hand.hint && this.prefs.guides) {
      const n = hand.hint
      const center = p.x(n.pitch)
      if (center < 0 || center > p.width) return
      const x = clamp(center, rad + 1.5, p.width - rad - 1.5)
      const y = labelY(
        x,
        p.strike + rad + 6,
        p.strike + rad + 2,
        p.strike + WHITE_DEPTH * p.sy - rad - 22,
        2 * rad + 2.25,
        this.markerX,
        this.markerY,
        this.markCount
      )
      if (!Number.isFinite(y)) return
      this.markerX[this.markCount] = x
      this.markerY[this.markCount++] = y
      c.beginPath()
      c.arc(x, y, rad, 0, Math.PI * 2)
      c.fillStyle = '#242529'
      c.fill()
      c.strokeStyle = this.palette.text[side]
      c.lineWidth = 2
      c.stroke()
      this.text(marks[n.finger], x, y, this.palette.text[side], Math.round(rad * 1.35), 720)
    }
  }
  private captionFor(n: Note) {
    return this.metrics(n.pitch, this.prefs.showSheet ? this.song.bars[n.bar].fifths : undefined)
  }
  private strip = (i: number) => {
    const n = this.song.notes[i]
    return stripWidth(n.pitch, this.p.unit, this.clearance[i])
  }
  pedalHint(x: number, y: number) {
    return pedalHint(this.marks, x, y)
  }
  // Place the count once per entrance. Prefer a nearby gap to covering a note.
  countOffset(y: number, radius: number) {
    const p = this.p
    const obstacles = []
    for (let i = this.startIdx; i < this.endIdx; i++) {
      const n = this.song.notes[i]
      if (n.part === 'off') continue
      const top = p.strike - (n.end - this.pos) * this.msToPx
      const bottom = p.strike - (n.start - this.pos) * this.msToPx
      if (bottom < y - radius || top > y + radius) continue
      obstacles.push({ x: p.x(n.pitch) - p.width / 2, clearance: radius + this.strip(i) / 2 + 8 })
    }
    for (let distance = 0; distance <= p.width * 0.15; distance += 8) {
      for (const dx of [distance, -distance]) {
        if (obstacles.every((n) => Math.abs(dx - n.x) >= n.clearance)) return dx
      }
    }
    return 0
  }
  hit(x: number, y: number): Note | undefined {
    const p = this.p
    if (y >= p.strike) return
    const time = this.pos + (p.strike - y) / this.msToPx
    for (let i = this.endIdx - 1; i >= this.startIdx; i--) {
      const n = this.song.notes[i],
        k = n.pitch
      if (
        n.part !== 'off' &&
        time >= n.start - 18 &&
        time <= n.end + 18 &&
        Math.abs(p.x(k) - x) < this.strip(i) * 0.5
      )
        return n
    }
  }
  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.resizeObserver.disconnect()
    window.removeEventListener('resize', this.wake)
    document.removeEventListener('visibilitychange', this.wake)
    this.hands.dispose()
    this.batch.dispose()
    this.piano.dispose()
    this.renderer.dispose()
  }
}
