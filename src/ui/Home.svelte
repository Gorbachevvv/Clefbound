<script lang="ts">
  import { FolderOpen, Play, Piano, Settings2, Music2, ArrowRight, Volume2, VolumeX } from '@lucide/svelte'
  import type { Ports, Source, NoteNames } from '../types'
  import ScreenButton from './ScreenButton.svelte'
  import { keyboard, noteName } from '../scene/geometry'
  import logo from '../../assets/mark.svg'
  let {
    open,
    settings,
    last,
    ports,
    pitch,
    busy,
    live = false,
    monitor,
    names,
    fullscreen,
    screen,
  }: {
    open: (kind: string) => void
    settings: () => void
    last: Source | null
    ports: Ports
    pitch: number
    busy: boolean
    live?: boolean
    monitor?: () => void
    names?: NoteNames
    fullscreen: boolean
    screen: () => void
  } = $props()
</script>

<section class="home">
  <header>
    <div class="identity"><img src={logo} alt="" width="34" height="34" /> Clefbound</div>
    <div class="row">
      <button onclick={settings} title="Настройки"><Settings2 size={20} /> Настройки</button>
      <ScreenButton {fullscreen} {screen} />
    </div>
  </header>
  <div class="center">
    <div class="start">
      <button class="primary open" disabled={busy} onclick={() => open('open')}>
        <FolderOpen size={23} />{busy ? 'Открываем…' : 'Открыть MIDI'}
      </button>
      <p>или перетащите файл .mid или .midi в окно</p>
      <div class="choices">
        {#if last}
          <button onclick={() => open('last')} disabled={busy}>
            <Play size={19} /><span class="ellipsis">
              Продолжить<small class="ellipsis">{last.title}</small>
            </span><ArrowRight size={17} />
          </button>
        {/if}
        <button onclick={() => open('demo')} disabled={busy}>
          <Music2 size={20} /><span>Две линии<small>Упражнение для двух рук</small></span><ArrowRight
            size={17}
          />
        </button>
      </div>
    </div>
  </div>
  <div class="midi">
    <button onclick={settings} title="Настроить вход MIDI">
      <Piano size={19} />{ports.connected ?? 'Инструмент не подключён'}
    </button>
    {#if monitor}
      <button onclick={monitor} aria-pressed={live} aria-label="Мои ноты на ПК" disabled={busy}>
        {#if live}<Volume2 size={18} />{:else}<VolumeX size={18} />{/if}
        Мои ноты на ПК {live ? 'вкл.' : 'выкл.'}
      </button>
    {/if}
    <span role="status">
      {pitch >= 0
        ? 'Получена нота ' + noteName(pitch, names)
        : ports.connected
          ? 'Нажмите любую клавишу'
          : 'Показ и звук на ПК доступны без MIDI-клавиатуры'}
    </span>
  </div>
  <div class="keys" aria-hidden="true">
    {#each keyboard as k}
      <i
        class={[k.black ? 'black' : 'white', { lit: pitch === k.pitch }]}
        style:left={((k.x - k.w / 2) / 52) * 100 + '%'}
        style:width={(k.w / 52) * 100 + '%'}
      >
        {#if k.pitch % 12 === 0}<span>{noteName(k.pitch, names)}</span>{/if}
      </i>
    {/each}
  </div>
</section>

<style>
  .home {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding-bottom: 20px;
  }
  header,
  .identity,
  .midi {
    display: flex;
    align-items: center;
  }
  header {
    height: 72px;
    justify-content: space-between;
    padding: 0 28px;
  }
  .identity {
    gap: 12px;
    font-size: 18px;
    font-weight: 650;
    letter-spacing: -0.03em;
  }
  header button {
    color: var(--muted);
  }
  .center {
    flex: 1;
    display: grid;
    place-items: center;
  }
  .start {
    width: min(380px, 100%);
    text-align: center;
  }
  .open {
    height: 56px;
    width: 100%;
    font-size: 18px;
    gap: 12px;
  }
  p {
    margin-top: 12px;
    color: var(--muted);
    font-weight: 450;
  }
  .choices {
    margin-top: 32px;
    padding-top: 12px;
    border-top: 1px solid var(--rule);
  }
  .choices button {
    height: 60px;
    width: 100%;
    gap: 16px;
  }
  .choices span {
    flex: 1;
    text-align: left;
    font-size: 15px;
    font-weight: 610;
  }
  small {
    display: block;
    font-weight: 450;
    font-size: 13px;
    margin-top: 3px;
  }
  .choices button :global(svg:first-child) {
    color: var(--left);
  }
  .choices button :global(svg:last-child) {
    color: var(--muted);
  }
  .midi {
    justify-content: center;
    gap: 12px;
    color: var(--muted);
    margin: 16px auto;
  }
  .midi button {
    font-weight: 600;
    color: var(--text);
  }
  .midi span {
    border-left: 1px solid var(--rule);
    padding-left: 20px;
    font-size: 13px;
  }
  .keys {
    height: min(11vw, 22vh);
    position: relative;
    background: var(--ink);
  }
  .keys i {
    position: absolute;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    font-style: normal;
    color: #5a5c60;
    font-size: 11px;
    top: 0;
  }
  .white {
    background: var(--ivory);
    height: 100%;
    border-radius: 0 0 4px 4px;
    border: 1px solid var(--field);
    box-shadow: inset 0 -5px 0 #ccc8bf;
    padding-bottom: 12px;
  }
  .black {
    height: 61%;
    background: var(--ebony);
    box-shadow:
      inset 0 -6px 0 #111214,
      1px 3px 4px #18181c50;
    border-radius: 0 0 3px 3px;
  }
  .keys .lit {
    background: var(--right);
    transform: translateY(3px);
  }
  @media (max-width: 1300px) {
    .keys .white span {
      font-size: 10px;
      letter-spacing: -0.03em;
    }
  }
  @media (max-width: 1050px) {
    .keys .white span {
      transform: scaleX(0.82);
    }
  }
</style>
