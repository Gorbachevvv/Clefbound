<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { barAt, type Song, type Part } from '../types'
  import { Notation } from '../sheet/notation'
  import { layout, cursorAt, seekAt, type Line } from '../sheet/layout'
  import { printLine } from '../sheet/draw'

  let {
    song,
    hand,
    preview,
    light,
    ended,
    position,
    jump,
  }: {
    song: Song
    hand: Part
    preview: number | null
    light: boolean
    ended: boolean
    position: () => number
    jump: (ms: number) => void
  } = $props()

  const notation = $derived(new Notation(song))
  let canvas = $state<HTMLCanvasElement>()!,
    cursor = $state<HTMLDivElement>()!,
    active = $state<HTMLDivElement>()!
  let bounds = $state<DOMRectReadOnly>()
  let ready = $state(false),
    failed = $state(false)
  let line: Line | undefined
  let current = -1

  onMount(() => {
    void document.fonts
      .load('36px Bravura', '\uE050')
      .then((fonts) => {
        ready = fonts.length > 0
        failed = !ready
      })
      .catch(() => (failed = true))
  })

  // Only print when the score, viewport or line changes. During a passage
  // the existing WebGL frame callback moves just the cursor.
  function show(first: number) {
    line = layout(notation, first, canvas.clientWidth, canvas.clientHeight, preview)
    printLine(canvas, line, hand, line.end === song.bars.length)
    current = -1
  }
  function currentBar(ms: number) {
    return barAt(song, ended ? Math.max(ms - 0.01, 0) : ms)
  }
  export function update(ms: number) {
    if (!ready || !canvas?.width || !line) return
    const index = currentBar(ms)
    if (index < line.start || index >= line.end) show(index)
    const b = line.bars[index - line.start]
    if (current !== index) {
      current = index
      active.style.left = b.left * line.unit + 'px'
      active.style.width = (b.right - b.left) * line.unit + 'px'
      canvas.setAttribute('aria-valuenow', String(index + 1))
    }
    cursor.style.transform = 'translate3d(' + cursorAt(b, notation.time.ticks(ms)) * line.unit + 'px,0,0)'
  }
  $effect(() => {
    if (!ready || !bounds?.width || !bounds.height) return
    const ms = untrack(position)
    const index = currentBar(ms)
    const first = line && index >= line.start && index < line.end ? line.start : index
    // Color tokens are inherited from the current sheet theme.
    void light
    show(first)
    update(ms)
  })

  function select(e: MouseEvent) {
    if (!line) return
    const ms = seekAt(line, e.offsetX)
    if (ms !== undefined) jump(ms)
  }
  function navigate(e: KeyboardEvent) {
    const index = currentBar(position())
    if (e.code === 'Home') jump(0)
    else if (e.code === 'End') jump(song.bars.at(-1)!.start)
    else if (e.code === 'ArrowUp') jump(song.bars[Math.min(index + 1, song.bars.length - 1)].start)
    else if (e.code === 'ArrowDown') jump(song.bars[Math.max(index - 1, 0)].start)
    else return
    e.preventDefault()
  }
</script>

<div class={['score', { light }]}>
  {#if failed}
    <span role="alert">Не удалось загрузить нотный шрифт. Проверьте установку Clefbound.</span>
  {:else}
    <div class="measure" bind:this={active}></div>
    <div class="cursor" bind:this={cursor}></div>
    <canvas
      bind:this={canvas}
      bind:contentRect={bounds}
      tabindex="0"
      role="slider"
      aria-label="Нотный стан, такт"
      aria-valuemin={1}
      aria-valuemax={song.bars.length}
      aria-valuenow={1}
      onkeydown={navigate}
      onclick={select}
    ></canvas>
  {/if}
</div>

<style>
  @font-face {
    font-family: Bravura;
    font-weight: 400;
    src: url('@vexflow-fonts/bravura/bravura.woff2') format('woff2');
  }
  .score {
    --sheet-ink: var(--ivory);
    --sheet-number: var(--muted);
    --sheet-right: var(--right);
    --sheet-left: var(--left);
    --sheet-lines: #737880;
    --mark: var(--focus);
    --wash: #a9c6e511;
    position: relative;
    flex: none;
    height: clamp(126px, 22vh, 224px);
    background: var(--surface);
    color: var(--sheet-ink);
    overflow: hidden;
    border-block: 1px solid var(--rule);
    display: grid;
    place-items: center;
  }
  .light {
    --sheet-ink: var(--ink);
    --sheet-number: #585a5d;
    --sheet-right: #1d4367;
    --sheet-left: #254c37;
    --sheet-lines: #85837e;
    --mark: #27669d;
    --wash: #92beec36;
    background: var(--ivory);
  }
  canvas {
    position: absolute;
    inset: 0;
    height: 100%;
    width: 100%;
    cursor: pointer;
  }
  canvas:focus-visible {
    outline: 2px solid var(--mark);
    outline-offset: -2px;
  }
  .measure,
  .cursor {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--wash);
    pointer-events: none;
  }
  .cursor {
    top: max(14px, 10%);
    width: 2px;
    margin-left: -1px;
    background: color-mix(in srgb, var(--mark) 74%, transparent);
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--mark) 10%, transparent);
  }
  .cursor::before {
    content: '';
    position: absolute;
    left: -5px;
    border: 6px solid transparent;
    border-top: 7px solid var(--mark);
  }
</style>
