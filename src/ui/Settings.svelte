<script lang="ts">
  import { onMount } from 'svelte'
  import { ChevronRight } from '@lucide/svelte'
  import Instrument from './Instrument.svelte'
  import type { InstrumentStatus } from '../types'
  import { api } from '../bridge'
  import type { AudioStatus, Ports, Prefs } from '../types'
  import { noteName } from '../scene/geometry'
  let {
    prefs,
    ports,
    pitch,
    audio,
    change,
  }: {
    prefs: Prefs
    ports: Ports
    pitch: number
    audio?: AudioStatus
    change: (patch: Partial<Prefs>) => void
  } = $props()
  let tab = $state(0),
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
  const tabs = ['MIDI и звук', 'Тембр', 'Урок', 'Вид', 'Клавиши']
  const keys = [
    ['Пробел', 'Играть или поставить на паузу'],
    ['←  →', 'Перейти на такт назад или вперёд'],
    ['Shift + ←  →', 'Перейти к отдельному вступлению'],
    ['A / Ф', 'Задать начало с текущего такта'],
    ['B / И', 'Задать конец после текущего такта'],
    ['R / К', 'Сыграть выделенный отрезок снова'],
    ['N / Т', 'Перейти на следующий этап урока'],
    ['S / Ы', 'Показать или скрыть нотный стан'],
    ['Ctrl + Z / Я', 'Отменить правку аппликатуры в паузе'],
    ['Ctrl + O / Щ', 'Открыть файл MIDI'],
    ['F11', 'Включить или выключить полный экран'],
    ['Esc', 'Закрыть панель, отменить перемотку или выйти из полного экрана'],
  ]
  onMount(() => {
    void api
      .listDrivers()
      .then((v) => (drivers = v))
      .catch(() => {})
    const load = () => {
      void api
        .instrumentStatus()
        .then((v) => (tone = v))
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
<div class="group sections" role="group" aria-label="Раздел настроек">
  {#each tabs as title, i}<button aria-pressed={i === tab} onclick={() => (tab = i)}>{title}</button>{/each}
</div>
{#if tab === 0}
  <label class="device">
    Вход MIDI
    <select value={prefs.device} onchange={(e) => change({ device: e.currentTarget.value })}>
      <option value="">Автоматически</option>
      {#each ports.names as name}<option
          value={name}
          disabled={tone?.id.startsWith('port-') && tone.label === name}
        >
          {name}
        </option>{/each}
      {#if prefs.device && prefs.device !== '-' && !ports.names.includes(prefs.device)}
        <option value={prefs.device}>{prefs.device} · отключён</option>
      {/if}
      <option value="-">Не использовать</option>
    </select>
  </label>
  <p class="hint">
    {ports.problem ??
      (ports.connected
        ? pitch >= 0
          ? ports.connected + ' · ' + noteName(pitch, prefs.noteNames)
          : ports.connected + ' · Нажмите любую клавишу'
        : prefs.device === '-'
          ? 'Приём MIDI выключен. Выберите вход или автоматический поиск.'
          : 'Подключите инструмент по USB. Вход появится автоматически.')}
  </p>
  <div class="device">
    <span>Тембр</span>
    <button class="current secondary" onclick={() => (tab = 1)}>
      <span class="ellipsis">
        {tone?.loading ? 'Подключаем ' + tone.loading + '…' : (tone?.label ?? 'Встроенное пианино')}
      </span>
      <ChevronRight size={16} />
    </button>
  </div>
  <div class="section">
    {@render checkbox('monitor', 'Озвучивать мои нажатия на ПК')}
    <p class="hint">
      Если слышно само пианино, оставьте переключатель выключенным. Для звука только на ПК включите его и
      вручную отключите Local Control на Casio.
    </p>
    {@render slider('sample', 'Образец', 0, 100, 1, '%', 100)}
    {@render slider('backing', 'Вторая партия', 0, 100, 1, '%', 100)}
    {@render slider('live', 'Мои ноты', 0, 100, 1, '%', 100, !prefs.monitor)}
    {@render slider('click', 'Метроном и отсчёт', 0, 100, 1, '%', 100)}
  </div>
  <label class="device">
    Выход ПК
    <select
      aria-label="Выход ПК"
      disabled={connecting || !!tone?.loading}
      value={device?.driver ?? ''}
      onchange={(e) => void changeOutput(e.currentTarget.value)}
    >
      <option value="">По умолчанию в Windows · WASAPI</option>
      {#each drivers as name}<option value={name}>{name}</option>{/each}
    </select>
  </label>
  {#if driverIssue || device?.problem}<p class="attention" role="alert">
      {driverIssue || device?.problem}
    </p>{/if}
  {#if !device?.rate || connecting}<p class="hint">Подключаем звуковой выход…</p>
  {:else}
    <p class="hint device-info">{device.device} · {device.rate / 1000} кГц · {device.frames} отсч.</p>
  {/if}
{:else if tab === 1}
  <div class="section">
    {@render checkbox('monitor', 'Озвучивать мои нажатия на ПК')}
    {@render slider('live', 'Мои ноты', 0, 100, 1, '%', 100, !prefs.monitor)}
  </div>
  <Instrument bind:tone {ports} {prefs} />
{:else if tab === 2}
  {@render slider('count', 'Отсчёт перед игрой', 0, 8, 1, ' уд.')}
  {@render slider('loopCount', 'Перед повтором', 0, 8, 1, ' уд.')}
  {@render slider('tolerance', 'Допуск попадания', 40, 350, 5, ' мс')}
  <p class="hint">
    При частых повторах одной клавиши программа сужает допуск, чтобы различать соседние удары.
  </p>
  <div class="section">
    <h3>Синхронизация</h3>
    {@render slider('audioOffset', 'Задержать образец', -200, 200, 1, ' мс')}
    {@render slider('visualOffset', 'Опережение картинки', -250, 250, 1, ' мс')}
    {@render slider('scoreOffset', 'Вычесть из ввода', -300, 300, 1, ' мс')}
    <p class="hint">
      Если звук приходит раньше движения, увеличьте опережение картинки. Если все точные удары отмечены как
      поздние, постепенно увеличьте поправку ввода.
    </p>
    <button class="secondary" onclick={() => change({ audioOffset: 0, visualOffset: 0, scoreOffset: 0 })}>
      Обнулить смещения
    </button>
  </div>
{:else if tab === 3}
  {@render checkbox('showSheet', 'Нотный стан над падающими нотами')}
  <div class="notation">
    <span id="sheet-title">Фон нотного стана</span>
    <div class="group" role="group" aria-labelledby="sheet-title">
      <button aria-pressed={!prefs.lightSheet} onclick={() => change({ lightSheet: false })}>
        Графитовый
      </button>
      <button aria-pressed={prefs.lightSheet} onclick={() => change({ lightSheet: true })}> Светлый </button>
    </div>
  </div>
  <p class="hint">
    В уроке нажмите S / Ы, чтобы показать или скрыть ноты. Щелчок по ноте переносит к её вступлению.
  </p>
  <hr />
  <div class="notation">
    <span id="names-title">Названия нот</span>
    <div class="group" role="group" aria-labelledby="names-title">
      {#each ['solfege', 'letters'] as style}
        <button
          aria-pressed={prefs.noteNames === style}
          onclick={() => change({ noteNames: style === 'letters' ? 'letters' : 'solfege' })}
        >
          {style === 'letters' ? 'C, D, E' : 'До, Ре, Ми'}
        </button>
      {/each}
    </div>
  </div>
  {@render checkbox('showNoteNames', 'Названия на падающих нотах')}
  {@render checkbox('hands', 'Показывать руки')}
  {@render slider('opacity', 'Непрозрачность кистей', 12, 100, 1, '%', 100, !prefs.hands)}
  {@render checkbox('digits', 'Номера пальцев')}
  {@render checkbox('guides', 'Соединять одновременные вступления')}
  {@render checkbox('effects', 'Тени и отблеск при нажатии')}
  <div class="section">
    <h3>Подсказки</h3>
    <p class="hint">
      В подсказках {noteName(60, prefs.noteNames)} обозначает до первой октавы. Знак ♯ означает диез, ♭ — бемоль.
    </p>
    <p class="hint">
      <b class="left">Зелёные ноты</b> играет левая рука, <b class="right">голубые</b> — правая. Штрих показывает
      сторону руки. Большой палец обозначен цифрой 1, мизинец — 5.
    </p>
    <p class="hint">
      Контур на клавише означает ожидание, заливка — нажатие. Терракотовая отметка показывает лишнюю ноту.
    </p>
    <p class="hint">
      Колесо вверх над нотами перематывает вперёд, вниз — назад. Ноты можно тянуть мышью. С Shift движение в
      пять раз точнее.
    </p>
    <p class="hint">
      На паузе наведите указатель на ноту для подсказки или нажмите, чтобы сменить палец. MIDI не сообщает,
      каким пальцем вы играете.
    </p>
  </div>
{:else}
  {#each keys as pair}<div class="shortcut"><kbd>{pair[0]}</kbd><span>{pair[1]}</span></div>{/each}
  <p class="hint">
    Работают физические клавиши в русской и английской раскладках. На шкале Tab выбирает позицию, A или B, а
    стрелки меняют их на одну долю. Удерживайте Shift при перетаскивании, чтобы ставить границы без привязки.
  </p>
{/if}

<style>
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
    flex: 1;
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
    grid-template-columns: 190px 1fr 64px;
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
    grid-template-columns: 104px 1fr;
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
