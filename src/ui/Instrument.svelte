<script lang="ts">
  import { nativeText } from '../nativeText'
  import { t } from '../i18n.svelte'
  import { onMount } from 'svelte'
  import { AudioLines, FolderOpen, RefreshCw, SlidersHorizontal, Volume2 } from '@lucide/svelte'
  import { api } from '../bridge'
  import type { InstrumentStatus, Catalog, Ports, Prefs } from '../types'

  let {
    windows,
    tone = $bindable(),
    ports,
    prefs,
    connecting,
  }: { windows: boolean; tone?: InstrumentStatus; ports: Ports; prefs: Prefs; connecting: boolean } = $props()
  let catalog = $state.raw<Catalog>({ vst: [], midi: [] })
  let vst = $state(''),
    midi = $state(''),
    pending = $state(''),
    problem = $state(''),
    message = $state('')
  let reading = $state(false)
  let request = 0
  let polling = false
  let audition: { id: string; last: number; until: number } | undefined
  let manual = $state(false)
  const working = $derived(connecting || !!pending || !!tone?.loading || !!tone?.editorBusy)
  const loading = $derived(!!tone?.loading)
  const selecting = $derived(pending === 'file' || pending.startsWith('vst-') || pending.startsWith('port-'))
  const isVst = $derived(tone?.id.startsWith('vst-') ?? false)
  const external = $derived(tone?.id.startsWith('port-') ?? false)
  const chosen = $derived(catalog.vst.find((item) => item.id === vst))
  const output = $derived(catalog.midi.find((item) => item.id === midi))
  const feedback = $derived(!!output && (ports.connected === output.label || prefs.device === output.label))

  async function refresh() {
    reading = true
    problem = ''
    try {
      const data = await api.listInstruments()
      catalog = data
      vst =
        data.vst.find((i) => i.id === (manual ? vst : tone?.id))?.id ??
        data.vst.find((i) => i.id === tone?.id)?.id ??
        data.vst.find((i) => i.label.startsWith('Pianoteq'))?.id ??
        ''
      midi = data.midi.find((i) => i.id === midi)?.id ?? data.midi.find((i) => i.id === tone?.id)?.id ?? ''
    } catch (e) {
      problem = String(e)
    } finally {
      reading = false
    }
  }
  async function poll() {
    if (polling || (pending && !selecting)) return
    polling = true
    const id = request
    try {
      const state = await api.instrumentStatus()
      if (id !== request || (pending && !state.loading)) return
      if (tone?.id !== state.id) {
        message = ''
        if (!manual && state.id.startsWith('vst-')) vst = state.id
        if (state.id.startsWith('port-')) midi = state.id
      }
      tone = state
      if (audition && performance.now() >= audition.until) {
        if (state.id === audition.id && state.lastAudio <= audition.last) {
          message = t('silent')
        }
        audition = undefined
      }
    } catch (e) {
      if (id === request) problem = String(e)
    } finally {
      polling = false
    }
  }
  async function act(action: string) {
    if (working && action !== 'cancel' && action !== 'builtin') return
    const id = ++request
    audition = undefined
    problem = ''
    message = ''
    pending = action
    try {
      const result = await api.instrument(action)
      if (id !== request) return
      tone = result
      if ((action === 'file' || action.startsWith('vst-')) && result.id.startsWith('vst-')) {
        vst = result.id
        manual = false
        if (action === 'file') await refresh()
      }
      if (action === 'test') {
        if (prefs.sample > 0 && result.id.startsWith('vst-'))
          audition = { id: result.id, last: result.lastAudio, until: performance.now() + 900 }
        message = prefs.sample === 0 ? t('raiseVolume') : t('testNote')
      }
    } catch (e) {
      if (id === request) problem = String(e)
    } finally {
      if (id === request) {
        pending = ''
        void poll()
      }
    }
  }
  onMount(() => {
    void refresh()
    void poll()
    const timer = setInterval(poll, 320)
    return () => {
      clearInterval(timer)
      request++
    }
  })
</script>

<div class="row sound">
  <AudioLines size={21} />
  <div class="summary" aria-live="polite">
    <strong class="ellipsis" title={tone?.id === 'builtin' ? t('builtin') : tone?.detail || tone?.label}>
      {tone?.loading
        ? t('connecting', {
            name: tone.loading === 'инструмент' ? (windows ? 'VST3' : 'MIDI') : tone.loading,
          })
        : !tone || tone.id === 'builtin'
          ? t('builtin')
          : tone.label}
    </strong>
    <small class="ellipsis">
      {isVst
        ? 'VST3 · ' + (tone?.saved ? t('saved') : tone?.detail.split(' · ').at(-1))
        : external
          ? t('midiOut')
          : 'Upright Piano KW · FreePats'}
    </small>
  </div>
  <button class="secondary" onclick={() => act('test')} disabled={working}>
    <Volume2 size={17} />
    {t('testSound')}
  </button>
</div>
{#if tone?.id && (tone.id !== 'builtin' || loading)}
  <div class="row options">
    {#if tone.editor}
      <button class="secondary" disabled={working} onclick={() => act(tone?.opened ? 'apply' : 'editor')}>
        <SlidersHorizontal size={16} />
        {pending === 'apply'
          ? t('applying')
          : pending === 'editor'
            ? t('opening')
            : tone.opened
              ? t('applyClose')
              : t('pluginWindow')}
      </button>
    {/if}
    <button
      class="secondary"
      disabled={connecting || (!!pending && !loading) || pending === 'cancel'}
      onclick={() => act(loading ? 'cancel' : 'builtin')}
    >
      {loading ? t('cancel') : t('restore')}
    </button>
  </div>
  {#if tone.opened && !loading}<p class="hint">
      {t('editorHelp', { name: tone.label })}
    </p>{/if}
{/if}
{#if problem || tone?.problem}
  <p class="attention" role="alert" title={problem || tone?.problem || undefined}>
    {nativeText(problem || tone?.problem)}
  </p>
{:else if message || working}
  <p class="hint" role="status">
    {loading || selecting ? t('wait') : working ? t('changing') : message}
  </p>
{/if}
<hr />
<div class="row">
  <h3 class="spacer">{windows ? t('plugin') : t('other')}</h3>
  <button
    class="icon"
    title={t('refresh')}
    aria-label={t('refresh')}
    disabled={working || reading}
    onclick={refresh}
  >
    <RefreshCw size={16} />
  </button>
</div>
{#if windows}
  <div class="pick">
    <select
      aria-label={t('plugin')}
      bind:value={vst}
      onchange={() => {
        manual = true
        message = ''
        problem = ''
      }}
      disabled={reading || working}
      title={chosen?.detail}
    >
      <option value="">{reading ? t('scanning') : t('chooseInstrument')}</option>
      {#each catalog.vst as v}<option value={v.id} title={v.detail}>{v.label}</option>{/each}
    </select>
    <button
      class="icon secondary"
      disabled={working}
      aria-label={t('vstFile')}
      title={t('vstFile')}
      onclick={() => act('file')}
    >
      <FolderOpen size={18} />
    </button>
    <button
      class={vst && vst !== tone?.id ? 'primary' : 'secondary'}
      disabled={!vst || working || vst === tone?.id}
      onclick={() => act(vst)}
    >
      {vst && vst === tone?.id ? t('connected') : t('connect')}
    </button>
  </div>
  <p class="hint">
    {#if manual && chosen && chosen.id !== tone?.id && !working}
      {t('chooseHelp', {
        name: chosen.label,
        active: !tone || tone.id === 'builtin' ? t('builtin') : tone.label,
      })}
    {:else}
      {t('trusted')}
    {/if}
  </p>
  <h3>{t('other')}</h3>
{/if}
<div class="pick port">
  <select aria-label={t('virtual')} bind:value={midi} disabled={reading || working}>
    <option value="">{catalog.midi.length ? t('chooseOutput') : t('noOutput')}</option>
    {#each catalog.midi as port}<option value={port.id}>{port.label}</option>{/each}
  </select>
  <button
    class={midi && midi !== tone?.id && !feedback ? 'primary' : 'secondary'}
    aria-label={t('connectOutput')}
    disabled={!midi || working || feedback || midi === tone?.id}
    onclick={() => act(midi)}
  >
    {midi && midi === tone?.id ? t('connected') : t('connect')}
  </button>
</div>
{#if feedback}
  <p class="attention">{t('loopback')}</p>
{:else}
  <p class="hint">
    {t('portHelp')}
  </p>
{/if}
<small>{t('pauseSound')}</small>

<style>
  .sound {
    gap: 12px;
    color: var(--left);
  }
  .sound button {
    color: var(--text);
  }
  .summary {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
  }
  strong {
    font-size: 16px;
    font-weight: 650;
  }
  .options {
    flex-wrap: wrap;
    margin-top: 12px;
  }
  .pick {
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--control) 124px;
    gap: 8px;
    align-items: center;
  }
  .pick.port {
    grid-template-columns: minmax(0, 1fr) 124px;
  }
  select {
    min-width: 0;
    width: 100%;
  }
  .row h3 {
    margin: 0;
  }
  .row:has(h3) {
    margin-bottom: 4px;
  }
  .hint {
    margin: 8px 0 16px;
  }
  .attention {
    overflow-wrap: anywhere;
  }
</style>
