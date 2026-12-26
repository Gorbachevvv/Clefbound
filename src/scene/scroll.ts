import { clamp, LOOK_AHEAD } from './geometry'

// Coordinates are logical pixels, the same units as projection.strike.
// Pulling a note down moves its start time towards the keyboard.
export function pull(position: number, pixels: number, strike: number, duration: number, fine: boolean) {
  return clamp(position + ((pixels * LOOK_AHEAD) / Math.max(1, strike)) * (fine ? 0.2 : 1), 0, duration)
}

export function wheelPixels(delta: number, mode: number, strike: number) {
  const scale = mode === 1 ? 32 : mode === 2 ? strike : 1
  return clamp(-delta * scale, -strike, strike)
}

interface Options {
  bounds: () => { strike: number; duration: number } | undefined
  position: () => number
  preview: (pos: number) => void
  finish: (revert: boolean, pause: boolean) => void
  dragging: (moving: boolean) => void
}

export function scrollField(node: HTMLCanvasElement, options: Options) {
  let drag: { pointer: number; x: number; start: number; last: number; moving: boolean } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let consumed = false
  const stop = new AbortController()
  const signal = stop.signal
  function inside(e: MouseEvent) {
    const bounds = options.bounds()
    if (!bounds) return
    const y = e.clientY - node.getBoundingClientRect().top
    if (y >= 0 && y < bounds.strike) return bounds
  }
  function finish(revert = false, pause = false) {
    const changed = !!drag?.moving || timer !== undefined
    const pointer = drag?.pointer
    drag = undefined
    clearTimeout(timer)
    timer = undefined
    if (pointer !== undefined && node.hasPointerCapture(pointer)) node.releasePointerCapture(pointer)
    options.dragging(false)
    if (changed) options.finish(revert, pause)
    return changed
  }
  node.addEventListener(
    'wheel',
    (e) => {
      if (drag || e.ctrlKey || e.altKey || e.metaKey) return
      const bounds = inside(e)
      if (!bounds) return
      const delta = e.deltaY || (e.shiftKey ? e.deltaX : 0)
      if (!delta) return
      e.preventDefault()
      const { strike, duration } = bounds
      const prev = options.position()
      const next = pull(prev, wheelPixels(delta, e.deltaMode, strike), strike, duration, e.shiftKey)
      if (next === prev && timer === undefined) return
      options.preview(next)
      clearTimeout(timer)
      timer = setTimeout(() => finish(), 165)
    },
    { signal, passive: false }
  )
  node.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || !e.isPrimary || drag) return
      consumed = false
      if (!inside(e)) return
      // A drag can immediately continue a wheel gesture, without a second play/pause.
      clearTimeout(timer)
      drag = { pointer: e.pointerId, x: e.clientX, start: e.clientY, last: e.clientY, moving: false }
      node.setPointerCapture(e.pointerId)
    },
    { signal }
  )
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return
    const bounds = options.bounds()
    if (!bounds) {
      finish(false, true)
      return
    }
    if (!drag.moving) {
      if (Math.abs(e.clientX - drag.x) >= 5) consumed = true
      if (Math.abs(e.clientY - drag.start) < 5) return
      clearTimeout(timer)
      timer = undefined
      consumed = drag.moving = true
      options.dragging(true)
    }
    const distance = e.clientY - drag.last
    drag.last = e.clientY
    if (distance)
      options.preview(pull(options.position(), distance, bounds.strike, bounds.duration, e.shiftKey))
  }
  node.addEventListener('pointermove', move, { signal })
  node.addEventListener(
    'pointerup',
    (e) => {
      if (!drag || drag.pointer !== e.pointerId) return
      move(e)
      finish()
    },
    { signal }
  )
  function cancel(e: PointerEvent) {
    if (drag?.pointer === e.pointerId) finish(true, true)
  }
  node.addEventListener('pointercancel', cancel, { signal })
  node.addEventListener('lostpointercapture', cancel, { signal })
  node.addEventListener(
    'click',
    (e) => {
      if (consumed && e.detail) {
        consumed = false
        e.stopImmediatePropagation()
        e.preventDefault()
      }
    },
    { signal, capture: true }
  )
  window.addEventListener('blur', () => finish(false, true), { signal })
  return {
    finish,
    destroy: () => {
      clearTimeout(timer)
      stop.abort()
    },
  }
}
