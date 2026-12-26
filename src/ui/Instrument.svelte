<script lang="ts">
  import { onMount } from 'svelte'
  import { AudioLines, FolderOpen, RefreshCw, SlidersHorizontal, Volume2 } from '@lucide/svelte'
  import { api } from '../bridge'
  import type { InstrumentStatus, Catalog, Ports, Prefs } from '../types'

  let { tone = $bindable(), ports, prefs }: { tone?: InstrumentStatus; ports: Ports; prefs: Prefs } = $props()
  let catalog = $state.raw<Catalog>({ vst: [], midi: [] })
  let vst = $state(''),
    midi = $state(''),
    pending = $state(''),
    problem = $state(''),
    message = $state('')
  let reading = $state(false)
  let request = 0
  const working = $derived(!!pending || !!tone?.loading)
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
        data.vst.find((i) => i.id === vst)?.id ??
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
  async function act(action: string) {
    const id = ++request
    problem = ''
    message = ''
    pending = action
    try {
      const result = await api.instrument(action)
      if (id !== request) return
      tone = result
      if (action === 'file' && result.id.startsWith('vst-')) {
        vst = result.id
        await refresh()
      }
      if (action === 'test')
        message =
          prefs.sample === 0
            ? 'Увеличьте громкость образца во вкладке «MIDI и звук».'
            : 'Проверочная нота — До4 (C4).'
    } catch (e) {
      if (id === request) problem = String(e)
    } finally {
      if (id === request) pending = ''
    }
  }
  onMount(() => {
    void refresh()
    const timer = setInterval(() => {
      if (pending) return
      void api
        .instrumentStatus()
        .then((v) => (tone = v))
        .catch(() => {})
    }, 380)
    return () => {
      clearInterval(timer)
      request++
    }
  })
</script>

<div class="row sound">
  <AudioLines size={21} />
  <div class="summary" aria-live="polite">
    <strong class="ellipsis" title={tone?.detail || tone?.label}>
      {tone?.loading ? 'Подключаем ' + tone.loading + '…' : (tone?.label ?? 'Встроенное пианино')}
    </strong>
    <small class="ellipsis">
      {isVst
        ? 'VST3 · ' + (tone?.saved ? 'Тембр сохранён' : tone?.detail.split(' · ').at(-1))
        : external
          ? 'Выход MIDI · каналы 1–3'
          : 'Upright Piano KW · FreePats'}
    </small>
  </div>
  <button class="secondary" onclick={() => act('test')} disabled={working}>
    <Volume2 size={17} /> Проверить звук
  </button>
</div>
{#if tone?.id && (tone.id !== 'builtin' || working)}
  <div class="row options">
    {#if tone.editor}
      <button class="secondary" disabled={working} onclick={() => act(tone?.opened ? 'apply' : 'editor')}>
        <SlidersHorizontal size={16} />
        {tone.opened ? 'Применить и закрыть' : 'Окно плагина'}
      </button>
    {/if}
    <button class="secondary" disabled={pending === 'builtin'} onclick={() => act('builtin')}>
      {working ? 'Отменить подключение' : 'Вернуть встроенное'}
    </button>
  </div>
  {#if tone.opened}<p class="hint">
      Выберите звук в окне инструмента. Закройте его, чтобы применить тембр ко всем партиям.
    </p>{/if}
{/if}
{#if problem || tone?.problem}
  <p class="attention" role="alert">{problem || tone?.problem}</p>
{:else if message || working}
  <p class="hint" role="status">{working ? 'Подождите, пока инструмент загрузится.' : message}</p>
{/if}
<hr />
<div class="row">
  <h3 class="spacer">Плагин VST3</h3>
  <button
    class="icon"
    title="Обновить список"
    aria-label="Обновить список"
    disabled={working || reading}
    onclick={refresh}
  >
    <RefreshCw size={16} />
  </button>
</div>
<div class="pick">
  <select aria-label="Плагин VST3" bind:value={vst} disabled={reading || working} title={chosen?.detail}>
    <option value="">{reading ? 'Поиск плагинов…' : 'Выберите инструмент'}</option>
    {#each catalog.vst as v}<option value={v.id} title={v.detail}>{v.label}</option>{/each}
  </select>
  <button
    class="icon secondary"
    disabled={working}
    aria-label="Выбрать файл VST3"
    title="Выбрать файл VST3"
    onclick={() => act('file')}
  >
    <FolderOpen size={18} />
  </button>
  <button
    class={vst && vst !== tone?.id ? 'primary' : 'secondary'}
    disabled={!vst || working || vst === tone?.id}
    onclick={() => act(vst)}
  >
    {vst && vst === tone?.id ? 'Подключён' : 'Подключить'}
  </button>
</div>
<p class="hint">
  Выбирайте только знакомые инструменты x64. В списке могут быть и эффекты. Отдельно запускать Pianoteq не
  нужно.
</p>
<h3>Другое приложение</h3>
<div class="pick port">
  <select aria-label="Программный выход MIDI" bind:value={midi} disabled={reading || working}>
    <option value="">{catalog.midi.length ? 'Выберите выход MIDI' : 'Нет программных выходов'}</option>
    {#each catalog.midi as port}<option value={port.id}>{port.label}</option>{/each}
  </select>
  <button
    class={midi && midi !== tone?.id && !feedback ? 'primary' : 'secondary'}
    aria-label="Подключить выход MIDI"
    disabled={!midi || working || feedback || midi === tone?.id}
    onclick={() => act(midi)}
  >
    {midi && midi === tone?.id ? 'Подключён' : 'Подключить'}
  </button>
</div>
{#if feedback}
  <p class="attention">Этот порт уже принимает нажатия. Выберите другой выход.</p>
{:else}
  <p class="hint">
    Выберите здесь виртуальный порт, а в приложении — его вход и все каналы. Метроном останется в Clefbound.
    На Casio ноты не отправляются.
  </p>
{/if}
<small>Смена инструмента и проверка звука ставят урок на паузу.</small>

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
