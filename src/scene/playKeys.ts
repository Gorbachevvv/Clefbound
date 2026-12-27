import { keyAt, type Projection } from './geometry'

// Keep capture across the entire gesture, including the space under the keys.
// The engine receives a set so two touches on one key need two releases.
export function playKeys(
  node: HTMLCanvasElement,
  range: () => Projection | undefined,
  send: (keys: number[]) => void
) {
  const pointers = new Map<number, number | undefined>()
  const stop = new AbortController()
  const { signal } = stop
  let suppressClick = false
  function pitch(e: PointerEvent) {
    const p = range()
    if (!p) return
    const box = node.getBoundingClientRect()
    return keyAt(p, e.clientX - box.left, e.clientY - box.top)
  }
  function publish() {
    send([...new Set(pointers.values())].filter((k) => k !== undefined))
  }
  function up(e: PointerEvent) {
    if (pointers.delete(e.pointerId)) publish()
  }
  function release() {
    if (!pointers.size) return
    for (const id of pointers.keys()) if (node.hasPointerCapture(id)) node.releasePointerCapture(id)
    pointers.clear()
    publish()
  }
  node.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return
      const k = pitch(e)
      suppressClick = k !== undefined
      if (k === undefined) return
      e.preventDefault()
      node.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, k)
      publish()
    },
    { signal }
  )
  node.addEventListener(
    'pointermove',
    (e) => {
      if (!pointers.has(e.pointerId)) return
      if (!(e.buttons & 1)) return up(e)
      const k = pitch(e)
      if (k === pointers.get(e.pointerId)) return
      pointers.set(e.pointerId, k)
      publish()
    },
    { signal }
  )
  node.addEventListener('pointerup', up, { signal })
  node.addEventListener('pointercancel', up, { signal })
  node.addEventListener('lostpointercapture', up, { signal })
  node.addEventListener(
    'click',
    (e) => {
      if (suppressClick && e.detail) {
        e.stopImmediatePropagation()
        suppressClick = false
      }
    },
    { signal, capture: true }
  )
  window.addEventListener('blur', release, { signal })
  window.addEventListener('pagehide', release, { signal })
  document.addEventListener('visibilitychange', release, { signal })
  return {
    release,
    destroy() {
      stop.abort()
      release()
    },
  }
}
