<script lang="ts">
  import {
    Play,
    Pause,
    StepBack,
    StepForward,
    ChevronDown,
    Settings2,
    FolderOpen,
    Metronome,
    Hand,
    Piano,
    Volume2,
    VolumeX,
  } from '@lucide/svelte'
  import { active, handName, modeName, tempoAt } from '../types'
  import type { Song, Practice, Snapshot, Mode, Ports } from '../types'
  import ScreenButton from './ScreenButton.svelte'
  let {
    song,
    snap,
    opts,
    ports,
    panel,
    toggle,
    step,
    configure,
    train,
    live = false,
    monitor,
    fullscreen,
    screen,
  }: {
    song: Song
    snap: Snapshot
    opts: Practice
    ports: Ports
    panel: (name: string, elem: HTMLElement) => void
    toggle: () => void
    step: (d: number) => void
    configure: (patch: Partial<Practice>) => void
    train: () => void
    live?: boolean
    monitor?: () => void
    fullscreen: boolean
    screen: () => void
  } = $props()
  const modes: Mode[] = ['show', 'study', 'timed']
  const running = $derived(active(snap))
  const pos = $derived(snap.phase === 'ended' ? Math.max(0, snap.pos - 0.01) : snap.pos)
  const bpm = $derived(Math.round((tempoAt(song, pos) * opts.speed) / 100))
  const tutorLabel = $derived(opts.stage ? 'Выйти из урока' : 'Соединить руки')
</script>

<header>
  <button
    class="file"
    title={song.title + (ports.connected ? ' · ' + ports.connected : '') + ' · Открыть или выбрать пьесу'}
    onclick={(e) => panel('file', e.currentTarget)}
  >
    <FolderOpen size={19} />
    <span class="ellipsis">
      {song.title}
      <small>
        <Piano size={14} /><span class="ellipsis">{ports.connected ?? 'Нет MIDI-входа'}</span>
      </small>
    </span>
  </button>

  <div class="row lesson-controls">
    <div class="row transport" role="group" aria-label="Воспроизведение">
      <button class="icon" title="Предыдущее вступление" onclick={() => step(-1)}>
        <StepBack size={18} />
      </button>
      <button
        class="primary icon go"
        aria-label={running ? 'Пауза' : 'Играть'}
        title={running ? 'Пауза · Пробел' : 'Играть · Пробел'}
        onclick={toggle}
      >
        {#if running}<Pause size={18} fill="currentColor" />{:else}<Play size={18} fill="currentColor" />{/if}
      </button>
      <button class="icon" title="Следующее вступление" onclick={() => step(1)}>
        <StepForward size={18} />
      </button>
    </div>
    <div class="row tempo">
      <button class="speed" title="Скорость" onclick={(e) => panel('speed', e.currentTarget)}>
        {opts.speed}% <small>{bpm} BPM</small>
      </button>
      <button
        class="icon"
        title="Метроном"
        aria-pressed={opts.metro}
        onclick={() => configure({ metro: !opts.metro })}
      >
        <Metronome size={19} />
      </button>
    </div>
    <i aria-hidden="true"></i>
    <div class="group" role="group" aria-label="Режим занятия">
      {#each modes as mode}
        <button
          aria-pressed={opts.mode === mode}
          onclick={() => configure({ mode, stage: 0, preview: null })}
        >
          {modeName[mode]}
        </button>
      {/each}
    </div>
    <div class="row tools">
      <button
        title="Руки и дорожки"
        aria-label={'Руки и дорожки · ' + handName[opts.hand]}
        class="part"
        onclick={(e) => panel('parts', e.currentTarget)}
      >
        <Hand size={17} />
        {handName[opts.hand]}<ChevronDown size={14} />
      </button>
    </div>
  </div>

  <div class="row application">
    <button
      class={['tutor', { guided: opts.stage > 0 }]}
      aria-label={tutorLabel}
      title={tutorLabel}
      onclick={train}
    >
      <span>{tutorLabel}</span><span>{opts.stage ? 'Выйти' : 'Вместе'}</span>
    </button>
    <i aria-hidden="true"></i>
    <div class="row utilities">
      {#if monitor}
        <button
          class="icon monitor"
          aria-label="Мои ноты на ПК"
          aria-pressed={live}
          title={live ? 'Мои ноты звучат на ПК · выключить' : 'Мои ноты на ПК выключены · включить'}
          onclick={monitor}
        >
          {#if live}<Volume2 size={19} />{:else}<VolumeX size={19} />{/if}
        </button>
      {/if}
      <button class="icon" title="Настройки" onclick={(e) => panel('settings', e.currentTarget)}>
        <Settings2 size={20} />
      </button>
      <ScreenButton {fullscreen} {screen} />
    </div>
  </div>
</header>

<style>
  header {
    --cluster: clamp(8px, 2.4vw - 15px, 24px);
    --control: clamp(32px, 3.33vw, 36px);
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(max-content, 1fr);
    gap: var(--cluster);
    align-items: center;
    padding: 8px var(--inset) 6px;
    background: var(--base);
    font-size: clamp(13px, 1.3vw, 14px);
    flex-shrink: 0;
  }
  .file {
    min-width: 0;
    max-width: 100%;
    justify-self: start;
    justify-content: flex-start;
    font-weight: 650;
    font-size: clamp(14px, 1.2vw, 16px);
    gap: clamp(8px, 0.9vw, 12px);
    padding: 0 8px;
    margin-left: -8px;
    height: 44px;
  }
  small {
    display: flex;
    gap: 6px;
    align-items: center;
    font-weight: 450;
    font-size: clamp(11px, 1vw, 13px);
  }
  .file small {
    margin-top: 2px;
  }
  .lesson-controls {
    gap: var(--cluster);
  }
  .application {
    justify-self: end;
    gap: clamp(8px, 1.4vw - 6px, 16px);
  }
  .transport,
  .utilities {
    gap: clamp(0px, 1.6vw - 16px, 8px);
  }
  .tempo {
    gap: 0;
  }
  .speed {
    flex-direction: column;
    gap: 0;
    line-height: 1.35;
    font-weight: 670;
    width: clamp(60px, 5.7vw, 72px);
    height: 40px;
    padding: 0 4px;
  }
  .group button {
    padding-inline: clamp(6px, 1.8vw - 11px, 18px);
  }
  .part {
    width: clamp(88px, 10vw, 128px);
    padding-inline: 4px;
    gap: clamp(4px, 1vw - 5px, 8px);
  }
  i {
    height: 24px;
    width: 1px;
    background: var(--rule);
  }
  .go {
    border-radius: 50%;
    height: clamp(36px, 3.72vw, 40px);
    width: clamp(36px, 3.72vw, 40px);
  }
  .monitor[aria-pressed='false'] {
    color: #e6b49b;
  }
  .monitor[aria-pressed='true']:not(:hover) {
    background: transparent;
    color: var(--left);
  }
  header button {
    transition: none;
  }
  header button:enabled:active {
    transform: none;
  }
  .tutor {
    background: #324039;
    color: #c5e0cc;
    width: clamp(72px, 26vw - 151px, 142px);
    padding: 0 6px;
    font-weight: 610;
  }
  .tutor span + span {
    display: none;
  }
  .guided {
    background: var(--lift);
    color: var(--muted);
  }
  @media (min-width: 1500px) {
    header {
      padding-block: 10px 8px;
    }
  }
  @media (max-width: 1230px) {
    .part :global(svg:first-child) {
      display: none;
    }
  }
  @media (max-width: 1090px) {
    .tutor span:first-child,
    .file :global(> svg) {
      display: none;
    }
    .tutor span + span {
      display: inline;
    }
  }
  @media (max-width: 960px) {
    header {
      padding-block: 6px 4px;
    }
  }
</style>
