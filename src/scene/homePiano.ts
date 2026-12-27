import { Batch } from './batch'
import { fullView, projection } from './geometry'
import { Piano, pianoRenderer } from './piano'
import type { Prefs } from '../types'

// The same keybed pass as the lesson, cropped to just the keyboard.
// No continuous animation loop on the home screen.
export function homePiano(canvas: HTMLCanvasElement) {
  const renderer = pianoRenderer(canvas)
  const batch = new Batch()
  const piano = new Piano()
  let prefs: Pick<Prefs, 'hands' | 'noteNames' | 'effects'>
  let frame = 0,
    until = 0,
    disposed = false
  let range: ReturnType<typeof projection> | undefined

  function resize() {
    if (!prefs) return
    const width = Math.max(1, canvas.clientWidth)
    const barHeight = width >= 1500 ? 114 : width <= 960 ? 106 : 110
    const p = projection(width, Math.max(1, window.innerHeight - barHeight), fullView(), prefs.hands)
    const height = Math.ceil(p.board)
    range = { ...p, height, strike: height - p.board }
    canvas.style.height = height + 'px'
    renderer.setDrawingBufferSize(width, height, window.devicePixelRatio || 1)
    refresh()
  }
  function draw(now: number) {
    frame = 0
    if (!range) return
    renderer.clear()
    piano.pressure.fill(0)
    piano.applyLive(now)
    piano.draw(renderer, batch, range, prefs, renderer.getPixelRatio(), now)
    if (now < until) refresh()
  }
  function refresh() {
    if (!frame && !disposed) frame = requestAnimationFrame(draw)
  }
  window.addEventListener('resize', resize)
  void document.fonts.ready.then(() => {
    if (disposed) return
    piano.octaves.invalidate()
    refresh()
  })
  return {
    get range() {
      return range
    },
    update(keys: number[], settings: typeof prefs) {
      const changed = !prefs || prefs.hands !== settings.hands
      prefs = settings
      if (changed) resize()
      const now = performance.now()
      if (piano.update(keys, now)) until = now + 135
      refresh()
    },
    dispose() {
      disposed = true
      window.removeEventListener('resize', resize)
      cancelAnimationFrame(frame)
      piano.dispose()
      batch.dispose()
      renderer.dispose()
    },
  }
}
