<script lang="ts">
  import { t, shortcut } from '../i18n.svelte'
  import { ZoomIn, RotateCcw, ArrowRight, Repeat2, Music } from '@lucide/svelte'
  import type { Snippet } from 'svelte'
  import type { Practice, Song, Snapshot } from '../types'
  import { active, barAt, clockText, preciseTime, upper } from '../types'
  import { selectedBars } from '../lesson'
  import { clamp } from '../scene/geometry'
  let {
    song,
    opts,
    snap,
    seek,
    configure,
    panel,
    showSheet,
    toggleSheet,
    startStage,
    children,
    scrub,
    scrubbing,
  }: {
    children: Snippet
    scrubbing: boolean
    scrub: (pos: number | null, commit: boolean) => void
    song: Song
    opts: Practice
    snap: Snapshot
    seek: (p: number, keep: boolean) => void
    configure: (data: Partial<Practice>) => void
    panel: (n: string, elem: HTMLElement) => void
    showSheet: boolean
    toggleSheet: () => void
    startStage: (n: number) => void
  } = $props()
  let rail!: HTMLDivElement, head!: HTMLDivElement
  let railBounds = $state<DOMRectReadOnly>()
  const width = $derived(railBounds?.width ?? 800)
  let drag = $state<'a' | 'b' | 'pos' | null>(null),
    preview = $state(0)
  let pointer = -1
  let lastPosition = 0
  const bar = $derived(barAt(song, snap.phase === 'ended' ? Math.max(0, snap.pos - 0.01) : snap.pos) + 1)
  const digits = $derived(String(song.bars.length).length)
  const a = $derived(drag === 'a' ? preview : opts.a),
    b = $derived(drag === 'b' ? preview : opts.b)
  const ticks = $derived.by(() => {
    const labels = []
    const stride = Math.max(1, Math.ceil((song.bars.length * 48) / width))
    let previous = -Infinity
    for (let i = 0; i < song.bars.length; i += stride) {
      const x = (width * song.bars[i].start) / song.duration
      if (x - previous < 42) continue
      labels.push({ left: (100 * song.bars[i].start) / song.duration, text: i + 1 })
      previous = x
    }
    return labels
  })
  export function update(pos: number) {
    lastPosition = pos
    if (head && drag !== 'pos')
      head.style.transform = 'translate3d(' + (width * pos) / song.duration + 'px,0,0)'
  }
  $effect(() => {
    if (width > 0 && head) update(lastPosition)
  })
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== pointer) return
    const box = rail.getBoundingClientRect()
    let p = clamp((e.clientX - box.left) / box.width, 0, 1) * song.duration
    if (drag !== 'pos' && !e.shiftKey) {
      const idx = upper(song.beats, p, (t) => t.at)
      const before = song.beats[idx - 1]?.at ?? 0,
        after = song.beats[idx]?.at ?? song.duration
      const snap = p - before < after - p ? before : after
      if ((Math.abs(snap - p) * width) / song.duration < 9) p = snap
    }
    const min = Math.min(20, song.duration)
    preview =
      drag === 'a' ? clamp(p, 0, opts.b - min) : drag === 'b' ? clamp(p, opts.a + min, song.duration) : p
    if (drag === 'pos') {
      head.style.transform = 'translate3d(' + (width * preview) / song.duration + 'px,0,0)'
      scrub(preview, false)
    }
  }
  function begin(e: PointerEvent, what: 'a' | 'b' | 'pos') {
    if (e.button !== 0 || drag) return
    e.stopPropagation()
    drag = what
    pointer = e.pointerId
    rail.setPointerCapture(pointer)
    if (what === 'pos') move(e)
    else preview = opts[what]
  }
  function commit(e: PointerEvent) {
    if (!drag || e.pointerId !== pointer) return
    if (drag === 'pos') scrub(preview, true)
    else if (drag) configure({ [drag]: preview })
    pointer = -1
    drag = null
  }
  export function cancelPreview() {
    if (!drag) return false
    if (drag === 'pos') scrub(null, true)
    const id = pointer
    pointer = -1
    drag = null
    if (rail.hasPointerCapture(id)) rail.releasePointerCapture(id)
    update(lastPosition)
    return true
  }
  function cancel(e: PointerEvent) {
    if (e.pointerId === pointer) cancelPreview()
  }
  function moveKey(e: KeyboardEvent, key: 'a' | 'b' | 'pos') {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.code)) return
    e.preventDefault()
    e.stopPropagation()
    const pos = key === 'pos' ? snap.pos : opts[key]
    const i = upper(song.beats, pos + 0.01, (t) => t.at)
    const prev = upper(song.beats, pos - 0.01, (t) => t.at) - 1
    const next =
      e.code === 'Home'
        ? 0
        : e.code === 'End'
          ? song.duration
          : e.code === 'ArrowRight'
            ? (song.beats[i]?.at ?? song.duration)
            : (song.beats[prev]?.at ?? 0)
    if (key === 'pos') seek(next, active(snap))
    else configure({ [key]: key === 'a' ? Math.min(opts.b - 20, next) : Math.max(opts.a + 20, next) })
  }
</script>

<div class={['timeline', { scrubbing, guided: !!opts.stage }]}>
  <button
    class="sheet"
    title={t('staff') + ' · ' + shortcut('S / Ы')}
    aria-label={t('staff')}
    aria-pressed={showSheet}
    aria-keyshortcuts="S"
    onclick={toggleSheet}
  >
    <Music size={18} /><span>{t('score')}</span>
  </button>
  <div class="readout">
    {#if scrubbing}
      <div class="preview"><span>{t('seek')}</span> <b>{preciseTime(snap.pos)}</b></div>
    {:else}
      {@render children()}
    {/if}
  </div>
  {#if opts.stage}
    <div class="row coach" role="group" aria-label={t('stages')}>
      {#each ['listen', 'right', 'left', 'together', 'review'] as const as stage, i}
        <button
          class={{ suggest: snap.phase === 'ended' && opts.stage === i }}
          title={t(stage)}
          aria-pressed={i === opts.stage - 1}
          onclick={() => startStage(i + 1)}
        >
          <b>{i + 1}</b><span>{t(stage)}</span>
        </button>
      {/each}
      <button class="icon" title={t('retryStage')} onclick={() => startStage(opts.stage)}>
        <RotateCcw size={16} />
      </button>
      {#if opts.stage < 5}<button
          class="icon"
          title={t('nextStage')}
          aria-label={t('nextStage')}
          aria-keyshortcuts="N"
          onclick={() => startStage(opts.stage + 1)}
        >
          <ArrowRight size={17} />
        </button>{/if}
    </div>
  {/if}
  <div class="row range">
    <button
      class="bar"
      title={t('goBar')}
      onclick={(e) => panel('bar', e.currentTarget)}
      style:--digits={digits}
    >
      <span class="numbers">
        <span>{t('bar')}&nbsp;</span>{bar} <span class="muted">/ {song.bars.length}</span>
      </span>
      <small>A–B · {selectedBars(song, a, b)}</small>
    </button>
    <button
      class="icon repeat"
      aria-pressed={opts.looping}
      title={t('loop')}
      onclick={() => configure({ looping: !opts.looping })}
    >
      <Repeat2 size={19} />
    </button>
  </div>
  <div
    role="group"
    class="rail"
    bind:this={rail}
    bind:contentRect={railBounds}
    onpointermove={move}
    onpointerup={commit}
    onpointercancel={cancel}
    onlostpointercapture={cancel}
  >
    <div
      class="track"
      role="slider"
      aria-label={t('position')}
      aria-valuenow={Math.round(snap.pos)}
      aria-valuemin={0}
      aria-valuemax={Math.ceil(song.duration)}
      aria-valuetext={preciseTime(snap.pos)}
      tabindex="0"
      onkeydown={(e) => moveKey(e, 'pos')}
      onpointerdown={(e) => begin(e, 'pos')}
    >
      {#each ticks as label}<span style:left={label.left + '%'}>{label.text}</span>{/each}
      <i
        class={['selected', { loop: opts.looping || opts.stage > 0 }]}
        style:left={(100 * a) / song.duration + '%'}
        style:width={(100 * (b - a)) / song.duration + '%'}
      ></i>
      <div class="head" bind:this={head}></div>
    </div>
    {#each [['a', a], ['b', b]] as [k, val]}
      <button
        class={['handle', k]}
        title={t('boundary') + ' ' + String(k).toUpperCase() + ' · ' + preciseTime(+val)}
        style:left={(100 * +val) / song.duration + '%'}
        onpointerdown={(e) => begin(e, k === 'a' ? 'a' : 'b')}
        onkeydown={(e) => moveKey(e, k === 'a' ? 'a' : 'b')}
      >
        {String(k).toUpperCase()}
      </button>
    {/each}
    {#if drag === 'a' || drag === 'b'}<div
        class="reading"
        style:left={clamp(
          (width * preview) / song.duration,
          Math.min(86, width / 2),
          Math.max(width - 86, width / 2)
        ) + 'px'}
      >
        {t('bar')}
        {barAt(song, drag === 'b' ? Math.max(0, preview - 0.001) : preview) + 1} · {preciseTime(preview)}
      </div>{/if}
  </div>
  <span
    class="clock"
    title={preciseTime(snap.pos) + ' / ' + preciseTime(song.duration)}
    style:--minutes={Math.max(1, String(Math.floor(song.duration / 60000)).length)}
  >
    {clockText(snap.pos)}
    <span class="muted"><span class="divider">/&nbsp;</span>{clockText(song.duration)}</span>
  </span>
  <button
    class="icon"
    disabled={active(snap)}
    title={t('zoom')}
    onclick={(e) => panel('zoom', e.currentTarget)}
  >
    <ZoomIn size={18} />
  </button>
</div>

<style>
  .timeline {
    height: 52px;
    display: flex;
    align-items: center;
    gap: clamp(8px, 2vw - 12px, 20px);
    background: var(--base);
    padding: 0 var(--inset) 8px;
    flex-shrink: 0;
  }
  .readout {
    width: clamp(178px, 14vw, 248px);
    min-width: 0;
    container-type: inline-size;
  }
  .preview {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--muted);
  }
  @container (max-width:185px) {
    .preview {
      display: grid;
      gap: 0;
      line-height: 1.35;
    }
  }
  .preview b {
    font-weight: 620;
    color: var(--text);
  }
  .range {
    gap: 4px;
  }
  .bar {
    display: flex;
    align-items: flex-start;
    flex-direction: column;
    justify-content: center;
    gap: 1px;
    line-height: 1.35;
    height: 40px;
    font-weight: 620;
    min-width: calc(64px + 2ch * var(--digits));
    padding-inline: 8px;
  }
  .numbers .muted,
  .bar small {
    font-weight: 470;
  }
  .clock {
    min-width: calc(7.5ch + 2ch * var(--minutes));
    white-space: nowrap;
    font-weight: 590;
    text-align: center;
  }
  .clock .muted {
    font-weight: 450;
  }
  .scrubbing .head {
    background: var(--right);
  }
  .sheet {
    flex-shrink: 0;
    margin-left: -8px;
    padding-inline: 8px;
    color: var(--muted);
  }
  .sheet[aria-pressed='true'] {
    color: var(--focus);
  }
  .coach {
    gap: 3px;
  }
  .coach:has(button:nth-child(5)[aria-pressed='true']) {
    padding-right: 39px;
  }
  .coach button {
    padding: 0 6px;
    min-height: 32px;
    font-size: 13px;
    color: var(--muted);
  }
  .coach b {
    font-weight: 560;
  }
  .coach .suggest {
    color: var(--left);
    background: #314138;
  }
  .rail {
    position: relative;
    flex: 1;
    min-width: 140px;
    height: 40px;
    touch-action: none;
    margin-inline: 24px;
  }
  @media (min-width: 1500px) {
    .bar {
      font-size: 15px;
    }
    .bar small {
      font-size: 13px;
    }
  }
  @media (max-width: 1639px) {
    .coach button:not([aria-pressed='true']) span {
      display: none;
    }
    .coach button {
      min-width: 30px;
    }
    .coach button[aria-pressed='true'] {
      width: 112px;
    }
  }
  @media (max-width: 1160px) {
    .bar {
      padding-inline: 6px;
      min-width: calc(61px + var(--digits) * 2ch);
    }
    .coach {
      gap: 0;
    }
    .coach:has(button:nth-child(5)[aria-pressed='true']) {
      padding-right: 36px;
    }
    .coach button {
      padding-inline: 5px;
    }
    .coach button[aria-pressed='true'] {
      width: 106px;
    }
    .range {
      gap: 0;
    }
    .clock,
    .preview {
      font-size: 13px;
    }
  }
  @media (max-width: 1060px) {
    .guided .coach button span {
      display: none;
    }
    .guided .coach button[aria-pressed='true'] {
      width: 30px;
    }
    .guided .clock .muted {
      display: block;
      font-size: 12px;
    }
    .guided .clock .divider {
      display: none;
    }
    .guided .clock {
      min-width: calc(3ch + var(--minutes) * 1ch);
    }
  }
  @media (max-width: 960px) {
    .timeline {
      --control: 32px;
      font-size: 13px;
      height: 50px;
      padding-bottom: 6px;
    }
    .timeline.guided {
      gap: 5px;
    }
    .guided .numbers span:first-child {
      display: none;
    }
    .guided .bar {
      min-width: calc(40px + var(--digits) * 2ch);
    }
    .coach:has(button:nth-child(5)[aria-pressed='true']) {
      padding-right: 32px;
    }
    .coach button {
      min-width: 27px;
    }
    .guided .coach button[aria-pressed='true'] {
      width: 27px;
    }
  }
  .track {
    position: absolute;
    inset: 0;
    cursor: crosshair;
  }
  .track::before,
  .selected {
    content: '';
    position: absolute;
    top: 27px;
    height: 5px;
    border-radius: 2px;
    left: 0;
    right: 0;
    background: var(--rule);
  }
  .selected {
    right: auto;
    background: #71857a;
  }
  .loop {
    background: var(--left);
  }
  .track span {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    line-height: 15px;
    color: var(--muted);
    font-size: 12px;
  }
  @media (min-width: 1500px) {
    .track span {
      font-size: 14px;
    }
  }
  .track span::after {
    content: '';
    position: absolute;
    top: 24px;
    width: 1px;
    height: 10px;
    background: #85888e;
    left: 50%;
  }
  .head {
    position: absolute;
    width: 3px;
    height: 21px;
    top: 19px;
    left: -1px;
    background: var(--ivory);
    will-change: transform;
    pointer-events: none;
    z-index: 2;
    box-shadow: 0 0 0 1px #22252869;
  }
  .handle {
    position: absolute;
    min-height: 24px;
    top: 17px;
    cursor: ew-resize;
    background: var(--left);
    color: var(--ink);
    width: 24px;
    padding: 0;
    font-size: 12px;
    border-radius: 4px;
    font-weight: 760;
    translate: -50%;
  }
  .handle.a {
    translate: -100%;
    border-bottom-right-radius: 1px;
  }
  .handle.b {
    translate: 0;
    border-bottom-left-radius: 1px;
  }
  .handle,
  .handle:enabled:active {
    transition: none;
    transform: none;
  }
  @media (hover: hover) and (pointer: fine) {
    .handle:enabled:hover {
      background: #c9e6d0;
    }
  }
  .reading {
    position: absolute;
    top: -14px;
    padding: 4px 8px;
    white-space: nowrap;
    transform: translateX(-50%);
    background: var(--lift);
    border-radius: var(--radius);
    z-index: 5;
    pointer-events: none;
  }
</style>
