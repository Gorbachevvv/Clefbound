import { language } from '../i18n.svelte'
import * as T from 'three'
import { Batch, rgb } from './batch'
import { WHITE_DEPTH, BLACK_DEPTH } from './dimensions'
import { clamp, ease, keyboard, noteName, projection, type Projection } from './geometry'
import type { Part, Prefs, Snapshot } from '../types'

const smoke = rgb('#91979f')
export const ink = rgb('#101114'),
  cream = rgb('#d5cfc4'),
  white = rgb('#ffffff')
const rgbLeft = rgb('#476653'),
  rgbRight = rgb('#385a7b')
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
    const key = [width, first, unit, names, dpr, language()].join('/')
    const strip = 22
    if (key !== this.cached) {
      const pixels = Math.floor(width * dpr)
      const rows = Math.round(strip * dpr)
      // WebGL allocates immutable texture storage on the first upload.
      // A sub-image update after a resize can leave the old octave labels.
      if (this.canvas.width !== pixels || this.canvas.height !== rows) this.map.dispose()
      this.canvas.width = pixels
      this.canvas.height = rows
      const ctx = this.canvas.getContext('2d')!
      ctx.scale(this.canvas.width / width, this.canvas.height / strip)
      ctx.fillStyle = '#55585c'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const size = clamp(Math.floor(unit * (names === 'letters' ? 0.52 : 0.43)), 10, 14)
      ctx.font = '610 ' + size + 'px Inter, sans-serif'
      for (let k = 24; k <= 108; k += 12) ctx.fillText(noteName(k, names), p.x(k), strip / 2, unit - 3)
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

export function pianoRenderer(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  })
  renderer.autoClear = false
  return renderer
}

export class Piano {
  readonly palette = palette()
  readonly octaves = new OctaveLabels()
  readonly pressure = new Float32Array(128)
  readonly pending = new Uint8Array(128)
  readonly colors: Part[] = Array(128).fill('auto')
  readonly liveStart = new Float64Array(128).fill(-1e9)
  readonly liveEnd = new Float64Array(128).fill(-1e9)
  readonly live = new Uint8Array(128)
  readonly flashes = new Float64Array(128).fill(-1e9)
  readonly error = new Float64Array(128).fill(-1e9)

  reset() {
    this.liveStart.fill(-1e9)
    this.liveEnd.fill(-1e9)
    this.flashes.fill(-1e9)
    this.error.fill(-1e9)
    this.live.fill(0)
  }
  update(heldKeys: number[], wall: number, fb?: Snapshot['feedback']) {
    let transitioning = false
    for (let i = 21; i <= 108; i++) {
      const held = heldKeys.includes(i)
      if (held && !this.live[i]) {
        this.liveStart[i] = fb?.pitch === i ? fb.wall : wall
        this.flashes[i] = this.liveStart[i]
        transitioning = true
      }
      if (!held && this.live[i]) {
        this.liveEnd[i] = wall
        transitioning = true
      }
      this.live[i] = Number(held)
    }

    return transitioning
  }
  applyLive(wall: number) {
    for (let k = 21; k <= 108; k++) {
      const live = this.live[k]
        ? Math.max(0.45, ease((wall - this.liveStart[k]) / 23))
        : 1 - ease((wall - this.liveEnd[k]) / 61)
      const hit = 0.75 * (1 - ease((wall - this.flashes[k] - 65) / 50))
      this.pressure[k] = Math.max(this.pressure[k], live, hit)

      if (this.colors[k] === 'auto' && (live > 0 || hit > 0)) this.colors[k] = 'right'
    }
  }
  draw(
    renderer: T.WebGLRenderer,
    b: Batch,
    p: Projection,
    prefs: Pick<Prefs, 'noteNames' | 'effects'>,
    dpr: number,
    wall: number,
    markError?: (x: number) => void
  ) {
    const { width: w, height: h, strike: y, unit } = p
    const colors = this.palette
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
      if (wrong) markError?.(x)
    }
    b.draw(renderer, w, h)
    this.octaves.draw(renderer, p, prefs.noteNames, dpr)
  }
  dispose() {
    this.octaves.dispose()
  }
}
