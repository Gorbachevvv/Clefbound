import * as T from 'three'
import { Batch, rgb } from './batch'
import { HandPlan, coordinateHands, WHITE_DEPTH, BLACK_DEPTH } from './plan'
import type { HandState } from './plan'
import { caption, columnSpace, pitchMetrics, stripWidth } from './captions'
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
  noteName,
} from './geometry'
import type { View } from './geometry'
import type { Note, Part, Prefs, Practice, Song, Snapshot } from '../types'
import { upper } from '../types'
import type { Sync } from '../bridge'

const noteAt = (n: Note) => n.start
const beatAt = (n: { at: number }) => n.at
const tailColor = rgb('#a4aaa9'),
  smoke = rgb('#91979f'),
  ink = rgb('#101114'),
  cut = rgb('#283039')
const barColor = rgb('#515358'),
  grid = rgb('#323437'),
  cream = rgb('#d5cfc4'),
  white = rgb('#ffffff')
const marks = ['', '1', '2', '3', '4', '5']
function palette() {
  const style = getComputedStyle(document.documentElement)
  const color = (key: string) => style.getPropertyValue('--' + key).trim()
  const left = color('left'),
    right = color('right'),
    ivory = color('ivory')
  return {
    field: color('field'),
    ivory: rgb(ivory),
    ebony: rgb(color('ebony')),
    parts: { left: rgb(left), right: rgb(right), auto: smoke, off: smoke, back: smoke },
    alert: rgb(color('error')),
    hall: rgb('#212326'),
    text: { left, right, auto: ivory, off: ivory, back: ivory },
  }
}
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

// A cached strip in the keybed pass. The HUD is above the hands and is
// reserved for feedback, fingering and score captions.
class OctaveLabels {
  private canvas = document.createElement('canvas')
  private map = new T.CanvasTexture(this.canvas)
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2)
  private quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.MeshBasicMaterial({ map: this.map, transparent: true, depthTest: false, depthWrite: false })
  )
  private cached = ''

  constructor() {
    this.camera.position.z = 1
    this.map.colorSpace = T.SRGBColorSpace
    this.map.generateMipmaps = false
    this.map.minFilter = T.LinearFilter
  }
  invalidate() {
    this.cached = ''
  }
  draw(renderer: T.WebGLRenderer, p: ReturnType<typeof projection>, names: Prefs['noteNames'], dpr: number) {
    const { width, height, first, unit } = p
    const key = [width, first, unit, names, dpr].join('/')
    const strip = 22
    if (key !== this.cached) {
      this.canvas.width = Math.floor(width * dpr)
      this.canvas.height = Math.round(strip * dpr)
      const ctx = this.canvas.getContext('2d')!
      ctx.scale(this.canvas.width / width, this.canvas.height / strip)
      ctx.fillStyle = '#55585c'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const size = clamp(Math.floor(unit * (names === 'letters' ? 0.52 : 0.43)), 10, 14)
      ctx.font = '610 ' + size + 'px Inter, sans-serif'
      for (let k = 24; k <= 108; k += 12)
        ctx.fillText(noteName(k, names), p.x(k), strip / 2, unit - 3)
      this.map.needsUpdate = true
      this.cached = key
    }
    renderer.setViewport(0, p.inset + 0.24 * p.sy, width, strip)
    renderer.render(this.quad, this.camera)
    renderer.setViewport(0, 0, width, height)
  }
  dispose() {
    this.map.dispose()
    this.quad.geometry.dispose()
    this.quad.material.dispose()
  }
}

export class Roll {
  private octaves = new OctaveLabels()
  private renderer: T.WebGLRenderer
  private labels: CanvasRenderingContext2D
  private batch = new Batch()
  readonly hands = new Hands()
  private p = projection(1280, 612, fullView())
  private palette = palette()
  private left: HandPlan
  private right: HandPlan
  private joins: Link[]
  private ends: Float64Array
  private clearance: Float32Array
  private metrics: ReturnType<typeof pitchMetrics>
  private needSize = true
  private pressure = new Float32Array(128)
  private pending = new Uint8Array(128)
  private colors: Part[] = Array(128).fill('auto')
  private liveStart = new Float64Array(128).fill(-1e9)
  private liveEnd = new Float64Array(128).fill(-1e9)
  private live = new Uint8Array(128)
  private flashes = new Float64Array(128).fill(-1e9)
  private error = new Float64Array(128).fill(-1e9)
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
    this.renderer = new T.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    })
    this.renderer.autoClear = false
    this.labels = this.hud.getContext('2d', { alpha: true })!
    this.left = new HandPlan(song, 'left')
    this.right = new HandPlan(song, 'right')
    this.joins = links(song)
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
      .catch(() => this.problem('Не удалось загрузить модель кистей. Проверьте установку приложения.'))
    void document.fonts.ready.then(() => {
      if (this.disposed) return
      this.octaves.invalidate()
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
  update(state: Snapshot, prefs: Prefs, opts: Practice) {
    const changed = state.pass !== this.state.pass
    if (prefs.hands !== this.prefs.hands) this.needSize = true
    if (prefs.noteNames !== this.prefs.noteNames) this.metrics = pitchMetrics(this.labels, prefs.noteNames)
    this.prefs = prefs
    this.opts = opts
    if (changed) {
      this.liveStart.fill(-1e9)
      this.liveEnd.fill(-1e9)
      this.flashes.fill(-1e9)
      this.error.fill(-1e9)
      this.live.fill(0)
    }
    const fb = state.feedback
    let transitioning = false
    for (let i = 21; i <= 108; i++) {
      const held = state.held.includes(i)
      if (held && !this.live[i]) {
        this.liveStart[i] = fb?.pitch === i ? fb.wall : state.wall
        transitioning = true
      }
      if (!held && this.live[i]) {
        this.liveEnd[i] = state.wall
        transitioning = true
      }
      this.live[i] = Number(held)
    }
    if (transitioning) this.until = Math.max(this.until, performance.now() + 105)
    if (fb && fb.wall > this.lastFeedback) {
      this.lastFeedback = fb.wall
      if (fb.grade === 'extra') this.error[fb.pitch] = fb.wall
      else this.flashes[fb.pitch] = fb.wall
      this.until = Math.max(this.until, performance.now() + 360)
    }
    this.state = state
    this.refresh()
  }
  replan() {
    this.left = new HandPlan(this.song, 'left')
    this.right = new HandPlan(this.song, 'right')
    this.joins = links(this.song)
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
    this.p = projection(w, h, this.v, this.prefs.hands)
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
    this.hands.resize(this.p, dpr)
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
    this.pressure.fill(0)
    this.pending.fill(0)
    this.colors.fill('auto')
    const waiting =
      this.scrubPosition === null && opts.mode === 'study' && s.group !== null && Math.abs(s.group - pos) < 36
    const counting = this.scrubPosition === null && s.rate > 0 && wall + this.prefs.visualOffset < s.epoch
    if (waiting) for (const k of s.expected) if (!s.done.includes(k)) this.pending[k] = 1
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
            !this.live[k] &&
            wall - this.flashes[k] > 100))
      if (hover || (counting && Math.abs(pos - n.start) < 27)) this.pending[k] = 1
      if (this.pending[k]) {
        this.colors[k] = n.part
        continue
      }
      const release = (n.part === 'left' ? this.left : this.right).releases[n.id] || n.end
      let push = travel(n.start, release, pos)
      if ((s.phase === 'paused' || this.scrubPosition !== null) && pos === n.start && opts.mode === 'show')
        push = 1
      if (student) {
        this.colors[k] = n.part
        push = waiting && s.done.includes(k) ? 1 : 0
      }
      if (push > this.pressure[k]) {
        this.colors[k] = n.part
        this.pressure[k] = push
      }
    }
    for (let k = 21; k <= 108; k++) {
      const live = this.live[k]
        ? Math.max(0.45, ease((wall - this.liveStart[k]) / 23))
        : 1 - ease((wall - this.liveEnd[k]) / 61)
      const hit = 0.75 * (1 - ease((wall - this.flashes[k] - 65) / 50))
      this.pressure[k] = Math.max(this.pressure[k], live, hit)
      if (s.done.includes(k) && waiting) this.pressure[k] = 1
    }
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
        this.pending[k] &&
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
    c.restore()
    if (this.scrubPosition === null && prefs.guides && s.done.length > 0 && s.phase === 'waiting') {
      for (const k of s.expected)
        if (this.pending[k]) {
          const x = p.x(k)
          b.rect(x - 8, y - 9, 16, 8, ink, 4)
          b.rect(x - 6, y - 7, 12, 4, white, 2)
        }
    }
    b.rect(0, y, w, p.board, colors.hall)
    const L = WHITE_DEPTH * p.sy
    b.rect(0, y + L, w, 9, ink)
    for (let i = 0; i < keyboard.length; i++) {
      const key = keyboard[i],
        k = key.pitch,
        x = p.x(k),
        black = key.black
      if (x < -unit || x > w + unit) continue
      const press = this.pressure[k]
      const wrong = wall - this.error[k] < 275
      const part = this.colors[k]
      const tint = wrong ? colors.alert : colors.parts[part]
      const ww = unit * key.w - (black ? 0 : 1.22)
      const depth = (black ? BLACK_DEPTH : WHITE_DEPTH) * p.sy
      const travel = press * (black ? 0.134 : 0.187) * p.sy
      const left = x - ww / 2,
        edge = (black ? 0.29 : 0.24) * p.sy
      if (black) b.rect(left + 0.6, y, ww + 1.9, depth + 1, ink, 3, 0.4)
      b.rect(left, y, ww, depth, black ? ink : cream, black ? 3 : 2)
      b.rect(
        left,
        y,
        ww,
        depth - edge + travel,
        black ? colors.ebony : colors.ivory,
        black ? 3 : 2,
        1,
        0,
        black ? 2 : 1
      )
      if (press > 0.005 || wrong) {
        b.rect(left, y, ww, depth - edge + travel, tint, 2, wrong ? 0.97 : Math.min(1, 0.24 + press * 0.68))
        if (black) b.rect(left, y, ww, depth - edge + travel, ink, 2, 0.61, 1.3)
        if (prefs.effects) b.rect(left - 1, y - 2, ww + 2, 3, white, 1.5, 0.4 * press)
      }
      if (this.pending[k]) {
        const hintWidth = black ? ww - 2 : ww * 0.72
        const a = black ? y + 2 : y + BLACK_DEPTH * p.sy + 4
        const outline = part === 'left' ? rgbLeft : rgbRight
        b.rect(x - hintWidth / 2, a, hintWidth, depth - edge - (a - y) - 3, black ? tint : outline, 4, 1, 2.6)
        b.rect(x - unit * 0.39, y - 4, unit * 0.78, 4, tint, 1.5)
      }
      if (wrong) this.text('×', x, y + 14, '#291e1a', clamp(unit * 0.6, 14, 20), 770)
    }
    b.draw(this.renderer, w, h)
    this.octaves.draw(this.renderer, p, prefs.noteNames, this.dpr)
    const left = this.left.sample(pos, this.pressure, this.pending),
      right = this.right.sample(pos, this.pressure, this.pending)
    coordinateHands(left, right)
    if (prefs.hands)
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
        if (!tip.active && tip.amount < 0.65 && !this.pending[n.pitch]) continue
        if (priority !== Number(!tip.active && !this.pending[n.pitch])) continue
        const center = (tip.x * sign - p.first) * p.unit
        if (center < 0 || center > p.width) continue
        const x = clamp(center, rad + 1.5, p.width - rad - 1.5)
        let y = p.strike + tip.z * p.sy
        let bottom = p.strike + WHITE_DEPTH * p.sy - rad
        if (n.pitch % 12 === 0 && !this.pressure[n.pitch] && !this.pending[n.pitch]) {
          bottom = p.strike + (WHITE_DEPTH - 0.24) * p.sy - 22 - rad
        }
        const near = this.pending[n.pitch] || Math.abs(n.start - pos) < 50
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
    return stripWidth(n.pitch, this.p.unit, this.clearance[i], this.captionFor(n).em)
  }
  hit(x: number, y: number): Note | undefined {
    const p = this.p
    if (y > p.height - p.inset) return
    if (y >= p.strike) {
      const black = y < p.strike + BLACK_DEPTH * p.sy
      const q = x / p.unit + p.first
      const key =
        keyboard.find((k) => k.black && black && Math.abs(k.x - q) <= k.w / 2) ??
        keyboard.find((k) => !k.black && Math.abs(k.x - q) <= 0.5)
      for (let i = this.startIdx; i < this.endIdx; i++) {
        const n = this.song.notes[i]
        if (n.pitch === key?.pitch && n.end >= this.pos && n.part !== 'off') return n
      }
      return
    }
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
    this.octaves.dispose()
    this.renderer.dispose()
  }
}
const rgbLeft = rgb('#476653'),
  rgbRight = rgb('#385a7b')
