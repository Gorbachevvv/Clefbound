<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import {
    FolderOpen,
    House,
    History,
    Headphones,
    Pause,
    Undo2,
    ListMusic,
    BookOpen,
    FoldHorizontal,
    RectangleHorizontal,
  } from '@lucide/svelte'
  import type { Song, Practice, Prefs, Snapshot, Part, Edit, Note, Summary } from '../types'
  import { active, barAt, clockText, handName, preciseTime } from '../types'
  import { noteName, clamp, WHITES } from '../scene/geometry'
  import { rangeIssue } from '../lesson'
  import type { View } from '../scene/geometry'
  import Panel from './Panel.svelte'
  let {
    name,
    anchor,
    point,
    song,
    opts,
    prefs,
    snap,
    history,
    note,
    undo,
    view,
    minKeys,
    editing,
    close,
    choose,
    open,
    home,
    seek,
    configure,
    volume,
    changeView,
    fit,
    edit,
    preview,
    selectNote,
    startStage,
    connected,
  }: {
    connected: boolean
    name: string
    anchor: HTMLElement | null
    point?: { x: number; y: number }
    song: Song
    opts: Practice
    prefs: Prefs
    snap: Snapshot
    history: Summary[]
    note?: Note
    undo: boolean
    view: View
    minKeys: number
    editing: boolean
    close: () => void
    choose: (name: string) => void
    open: (kind: string) => void
    home: () => void
    seek: (p: number, keep?: boolean) => void
    configure: (patch: Partial<Practice>) => void
    volume: (patch: Partial<Prefs>) => void
    changeView: (v: View) => void
    fit: () => void
    edit: (e: Edit) => Promise<void>
    preview: (n: number | null) => void
    selectNote: (n: Note) => void
    startStage: (n: number, range?: [number, number]) => void
  } = $props()
  const parts: Part[] = ['auto', 'left', 'right', 'back', 'off']
  const hands: Part[] = ['auto', 'left', 'right']
  const titles: Record<string, string> = {
    file: 'Пьеса',
    bar: 'Такт и фрагмент',
    speed: 'Скорость',
    parts: 'Какие руки играете вы',
    tracks: 'Дорожки и каналы',
    zoom: 'Клавиатура',
    note: 'Аппликатура',
    join: 'Соединить руки',
    history: 'Последние проходы',
    notes: 'Ноты в такте',
  }
  const wide = $derived(['tracks', 'history', 'notes', 'join'].includes(name))
  const now = $derived(barAt(song, snap.pos))
  let measure = $state(1),
    a = $state(1),
    b = $state(2)
  const invalid = $derived(rangeIssue(a, b, song.bars.length))
  let rangePart = $state<Part>('auto')
  let hand = $state<Part>('auto'),
    finger = $state(0)
  let velocity = $state(75)
  const locked = $derived(active(snap) && (opts.mode === 'timed' || opts.stage > 0))
  const conflicts = $derived(song.notes.filter((n) => n.conflict))
  const barNotes = $derived(song.notes.filter((n) => n.bar === measure - 1))
  const prefill = () => {
    measure = now + 1
    a = barAt(song, opts.a) + 1
    b = barAt(song, Math.max(0, opts.b - 0.01)) + 1
    if (name === 'join' && b - a > 1 && !opts.looping) {
      a = now + 1
      b = Math.min(song.bars.length, a + 1)
    }
    if (note) {
      hand = note.part
      finger = note.finger
    }
    velocity = opts.speed
  }
  onMount(() => untrack(prefill))
  function pickBar(e: SubmitEvent) {
    e.preventDefault()
    const p = song.bars[measure - 1]
    if (p) {
      seek(p.start, active(snap))
      close()
    }
  }
  function range(): [number, number] {
    return [song.bars[a - 1].start, song.bars[b - 1].end]
  }
  function applyRange(looping: boolean) {
    if (invalid) return
    const [start, end] = range()
    configure({ a: start, b: end, looping })
    close()
  }
  function zoom(count: number) {
    const first = clamp(Math.round(view.first + (view.count - count) / 2), 0, WHITES - count)
    changeView({ first, count })
  }
  function partLabel(p: Part) {
    return p === 'auto' ? 'Авто' : handName[p]
  }
  async function pin(reset = false) {
    if (!note) return
    await edit({
      type: 'note',
      id: note.id,
      part: reset ? 'auto' : hand,
      finger: reset || (hand !== 'left' && hand !== 'right') ? 0 : finger,
    })
    close()
  }
</script>

{#snippet measureRange()}
  <div class="row range-inputs">
    <label>
      С такта <input
        type="number"
        min="1"
        max={song.bars.length}
        step="1"
        required
        aria-invalid={!!invalid}
        bind:value={a}
      />
    </label>
    <label>
      По такт <input
        type="number"
        min={a || 1}
        max={song.bars.length}
        step="1"
        required
        aria-invalid={!!invalid}
        bind:value={b}
      />
    </label>
  </div>
  {#if invalid}<p class="attention" role="alert">{invalid}</p>{/if}
{/snippet}
{#snippet undoButton()}
  <button
    class="secondary"
    disabled={!undo || editing}
    onclick={async () => {
      await edit({ type: 'undo' })
      if (name === 'note' && note) {
        hand = note.part
        finger = note.finger
      }
    }}
  >
    <Undo2 size={16} /> Отменить правку
  </button>
{/snippet}
<Panel
  title={name === 'note' && note
    ? noteName(note.pitch, prefs.noteNames, prefs.showSheet ? song.bars[note.bar].fifths : undefined) +
      ' · Такт ' +
      (note.bar + 1)
    : (titles[name] ?? 'Урок')}
  width={wide ? 592 : name === 'parts' ? 392 : 356}
  anchor={wide ? null : anchor}
  {point}
  {close}
>
  {#if name === 'file'}
    <p class="filename">{song.title}</p>
    <div class="items">
      <button onclick={() => open('open')}><FolderOpen size={18} /> Открыть MIDI</button>
      <button onclick={() => choose('tracks')}><ListMusic size={18} /> Дорожки и каналы</button>
      <button onclick={() => choose('notes')}><BookOpen size={18} /> Изменить аппликатуру</button>
      <button onclick={() => choose('history')}><History size={18} /> История занятий</button>
      <button onclick={home}><House size={18} /> На главный экран</button>
    </div>
    {#each song.alerts as alert}<p class="hint">{alert}</p>{/each}
  {:else if name === 'bar'}
    <form class="row" onsubmit={pickBar}>
      <input
        aria-label="Номер такта"
        data-start
        type="number"
        min="1"
        max={song.bars.length}
        step="1"
        bind:value={measure}
        required
      />
      <span class="muted">из {song.bars.length}</span>
      <div class="spacer"></div>
      <button class="primary">Перейти</button>
    </form>
    <p class="hint">
      {clockText(snap.pos)} из {clockText(song.duration)} · Размер {song.bars[now].beats}/{song.bars[now]
        .denom}
    </p>
    <hr />
    {@render measureRange()}
    <div class="actions">
      <button disabled={!!invalid} class="secondary" onclick={() => applyRange(false)}>Выделить</button>
      <button disabled={!!invalid} class="primary" onclick={() => applyRange(true)}>Повторять</button>
    </div>
    <p class="hint">A и B задают начало и конец отрезка. Клавиша R начинает заново.</p>
  {:else if name === 'speed'}
    <div class="row">
      <input
        class="slider"
        aria-label="Скорость"
        data-start
        type="range"
        min="25"
        max="150"
        step="1"
        value={velocity}
        disabled={locked}
        oninput={(e) => {
          velocity = e.currentTarget.valueAsNumber
          configure({ speed: velocity })
        }}
      /><strong>{velocity}%</strong>
    </div>
    <div class="row presets">
      {#each [25, 50, 75, 100, 125, 150] as v}<button
          disabled={locked}
          aria-pressed={velocity === v}
          onclick={() => {
            velocity = v
            configure({ speed: v })
          }}
        >
          {v}
        </button>{/each}
    </div>
    <p class="hint">
      {locked
        ? 'Чтобы изменить скорость между проходами, нажмите паузу.'
        : 'Высота звука остаётся прежней. 100% — исходный темп.'}
    </p>
  {:else if name === 'parts'}
    <div class="group wide">
      {#each hands as h}<button
          aria-pressed={opts.hand === h}
          onclick={() => {
            configure({ hand: h, stage: 0, preview: null })
            close()
          }}
        >
          {handName[h]}
        </button>{/each}
    </div>
    <label class="volume">
      Вторая партия <input
        type="range"
        min="0"
        max="100"
        step="1"
        value={Math.round(prefs.backing * 100)}
        oninput={(e) => volume({ backing: e.currentTarget.valueAsNumber / 100 })}
      />
      {Math.round(prefs.backing * 100)}%
    </label>
    <div class="items">
      <button onclick={() => choose('tracks')}><ListMusic size={18} /> Назначить дорожки и каналы</button>
      <button onclick={() => choose('notes')}><BookOpen size={18} /> Изменить аппликатуру</button>
    </div>
  {:else if name === 'zoom'}
    <div class="items">
      <button
        onclick={() => {
          fit()
          close()
        }}
      >
        <FoldHorizontal size={18} /> Уместить фрагмент
      </button>
      <button
        onclick={() => {
          zoom(52)
          close()
        }}
      >
        <RectangleHorizontal size={18} /> Все 88 клавиш
      </button>
    </div>
    <label class="line">
      Приближение <input
        type="range"
        min={minKeys}
        max="52"
        value={52 + minKeys - view.count}
        oninput={(e) => zoom(52 + minKeys - e.currentTarget.valueAsNumber)}
      />
    </label>
    <label class="line">
      Сдвиг <input
        type="range"
        min="0"
        max={52 - view.count}
        value={view.first}
        disabled={view.count >= 52}
        oninput={(e) => changeView({ first: e.currentTarget.valueAsNumber, count: view.count })}
      />
    </label>
    <p class="hint">Во время игры диапазон закреплён.</p>
  {:else if name === 'tracks'}
    <p class="hint">
      Прослушайте нужный канал. При автоматическом разделении учитываются соседние голоса, аккорды и положение
      рук.
    </p>
    <div class="lanes">
      {#each song.lanes as lane}
        <div class="row lane">
          <button
            class="icon"
            title={opts.preview === lane.id
              ? 'Прекратить прослушивание'
              : 'Прослушать канал ' + (lane.channel + 1)}
            onclick={() => preview(opts.preview === lane.id ? null : lane.id)}
          >
            {#if opts.preview === lane.id}<Pause size={17} />{:else}<Headphones size={17} />{/if}
          </button>
          <div class="ellipsis spacer">
            {lane.name}<small class="block">
              Дорожка {lane.track + 1} · Канал {lane.channel + 1} · Нот {lane.count}
            </small>
          </div>
          <select
            aria-label={'Дорожка ' + (lane.track + 1) + ', канал ' + (lane.channel + 1)}
            disabled={editing}
            value={lane.choice}
            onchange={(e) => edit({ type: 'lane', id: lane.id, part: e.currentTarget.value as Part })}
          >
            {#each parts as p}<option value={p}>
                {p === 'auto'
                  ? 'Авто · ' + (lane.guess === 'auto' ? 'Разделить' : partLabel(lane.guess))
                  : partLabel(p)}
              </option>{/each}
          </select>
        </div>
      {/each}
    </div>
    <h3>Назначить весь отрезок A–B</h3>
    <div class="row range-edit">
      <select aria-label="Партия отрезка" bind:value={rangePart}>
        {#each parts as p}<option value={p}>{partLabel(p)}</option>{/each}
      </select>
      <button
        class="secondary"
        disabled={editing}
        onclick={() => edit({ type: 'range', a: opts.a, b: opts.b, part: rangePart })}
      >
        Применить к отрезку
      </button>
    </div>
    {#if conflicts.length}<button class="attention" onclick={() => selectNote(conflicts[0])}>
        Спорных нот · {conflicts.length}. Исправить первую
      </button>{/if}
    <div class="actions">{@render undoButton()}<button class="primary" onclick={close}>Готово</button></div>
  {:else if name === 'note' && note}
    <p class="hint">{song.lanes[note.lane].name} · Канал {song.lanes[note.lane].channel + 1}</p>
    {#if note.conflict}<p class="attention">
        Такое сочетание трудно взять одной рукой. Перенесите ноту в другую партию или освободите занятый
        палец.
      </p>{/if}
    <label class="line">
      Партия<select bind:value={hand}>
        {#each parts as p}<option value={p}>{partLabel(p)}</option>{/each}
      </select>
    </label>
    {#if hand === 'left' || hand === 'right'}
      <h3>Палец</h3>
      <div class="group wide">
        {#each [0, 1, 2, 3, 4, 5] as n}<button aria-pressed={finger === n} onclick={() => (finger = n)}>
            {n || 'Авто'}
          </button>{/each}
      </div>
      <p class="hint">1 — большой, 5 — мизинец. Предложенная аппликатура допускает другие варианты.</p>
    {/if}
    <div class="actions">
      <button class="secondary" disabled={editing} onclick={() => pin(true)}>Сбросить</button><button
        disabled={editing}
        class="primary"
        onclick={() => pin()}
      >
        Закрепить
      </button>
    </div>
    {#if undo}<div class="actions">{@render undoButton()}</div>{/if}
  {:else if name === 'notes'}
    <label class="row">
      Такт <input type="number" min="1" max={song.bars.length} bind:value={measure} /> из {song.bars.length}
    </label>
    <p class="hint">Выберите ноту здесь или нажмите на её полоску во время паузы.</p>
    <div class="note-list">
      {#each barNotes as n}
        <button onclick={() => selectNote(n)}>
          <b>
            {noteName(n.pitch, prefs.noteNames, prefs.showSheet ? song.bars[n.bar].fifths : undefined)}
          </b><span>{preciseTime(n.start)}</span><span>
            {partLabel(n.part)}
          </span><span class={{ conflict: n.conflict }}>
            {n.conflict ? 'Проверить' : n.finger ? 'Палец ' + n.finger + (n.pinned ? ' · задан' : '') : '—'}
          </span>
        </button>
      {:else}<p class="hint">В этом такте нет новых нот.</p>{/each}
    </div>
    <div class="actions">{@render undoButton()}<button class="primary" onclick={close}>Готово</button></div>
  {:else if name === 'join'}
    <p>
      Послушайте обе партии, сыграйте каждую по отдельности и соедините их с ожиданием. В конце проверьте себя
      без остановок.
    </p>
    <div class="row presets">
      <button
        class="secondary"
        onclick={() => {
          a = now + 1
          b = a
        }}
      >
        Этот такт
      </button>
      <button
        class="secondary"
        onclick={() => {
          a = now + 1
          b = Math.min(song.bars.length, a + 1)
        }}
      >
        Этот и следующий
      </button>
    </div>
    {@render measureRange()}
    <p class="hint">
      Для первого прохода вместе предложим 50% исходной скорости. Каждый этап можно повторить или пропустить.
    </p>
    {#if !connected}
      <div class="midi-help">
        <p class="hint">
          Показ работает без инструмента. Для игры с ожиданием подключите пианино по USB-MIDI.
        </p>
        <button class="secondary" onclick={() => choose('settings')}>Проверить MIDI</button>
      </div>
    {/if}
    <div class="actions">
      <button disabled={!!invalid} class="secondary" onclick={() => startStage(4, range())}>
        Сразу вместе
      </button>
      <button disabled={!!invalid} class="primary" onclick={() => startStage(1, range())}>
        Начать с показа
      </button>
    </div>
  {:else if name === 'history'}
    {#each history.toReversed() as record}
      <div class="history-line">
        <span>
          {new Date(record.date * 1000).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}
        </span>
        <span>Т. {barAt(song, record.start) + 1}–{barAt(song, record.end - 0.01) + 1}</span>
        <span>{handName[record.part]}</span>
        <span>{record.speed}%</span><strong>{record.percent}% вовремя</strong>
      </div>
    {:else}<p class="hint">Здесь появятся результаты после первого прохода в режиме «В темпе».</p>{/each}
  {/if}
</Panel>

<style>
  .filename {
    overflow-wrap: anywhere;
    font-weight: 650;
    margin-bottom: 12px;
  }
  .items {
    display: grid;
    gap: 4px;
  }
  .items button {
    justify-content: flex-start;
    padding: 0 8px;
    gap: 12px;
  }
  .items :global(svg) {
    color: var(--muted);
  }
  .wide {
    display: flex;
    width: 100%;
  }
  .wide button {
    flex: 1;
  }
  .range-inputs {
    gap: 16px;
    margin-block: 12px;
  }
  .range-inputs label,
  .line,
  .volume {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    white-space: nowrap;
  }
  .range-inputs label {
    flex: 1;
  }
  .line,
  .volume {
    margin: 16px 0;
  }
  .slider,
  .line input,
  .volume input {
    flex: 1;
    min-width: 0;
  }
  .presets {
    gap: 4px;
    margin-block: 12px;
  }
  .presets button {
    flex: 1;
    padding-inline: 8px;
  }
  .lanes,
  .note-list {
    overflow: auto;
    max-height: 34vh;
    min-height: 44px;
    margin-block: 12px;
  }
  .lane {
    padding-block: 10px;
    border-bottom: 1px solid var(--rule);
  }
  .lane select {
    width: 205px;
  }
  .block {
    display: block;
  }
  .range-edit {
    margin-block: 12px;
  }
  .midi-help {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .history-line,
  .note-list button {
    display: grid;
    padding: 12px 4px;
    gap: 8px;
    align-items: center;
    width: 100%;
    text-align: left;
  }
  .history-line {
    grid-template-columns: 1.6fr 1fr 1fr 0.65fr 1.4fr;
    font-size: 13px;
    border-bottom: 1px solid var(--rule);
  }
  .history-line strong {
    color: var(--left);
  }
  .note-list button {
    grid-template-columns: 76px 92px 1fr 140px;
  }
  .note-list span:last-child {
    color: var(--muted);
  }
  .note-list span.conflict:last-child {
    color: var(--error);
  }
</style>
