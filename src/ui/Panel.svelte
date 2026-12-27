<script lang="ts">
  import { t } from '../i18n.svelte'
  import { X } from '@lucide/svelte'
  import { onMount, getContext, untrack } from 'svelte'
  import type { Snippet } from 'svelte'
  import { panelState, type PanelState } from './panel-state'
  import { clamp } from '../scene/geometry'
  let {
    title,
    children,
    close,
    anchor = null,
    trigger = null,
    width = 440,
    point,
  }: {
    title: string
    children: Snippet
    close: () => void
    anchor?: HTMLElement | null
    trigger?: HTMLElement | null
    width?: number
    point?: { x: number; y: number }
  } = $props()
  const host = getContext<PanelState>(panelState)
  let dialog!: HTMLDialogElement
  let mounted = $state(false)
  let previous: Element | null = null
  let turn = 0
  function position() {
    if (!dialog) return
    if (anchor || point) {
      const rect = anchor?.getBoundingClientRect()
      const left = point ? point.x + 12 : rect!.left + rect!.width / 2 - dialog.offsetWidth / 2
      const top = point ? point.y - dialog.offsetHeight - 16 : rect!.bottom + 10
      dialog.style.margin = '0'
      const x = clamp(left, 12, innerWidth - dialog.offsetWidth - 12),
        y = clamp(top, 12, innerHeight - dialog.offsetHeight - 12)
      dialog.style.left = x + 'px'
      dialog.style.top = y + 'px'
      const ox = clamp((point ? point.x : rect!.left + rect!.width / 2) - x, 0, dialog.offsetWidth)
      dialog.style.transformOrigin = ox + 'px ' + (point ? '100%' : '0')
    }
  }
  function closeOutside(e: PointerEvent) {
    const b = dialog.getBoundingClientRect()
    if (
      e.target === dialog &&
      (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
    )
      close()
  }
  function outside(e: PointerEvent) {
    if (!host.visible || !(anchor || point) || !(e.target instanceof Node)) return
    if (!dialog.contains(e.target) && !anchor?.contains(e.target)) close()
  }
  function escape(e: KeyboardEvent) {
    if (e.key === 'Escape' && host.visible) {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }
  function present() {
    ++turn
    dialog.inert = false
    if (!dialog.open) {
      if (anchor || point) dialog.show()
      else dialog.showModal()
    }
    position()
    const preferred = dialog.querySelector<HTMLElement>('[data-start]')
    preferred?.focus({ preventScroll: true })
    if (preferred instanceof HTMLInputElement && preferred.type === 'number') preferred.select()
  }
  function dismiss() {
    const current = ++turn
    const active = document.activeElement
    const restore = active === document.body || dialog.contains(active)
    dialog.close()
    dialog.inert = true
    const target = trigger ?? anchor ?? previous
    if (restore && target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true })
    const animations = dialog.getAnimations().map((anim) => anim.finished)
    void Promise.allSettled(animations).then(() => {
      if (mounted && turn === current && !host.visible) host.finish()
    })
  }
  $effect(() => {
    if (!mounted) return
    if (host.visible) untrack(present)
    else untrack(dismiss)
  })
  onMount(() => {
    previous = document.activeElement
    mounted = true
    const obs = new ResizeObserver(position)
    obs.observe(dialog)
    window.addEventListener('resize', position)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      ++turn
      obs.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
      dialog?.close()
    }
  })
</script>

<dialog
  bind:this={dialog}
  style:width={width + 'px'}
  class={{ floating: !!anchor || !!point, leaving: !host.visible }}
  onpointerdown={closeOutside}
  oncancel={(e) => {
    e.preventDefault()
    close()
  }}
  aria-labelledby="dialog-title"
>
  <div class="top">
    <h2 id="dialog-title">{title}</h2>
    <button class="icon" title={t('close')} aria-label={t('close')} onclick={close}><X size={20} /></button>
  </div>
  <div class="body">{@render children()}</div>
</dialog>

<style>
  dialog {
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 24px);
    padding: 0;
    border: none;
    background: var(--surface);
    color: var(--text);
    border-radius: 16px;
    box-shadow: 0 12px 64px #090a0d82;
    overflow: hidden;
  }
  dialog {
    position: fixed;
    z-index: 10;
    flex-direction: column;
    opacity: 0;
    transform: scale(0.97);
    transition:
      opacity 150ms var(--out),
      transform 200ms var(--out);
  }
  dialog[open],
  dialog.leaving {
    display: flex;
  }
  dialog[open] {
    opacity: 1;
    transform: none;
    transition-duration: 200ms, 240ms;
  }
  dialog.leaving {
    pointer-events: none;
  }
  dialog::backdrop {
    background: #090a0da1;
  }
  dialog.floating {
    border-radius: 12px;
    transition-duration: 125ms;
  }
  dialog.floating[open] {
    transition-duration: 180ms;
  }
  @starting-style {
    dialog[open] {
      opacity: 0;
      transform: scale(0.97);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    dialog,
    dialog[open],
    dialog.floating,
    dialog.floating[open] {
      transform: none;
      transition: opacity 125ms var(--out);
    }
    @starting-style {
      dialog[open] {
        transform: none;
      }
    }
  }
  :global(html[data-keyboard]) dialog {
    transition: none;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
    justify-content: space-between;
    padding: 18px 20px 12px 24px;
    flex-shrink: 0;
  }
  .top button {
    color: var(--muted);
  }
  h2 {
    font-size: var(--title);
    line-height: 1.3;
    font-weight: 650;
    letter-spacing: -0.02em;
    overflow-wrap: anywhere;
  }
  .body {
    padding: 0 24px 24px;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .floating .top {
    padding: 12px 12px 8px 20px;
  }
  .floating h2 {
    font-size: 17px;
  }
  .floating .body {
    padding: 0 20px 20px;
  }
</style>
