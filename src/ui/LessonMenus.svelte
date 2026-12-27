<script lang="ts">
  import { nativeText, laneName } from '../nativeText'
  import { t } from '../i18n.svelte'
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
  const titles: Record<string, string> = $derived({
    file: t('piece'),
    bar: t('range'),
    speed: t('speed'),
    parts: t('yourHands'),
    tracks: t('tracks'),
    zoom: t('keyboard'),
    note: t('fingering'),
    join: t('join'),
    history: t('recent'),
    notes: t('notesInBar'),
  })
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
    return p === 'auto' ? t('auto') : handName(p)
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
      {t('from')}
      <input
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
      {t('to')}
      <input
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
    <Undo2 size={16} />
    {t('undo')}
  </button>
{/snippet}
<Panel
  title={name === 'note' && note
    ? noteName(note.pitch, prefs.noteNames, prefs.showSheet ? song.bars[note.bar].fifths : undefined) +
      ' · ' +
      t('bar') +
      ' ' +
      (note.bar + 1)
    : (titles[name] ?? t('lesson'))}
  width={wide ? 592 : name === 'parts' ? 392 : 356}
  anchor={wide ? null : anchor}
  {point}
  {close}
>
  {#if name === 'file'}
    <p class="filename">{song.demo ? t('demo') : song.title}</p>
    <div class="items">
      <button onclick={() => open('open')}><FolderOpen size={18} /> {t('openMidi')}</button>
      <button onclick={() => choose('tracks')}><ListMusic size={18} /> {t('tracks')}</button>
      <button onclick={() => choose('notes')}><BookOpen size={18} /> {t('editFingers')}</button>
      <button onclick={() => choose('history')}><History size={18} /> {t('history')}</button>
      <button onclick={home}><House size={18} /> {t('home')}</button>
    </div>
    {#each song.alerts as alert}<p class="hint">{nativeText(alert)}</p>{/each}
  {:else if name === 'bar'}
    <form class="row" onsubmit={pickBar}>
      <input
        aria-label={t('barNumber')}
        data-start
        type="number"
        min="1"
        max={song.bars.length}
        step="1"
        bind:value={measure}
        required
      />
      <span class="muted">{t('of')} {song.bars.length}</span>
      <div class="spacer"></div>
      <button class="primary">{t('go')}</button>
    </form>
    <p class="hint">
      {clockText(snap.pos)}
      {t('of')}
      {clockText(song.duration)} · {t('meter')}
      {song.bars[now].beats}/{song.bars[now].denom}
    </p>
    <hr />
    {@render measureRange()}
    <div class="actions">
      <button disabled={!!invalid} class="secondary" onclick={() => applyRange(false)}>{t('select')}</button>
      <button disabled={!!invalid} class="primary" onclick={() => applyRange(true)}>{t('loopIt')}</button>
    </div>
    <p class="hint">{t('rangeHelp')}</p>
  {:else if name === 'speed'}
    <div class="row">
      <input
        class="slider"
        aria-label={t('speed')}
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
      {locked ? t('speedLocked') : t('speedHelp')}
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
          {handName(h)}
        </button>{/each}
    </div>
    <label class="volume">
      {t('backing')}
      <input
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
      <button onclick={() => choose('tracks')}><ListMusic size={18} /> {t('assignTracks')}</button>
      <button onclick={() => choose('notes')}><BookOpen size={18} /> {t('editFingers')}</button>
    </div>
  {:else if name === 'zoom'}
    <div class="items">
      <button
        onclick={() => {
          fit()
          close()
        }}
      >
        <FoldHorizontal size={18} />
        {t('fit')}
      </button>
      <button
        onclick={() => {
          zoom(52)
          close()
        }}
      >
        <RectangleHorizontal size={18} />
        {t('allKeys')}
      </button>
    </div>
    <label class="line">
      {t('magnify')}
      <input
        type="range"
        min={minKeys}
        max="52"
        value={52 + minKeys - view.count}
        oninput={(e) => zoom(52 + minKeys - e.currentTarget.valueAsNumber)}
      />
    </label>
    <label class="line">
      {t('pan')}
      <input
        type="range"
        min="0"
        max={52 - view.count}
        value={view.first}
        disabled={view.count >= 52}
        oninput={(e) => changeView({ first: e.currentTarget.valueAsNumber, count: view.count })}
      />
    </label>
    <p class="hint">{t('fixed')}</p>
  {:else if name === 'tracks'}
    <p class="hint">
      {t('tracksHelp')}
    </p>
    <div class="lanes">
      {#each song.lanes as lane}
        <div class="row lane">
          <button
            class="icon"
            title={opts.preview === lane.id ? t('stopPreview') : t('preview') + ' ' + (lane.channel + 1)}
            onclick={() => preview(opts.preview === lane.id ? null : lane.id)}
          >
            {#if opts.preview === lane.id}<Pause size={17} />{:else}<Headphones size={17} />{/if}
          </button>
          <div class="ellipsis spacer">
            {laneName(lane, song.demo)}<small class="block">
              {t('track')}
              {lane.track + 1} · {t('channel')}
              {lane.channel + 1} · {t('noteCount')}
              {lane.count}
            </small>
          </div>
          <select
            aria-label={t('track') + ' ' + (lane.track + 1) + ', ' + t('channel') + ' ' + (lane.channel + 1)}
            disabled={editing}
            value={lane.choice}
            onchange={(e) => edit({ type: 'lane', id: lane.id, part: e.currentTarget.value as Part })}
          >
            {#each parts as p}<option value={p}>
                {p === 'auto'
                  ? t('auto') + ' · ' + (lane.guess === 'auto' ? t('split') : partLabel(lane.guess))
                  : partLabel(p)}
              </option>{/each}
          </select>
        </div>
      {/each}
    </div>
    <h3>{t('assignRange')}</h3>
    <div class="row range-edit">
      <select aria-label={t('partRange')} bind:value={rangePart}>
        {#each parts as p}<option value={p}>{partLabel(p)}</option>{/each}
      </select>
      <button
        class="secondary"
        disabled={editing}
        onclick={() => edit({ type: 'range', a: opts.a, b: opts.b, part: rangePart })}
      >
        {t('applyRange')}
      </button>
    </div>
    {#if conflicts.length}<button class="attention" onclick={() => selectNote(conflicts[0])}>
        {t('conflicts', { n: conflicts.length })}
      </button>{/if}
    <div class="actions">
      {@render undoButton()}<button class="primary" onclick={close}>{t('done')}</button>
    </div>
  {:else if name === 'note' && note}
    <p class="hint">
      {laneName(song.lanes[note.lane], song.demo)} · {t('channel')}
      {song.lanes[note.lane].channel + 1}
    </p>
    {#if note.conflict}<p class="attention">
        {t('difficult')}
      </p>{/if}
    <label class="line">
      {t('part')}<select bind:value={hand}>
        {#each parts as p}<option value={p}>{partLabel(p)}</option>{/each}
      </select>
    </label>
    {#if hand === 'left' || hand === 'right'}
      <h3>{t('finger')}</h3>
      <div class="group wide">
        {#each [0, 1, 2, 3, 4, 5] as n}<button aria-pressed={finger === n} onclick={() => (finger = n)}>
            {n || t('auto')}
          </button>{/each}
      </div>
      <p class="hint">{t('fingerNumbers')}</p>
    {/if}
    <div class="actions">
      <button class="secondary" disabled={editing} onclick={() => pin(true)}>{t('reset')}</button><button
        disabled={editing}
        class="primary"
        onclick={() => pin()}
      >
        {t('pin')}
      </button>
    </div>
    {#if undo}<div class="actions">{@render undoButton()}</div>{/if}
  {:else if name === 'notes'}
    <label class="row">
      {t('bar')} <input type="number" min="1" max={song.bars.length} bind:value={measure} />
      {t('of')}
      {song.bars.length}
    </label>
    <p class="hint">{t('pickNote')}</p>
    <div class="note-list">
      {#each barNotes as n}
        <button onclick={() => selectNote(n)}>
          <b>
            {noteName(n.pitch, prefs.noteNames, prefs.showSheet ? song.bars[n.bar].fifths : undefined)}
          </b><span>{preciseTime(n.start)}</span><span>
            {partLabel(n.part)}
          </span><span class={{ conflict: n.conflict }}>
            {n.conflict
              ? t('check')
              : n.finger
                ? t('finger') + ' ' + n.finger + (n.pinned ? ' · ' + t('pinned') : '')
                : '—'}
          </span>
        </button>
      {:else}<p class="hint">{t('noNotes')}</p>{/each}
    </div>
    <div class="actions">
      {@render undoButton()}<button class="primary" onclick={close}>{t('done')}</button>
    </div>
  {:else if name === 'join'}
    <p>
      {t('joinHelp')}
    </p>
    <div class="row presets">
      <button
        class="secondary"
        onclick={() => {
          a = now + 1
          b = a
        }}
      >
        {t('thisBar')}
      </button>
      <button
        class="secondary"
        onclick={() => {
          a = now + 1
          b = Math.min(song.bars.length, a + 1)
        }}
      >
        {t('twoBars')}
      </button>
    </div>
    {@render measureRange()}
    <p class="hint">
      {t('halfSpeed')}
    </p>
    {#if !connected}
      <div class="midi-help">
        <p class="hint">{t('mouse')}</p>
        <button class="secondary" onclick={() => choose('settings')}>{t('checkMidi')}</button>
      </div>
    {/if}
    <div class="actions">
      <button disabled={!!invalid} class="secondary" onclick={() => startStage(4, range())}>
        {t('jumpIn')}
      </button>
      <button disabled={!!invalid} class="primary" onclick={() => startStage(1, range())}>
        {t('startDemo')}
      </button>
    </div>
  {:else if name === 'history'}
    {#each history.toReversed() as record}
      <div class="history-line">
        <span>
          {new Date(record.date * 1000).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}
        </span>
        <span>{t('bar')} {barAt(song, record.start) + 1}–{barAt(song, record.end - 0.01) + 1}</span>
        <span>{handName(record.part)}</span>
        <span>{record.speed}%</span><strong>{record.percent}% {t('onTime')}</strong>
      </div>
    {:else}<p class="hint">{t('emptyHistory')}</p>{/each}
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
