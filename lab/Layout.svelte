<script lang="ts">
  import { onMount } from 'svelte'
  import {
    Play,
    Pause,
    StepBack,
    StepForward,
    ChevronDown,
    Settings2,
    FolderOpen,
    Repeat2,
    Metronome,
    Hand,
    Piano,
    ZoomIn,
  } from '@lucide/svelte'
  import { draw } from './mock'
  const alt = location.search.includes('B')
  let keys!: HTMLCanvasElement
  let playing = $state(true),
    loop = $state(true),
    click = $state(false),
    mode = $state(0),
    part = $state(0)
  let zoom = $state(false),
    speed = $state(75),
    reveal = $state(false)
  let pos = 0,
    last = 0
  function render(t: number) {
    if (playing && last) pos += ((t - last) * speed) / 100
    pos %= 6000
    last = t
    draw(keys, pos, zoom)
  }
  onMount(() => {
    let frame = 0
    function loopFrame(t: number) {
      render(t)
      frame = requestAnimationFrame(loopFrame)
    }
    const lab = window as Window & { sample?: (v: number) => void }
    lab.sample = (v) => {
      cancelAnimationFrame(frame)
      pos = v
      last = 0
      render(0)
    }
    frame = requestAnimationFrame(loopFrame)
    return () => cancelAnimationFrame(frame)
  })
</script>

<div class="window">
  <header>
    <button class="file">
      <FolderOpen size={19} /><span class="ellipsis">
        Две линии<small><Piano size={14} /> CASIO USB-MIDI</small>
      </span>
    </button>
    <div class="row transport">
      <button class="icon" title="Назад" onclick={() => (pos = Math.max(0, pos - 375))}>
        <StepBack size={18} />
      </button>
      <button class="primary icon go" title="Пуск" onclick={() => (playing = !playing)}>
        {#if playing}<Pause size={18} fill="currentColor" />{:else}<Play size={18} fill="currentColor" />{/if}
      </button>
      <button class="icon" title="Вперёд" onclick={() => (pos += 375)}><StepForward size={18} /></button>
    </div>
    <button onclick={() => (pos = 0)}>Такт 3 / 8 <ChevronDown size={14} /></button>
    <button class="speed" onclick={() => (speed = speed === 75 ? 50 : 75)}>
      {speed}% <small>{speed * 0.8} BPM</small>
    </button>
    <div class="group">
      {#each ['Показ', 'Разбор', 'В темпе'] as m, i}<button
          aria-pressed={i === mode}
          onclick={() => (mode = i)}
        >
          {m}
        </button>{/each}
    </div>
    <div
      role="group"
      class={['row choice', { quiet: alt && playing && !reveal }]}
      onfocusin={() => (reveal = true)}
      onfocusout={() => (reveal = false)}
      onpointerenter={() => (reveal = true)}
      onpointerleave={() => (reveal = false)}
    >
      <button onclick={() => (part = (part + 1) % 3)}>
        <Hand size={17} />
        {['Обе руки', 'Левая', 'Правая'][part]}
        <ChevronDown size={13} />
      </button>
      <button class="icon" aria-pressed={loop} title="Повтор" onclick={() => (loop = !loop)}>
        <Repeat2 size={20} />
      </button>
    </div>
    <button class="icon" title="Метроном" aria-pressed={click} onclick={() => (click = !click)}>
      <Metronome size={19} />
    </button>
    <button class="tutor" onclick={() => (mode = 1)}>Соединить руки</button>
    <button class="icon" title="Настройки"><Settings2 size={20} /></button>
  </header>
  <div class="timeline">
    <div class="rail">
      <i class="range" style:opacity={loop ? 1 : 0.3}></i>
      {#each Array(8) as _, i}<span style:left={i * 12.5 + '%'}>{i + 1}</span>{/each}
      <b style:left="25%">A</b><b style:left="50%">B</b><i class="cursor"></i>
    </div>
    <button class="icon" title="Приблизить" onclick={() => (zoom = !zoom)}><ZoomIn size={18} /></button>
  </div>
  <div class="field"><canvas bind:this={keys}></canvas></div>
</div>

<style>
  .window {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  header {
    display: flex;
    gap: 4px;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px 8px;
    background: var(--base);
  }
  .file {
    flex: 1;
    min-width: 80px;
    max-width: 320px;
    justify-content: flex-start;
    font-weight: 650;
    font-size: 15px;
    gap: 12px;
    height: 44px;
  }
  small {
    display: flex;
    gap: 4px;
    align-items: center;
    font-weight: 450;
  }
  .speed {
    flex-direction: column;
    gap: 0;
    line-height: 1.35;
  }
  .group {
    margin: 0 12px;
  }
  .go {
    border-radius: 50%;
    height: 40px;
    width: 40px;
  }
  .transport,
  .choice {
    gap: 4px;
  }
  .choice {
    transition: opacity 160ms;
  }
  .quiet {
    opacity: 0;
  }
  .tutor {
    background: #324039;
    color: #c5e0cc;
    margin: 0 8px;
  }
  .timeline {
    display: flex;
    align-items: center;
    gap: 12px;
    background: var(--base);
    padding: 0 16px 8px 28px;
  }
  .rail {
    position: relative;
    flex: 1;
    height: 6px;
    border-radius: 4px;
    background: var(--rule);
  }
  .rail span {
    position: absolute;
    font-size: 11px;
    color: var(--muted);
    top: -9px;
    line-height: 24px;
    padding-left: 8px;
  }
  .rail span::before {
    content: '';
    position: absolute;
    left: 0;
    top: 6px;
    height: 12px;
    width: 1px;
    background: #888b90;
  }
  .rail .range {
    position: absolute;
    inset: 0 50% 0 25%;
    background: var(--left);
  }
  .rail b {
    position: absolute;
    top: -9px;
    transform: translateX(-50%);
    background: var(--left);
    color: var(--ink);
    height: 24px;
    min-width: 20px;
    text-align: center;
    line-height: 24px;
    font-size: 12px;
    border-radius: 4px;
  }
  .rail .cursor {
    position: absolute;
    width: 3px;
    height: 24px;
    top: -9px;
    left: 29%;
    background: var(--ivory);
  }
  .field {
    position: relative;
    flex: 1;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
</style>
