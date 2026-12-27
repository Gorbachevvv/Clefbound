<script lang="ts">
  import { t, languages } from '../i18n.svelte'
  import { FolderOpen, Play, Piano, Settings2, Music2, ArrowRight } from '@lucide/svelte'
  import type { Ports, Source, NoteNames } from '../types'
  import ScreenButton from './ScreenButton.svelte'
  import { noteName } from '../scene/geometry'
  import type { Attachment } from 'svelte/attachments'
  import logo from '../../assets/mark.svg'
  let {
    open,
    settings,
    updateVersion,
    showUpdate,
    locale,
    setLocale,
    last,
    ports,
    pitch,
    busy,
    keyboard,
    pressed,
    loadingTone,
    names,
    fullscreen,
    screen,
  }: {
    open: (kind: string) => void
    settings: () => void
    updateVersion: string
    showUpdate: () => void
    locale: string
    setLocale: (language: string) => void
    last: Source | null
    ports: Ports
    pitch: number
    busy: boolean
    keyboard: Attachment<HTMLCanvasElement>
    pressed: number[]
    loadingTone: boolean
    names?: NoteNames
    fullscreen: boolean
    screen: () => void
  } = $props()
</script>

<section class="home">
  <header>
    <div class="identity"><img src={logo} alt="" width="34" height="34" /> Clefbound</div>
    <div class="row">
      {#if updateVersion}
        <button class="update" onclick={showUpdate}>{t('available', { version: updateVersion })}</button>
      {/if}
      <select
        aria-label={t('language')}
        value={locale}
        disabled={busy}
        onchange={(e) => setLocale(e.currentTarget.value)}
      >
        {#each Object.entries(languages) as [code, label]}
          <option value={code} lang={code}>{label}</option>
        {/each}
      </select>
      <button onclick={settings} title={t('settings')}><Settings2 size={20} /> {t('settings')}</button>
      <ScreenButton {fullscreen} {screen} />
    </div>
  </header>
  <div class="center">
    <div class="start">
      <button class="primary open" disabled={busy} onclick={() => open('open')}>
        <FolderOpen size={23} />{busy ? t('opening') : t('openMidi')}
      </button>
      <p>{t('drop')}</p>
      <div class="choices">
        {#if last}
          <button onclick={() => open('last')} disabled={busy}>
            <Play size={19} /><span class="ellipsis">
              {t('resume')}<small class="ellipsis">{last.path === null ? t('demo') : last.title}</small>
            </span><ArrowRight size={17} />
          </button>
        {/if}
        <button onclick={() => open('demo')} disabled={busy}>
          <Music2 size={20} /><span>{t('demo')}<small>{t('exercise')}</small></span><ArrowRight size={17} />
        </button>
      </div>
    </div>
  </div>
  <div class="midi">
    <button onclick={settings} title={t('midiSetup')}>
      <Piano size={19} />{ports.connected ?? t('disconnected')}
    </button>
    <span role="status">
      {#if loadingTone}
        {t('loading')}
      {:else if pressed.length}
        {pressed.map((k) => noteName(k, names)).join(' · ')}
      {:else if pitch >= 0 && ports.connected}
        {t('received', { note: noteName(pitch, names) })}
      {:else}
        {t(ports.connected ? 'clickOrPlay' : 'clickKey')}
      {/if}
    </span>
  </div>
  <canvas
    class="keys"
    style:cursor={loadingTone ? 'wait' : 'pointer'}
    {@attach keyboard}
    aria-label={t('pianoAlt')}
  ></canvas>
</section>

<style>
  .home {
    display: flex;
    flex-direction: column;
    height: 100%;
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
  header select {
    font-size: 13px;
    max-width: 165px;
  }
  header .update {
    color: var(--left);
    white-space: normal;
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
    min-width: 194px;
    max-width: 46vw;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    border-left: 1px solid var(--rule);
    padding-left: 20px;
    font-size: 13px;
  }
  .keys {
    width: 100%;
    flex: none;
    touch-action: none;
    display: block;
  }
  @media (max-height: 640px) {
    header {
      height: 54px;
    }
    .midi {
      margin: 8px auto;
    }
    .choices {
      margin-top: 16px;
      padding-top: 6px;
    }
    .choices button {
      height: 52px;
    }
  }
</style>
