<script lang="ts">
  import { nativeText } from '../nativeText'
  import { t, shortcut } from '../i18n.svelte'
  import AppSettings from './AppSettings.svelte'
  import type { Updates } from '../updates.svelte'
  import { onMount, untrack } from 'svelte'
  import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from '@lucide/svelte'
  import Instrument from './Instrument.svelte'
  import type { InstrumentStatus } from '../types'
  import { api } from '../bridge'
  import type { AudioStatus, Ports, Prefs } from '../types'
  import { noteName } from '../scene/geometry'
  let {
    prefs,
    updates,
    appSettings,
    home,
    ports,
    pitch,
    audio,
    change,
  }: {
    prefs: Prefs
    home: boolean
    updates: Updates
    appSettings: boolean
    ports: Ports
    pitch: number
    audio?: AudioStatus
    change: (patch: Partial<Prefs>) => void
  } = $props()
  let tab = $state(untrack(() => (appSettings ? 5 : 0))),
    report = $state.raw<AudioStatus>()
  const device = $derived(report ?? audio)
  let tone = $state.raw<InstrumentStatus>()
  let drivers = $state.raw<string[]>([]),
    connecting = $state(false),
    driverIssue = $state('')
  async function changeOutput(name: string) {
    if (connecting) return
    driverIssue = ''
    connecting = true
    try {
      report = await api.setDriver(name)
    } catch (e) {
      driverIssue = String(e)
      report = await api.status().catch(() => undefined)
    } finally {
      connecting = false
    }
  }
  const tabs = $derived([t('audio'), t('tone'), t('lesson'), t('view'), t('keys'), t('app')])
  const keys = $derived([
    [t('space'), t('keyPlay')],
    ['←  →', t('keyBar')],
    ['Shift + ←  →', t('keyNote')],
    ['A / Ф', t('keyA')],
    ['B / И', t('keyB')],
    ['R / К', t('keyR')],
    ['N / Т', t('keyN')],
    ['S / Ы', t('keyS')],
    ['Ctrl + Z / Я', t('keyZ')],
    ['Ctrl + O / Щ', t('keyO')],
    ['F11', t('keyF')],
    ['Esc', t('keyEsc')],
  ])
  onMount(() => {
    if (updates.windows)
      void api
        .listDrivers()
        .then((v) => (drivers = v))
        .catch(() => {})
    const load = () => {
      // The instrument tab owns its own command responses and polling.
      if (tab !== 1)
        void api
          .instrumentStatus()
          .then((v) => {
            if (tab !== 1) tone = v
          })
          .catch(() => {})
      return api
        .status()
        .then((value) => (report = value))
        .catch(() => {})
    }
    void load()
    const timer = setInterval(load, 1200)
    return () => clearInterval(timer)
  })
</script>

{#snippet slider(
  key: keyof Prefs,
  title: string,
  min: number,
  max: number,
  step = 1,
  unit = '%',
  scale = 1,
  disabled = false
)}
  <label class="setting">
    <span>{title}</span>
    <input
      type="range"
      {min}
      {max}
      {step}
      {disabled}
      value={Math.round(Number(prefs[key]) * scale)}
      oninput={(e) => change({ [key]: e.currentTarget.valueAsNumber / scale })}
      aria-label={title}
    />
    <output>{Math.round(Number(prefs[key]) * scale)}{unit}</output>
  </label>
{/snippet}
{#snippet checkbox(key: keyof Prefs, title: string)}
  <label class="check">
    <input
      type="checkbox"
      checked={!!prefs[key]}
      onchange={(e) => change({ [key]: e.currentTarget.checked })}
    />
    <span>{title}</span>
  </label>
{/snippet}
<div class="group sections" role="group" aria-label={t('sections')}>
  {#each tabs as title, i}<button
      aria-pressed={i === tab}
      disabled={updates.state === 'downloading'}
      onclick={() => (tab = i)}
    >
      {title}
    </button>{/each}
</div>
{#if tab === 0}
  <label class="device">
    {t('input')}
    <select value={prefs.device} onchange={(e) => change({ device: e.currentTarget.value })}>
      <option value="">{t('automatic')}</option>
      {#each ports.names as name}<option
          value={name}
          disabled={tone?.id.startsWith('port-') && tone.label === name}
        >
          {name}
        </option>{/each}
      {#if prefs.device && prefs.device !== '-' && !ports.names.includes(prefs.device)}
        <option value={prefs.device}>{prefs.device} · {t('detached')}</option>
      {/if}
      <option value="-">{t('disabled')}</option>
    </select>
  </label>
  <p class="hint">
    {nativeText(ports.problem) ||
      (ports.connected
        ? pitch >= 0
          ? ports.connected + ' · ' + noteName(pitch, prefs.noteNames)
          : ports.connected + ' · ' + t('pressAny')
        : prefs.device === '-'
          ? t('inputOff')
          : t('plug'))}
  </p>
  <div class="device">
    <span>{t('tone')}</span>
    <button class="current secondary" onclick={() => (tab = 1)}>
      <span class="ellipsis">
        {tone?.loading
          ? t('connecting', {
              name: tone.loading === 'инструмент' ? (updates.windows ? 'VST3' : 'MIDI') : tone.loading,
            })
          : !tone || tone.id === 'builtin'
            ? t('builtin')
            : tone.label}
      </span>
      <ChevronRight size={16} />
    </button>
  </div>
  <div class="section">
    {@render checkbox('monitor', t('monitor'))}
    <p class="hint">
      {t('monitorHelp')}
    </p>
    {@render slider('sample', t('sample'), 0, 100, 1, '%', 100)}
    {@render slider('backing', t('backing'), 0, 100, 1, '%', 100)}
    {@render slider('live', t('live'), 0, 100, 1, '%', 100)}
    {@render slider('click', t('click'), 0, 100, 1, '%', 100)}
  </div>
  {#if updates.windows}
    <label class="device">
      {t('output')}
      <select
        aria-label={t('output')}
        disabled={connecting || !!tone?.loading || tone?.editorBusy || tone?.opened}
        value={device?.driver ?? ''}
        onchange={(e) => void changeOutput(e.currentTarget.value)}
      >
        <option value="">{t('defaultOutput')}</option>
        {#each drivers as name}<option value={name}>{name}</option>{/each}
      </select>
    </label>
  {/if}
  {#if driverIssue || device?.problem}<p
      class="attention"
      role="alert"
      title={driverIssue || device?.problem || undefined}
    >
      {nativeText(driverIssue || device?.problem)}
    </p>{/if}
  {#if !device?.rate || connecting}<p class="hint">{t('connectingOutput')}</p>
  {:else}
    <p class="hint device-info">
      {device.device} · {device.rate / 1000} kHz · {device.frames}
      {t('samples')}
    </p>
  {/if}
{:else if tab === 1}
  <div class="section">
    {@render checkbox('monitor', t('monitor'))}
    {@render slider('live', t('live'), 0, 100, 1, '%', 100)}
  </div>
  <Instrument windows={updates.windows} bind:tone {ports} {prefs} {connecting} />
{:else if tab === 2}
  {@render slider('count', t('count'), 0, 8, 1, ' ' + t('beats'))}
  {@render slider('loopCount', t('loopCount'), 0, 8, 1, ' ' + t('beats'))}
  {@render slider('tolerance', t('tolerance'), 40, 350, 5, ' ' + t('ms'))}
  <p class="hint">
    {t('toleranceHelp')}
  </p>
  <div class="section">
    <h3>{t('sync')}</h3>
    {@render slider('audioOffset', t('delay'), -200, 200, 1, ' ' + t('ms'))}
    {@render slider('visualOffset', t('visual'), -250, 250, 1, ' ' + t('ms'))}
    {@render slider('scoreOffset', t('subtract'), -300, 300, 1, ' ' + t('ms'))}
    <p class="hint">
      {t('syncHelp')}
    </p>
    <button class="secondary" onclick={() => change({ audioOffset: 0, visualOffset: 0, scoreOffset: 0 })}>
      {t('resetOffsets')}
    </button>
  </div>
{:else if tab === 3}
  {@render checkbox('showSheet', t('showSheet'))}
  <div class="notation">
    <span id="sheet-title">{t('sheetBg')}</span>
    <div class="group" role="group" aria-labelledby="sheet-title">
      <button aria-pressed={!prefs.lightSheet} onclick={() => change({ lightSheet: false })}>
        {t('graphite')}
      </button>
      <button aria-pressed={prefs.lightSheet} onclick={() => change({ lightSheet: true })}>
        {t('light')}
      </button>
    </div>
  </div>
  <p class="hint">
    {t('sheetHelp')}
  </p>
  <hr />
  <div class="notation">
    <span id="names-title">{t('names')}</span>
    <div class="group" role="group" aria-labelledby="names-title">
      {#each ['solfege', 'letters'] as style}
        <button
          aria-pressed={prefs.noteNames === style}
          onclick={() => change({ noteNames: style === 'letters' ? 'letters' : 'solfege' })}
        >
          {style === 'letters' ? 'C, D, E' : t('solfege').split(' ').slice(0, 3).join(', ')}
        </button>
      {/each}
    </div>
  </div>
  {@render checkbox('showNoteNames', t('fallNames'))}
  {@render checkbox('blackKeyLanes', t('lanes'))}
  {@render checkbox('pedalMarks', t('pedal'))}
  {#if prefs.pedalMarks}
    <div class="pedal-key">
      <span><ArrowDown size={16} /> {t('press')}</span>
      <span><ArrowUpDown size={16} /> {t('change')}</span>
      <span><ArrowUp size={16} /> {t('lift')}</span>
    </div>
  {/if}
  {@render checkbox('hands', t('hands'))}
  {@render slider('opacity', t('opacity'), 12, 100, 1, '%', 100, !prefs.hands)}
  {@render checkbox('digits', t('digits'))}
  {@render checkbox('guides', t('guides'))}
  {@render checkbox('effects', t('effects'))}
  <div class="section">
    <h3>{t('hints')}</h3>
    <p class="hint">
      {t('middle', { note: noteName(60, prefs.noteNames) })}
    </p>
    <p class="hint">
      <b class="left">{t('green')}</b>
      {t('leftPlays')}, <b class="right">{t('blue')}</b>
      {t('rightPlays')}
    </p>
    <p class="hint">
      {t('keyHelp')}
    </p>
    <p class="hint">
      {t('scrollHelp')}
    </p>
    <p class="hint">
      {t('fingerHelp')}
    </p>
  </div>
{:else if tab === 4}
  {#each keys as pair}<div class="shortcut"><kbd>{shortcut(pair[0])}</kbd><span>{pair[1]}</span></div>{/each}
  <p class="hint">
    {t('keysHelp')}
  </p>
{:else}
  <AppSettings {prefs} {updates} {home} {change} />
{/if}

<style>
  .pedal-key {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    padding: 0 0 8px 28px;
    color: var(--muted);
    font-size: 13px;
  }
  .pedal-key span {
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }
  .pedal-key :global(svg) {
    color: #e5cda3;
  }
  .notation {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
  }
  .notation button {
    min-width: 106px;
  }
  .sections {
    width: 100%;
    margin: 4px 0 16px;
  }
  .sections button {
    flex: 1 1 auto;
    font-size: 13px;
    padding-inline: 7px;
    white-space: normal;
  }
  .section {
    border-top: 1px solid var(--rule);
    margin: 16px 0 12px;
    padding-top: 12px;
  }
  .setting,
  .device,
  .shortcut {
    display: grid;
    grid-template-columns: 190px 1fr 78px;
    gap: 12px;
    align-items: center;
    min-height: 40px;
  }
  .setting output {
    color: var(--muted);
    text-align: right;
  }
  .setting input {
    min-width: 0;
    width: 100%;
  }
  .device {
    grid-template-columns: 118px 1fr;
  }
  .device select {
    min-width: 0;
    width: 100%;
  }
  .current {
    min-width: 0;
    justify-content: space-between;
  }
  .device-info {
    margin-bottom: 0;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 10px;
    cursor: pointer;
    min-height: 40px;
  }
  .check input {
    width: 18px;
    height: 18px;
    margin: 0;
  }
  .shortcut {
    grid-template-columns: 142px 1fr;
    border-bottom: 1px solid var(--rule);
  }
  kbd {
    font: 600 14px Inter;
    color: var(--right);
  }
  .left {
    color: var(--left);
  }
  .right {
    color: var(--right);
  }
</style>
