<script lang="ts">
  import { PencilLine, FoldHorizontal, Undo2, X } from '@lucide/svelte'
  import type { Song, Practice, Snapshot, Report, Ports, NoteNames } from '../types'
  import { active, upper, barAt } from '../types'
  import { missingNotes, offscreen } from '../lesson'
  import { noteName, type View } from '../scene/geometry'
  let {
    song,
    opts,
    snap,
    ports,
    view,
    names,
    sheet,
    lost,
    notice,
    report,
    undo,
    toggle,
    dismiss,
    panel,
    recover,
    back,
  }: {
    song: Song
    opts: Practice
    snap: Snapshot
    ports: Ports
    view: View
    names?: NoteNames
    sheet: boolean
    lost: boolean
    notice: string
    report?: Report
    undo: boolean
    toggle: () => void
    dismiss: () => void
    panel: (n: string) => void
    recover: () => void
    back: () => void
  } = $props()
  const remaining = $derived(missingNotes(song, snap, names, sheet))
  const outside = $derived(offscreen(song, opts, snap, view, names, sheet))
  const fifths = $derived(sheet ? song.bars[barAt(song, snap.pos)].fifths : undefined)
  const wrong = $derived(
    snap.feedback?.grade === 'extra' ? noteName(snap.feedback.pitch, names, fifths) : null
  )
  const playing = $derived(active(snap))
  const both = $derived(remaining.left.length > 0 && remaining.right.length > 0)
  const pedals = $derived.by(() => {
    let mask = 0
    return song.pedals.map((p) => {
      mask = p.down ? mask | (1 << p.channel) : mask & ~(1 << p.channel)
      return { at: p.at, on: mask !== 0 }
    })
  })
  const samplePedal = $derived(pedals[upper(pedals, snap.pos, (p) => p.at) - 1]?.on)
  const messages = { hit: 'Вовремя', early: 'Рано', late: 'Поздно', extra: 'Лишняя нота', miss: 'Пропуск' }
</script>

<div class="status">
  {#if lost}
    <div class={['row', { reconnected: !!ports.connected }]}>
      {#if ports.connected}<small role="status">MIDI подключён</small><button
          class="secondary"
          onclick={toggle}
        >
          Продолжить
        </button>
      {:else}<span role="status">MIDI отключён · Пауза</span>{/if}
      <button class="icon" title="Скрыть" onclick={dismiss}><X size={15} /></button>
    </div>
  {:else if snap.count}
    <div class="row" role="status"><strong class="count">{snap.count}</strong> Отсчёт перед игрой</div>
  {:else if outside}
    <button class="link" onclick={recover}>
      <FoldHorizontal size={18} /><span>
        <b>{outside}</b><small>{playing ? 'Пауза и уместить' : 'Уместить ноты'}</small>
      </span>
    </button>
  {:else if snap.phase === 'waiting'}
    <div
      role="status"
      class={['wait', { compact: both && !!wrong }]}
      aria-atomic="true"
      title={[
        remaining.left.length ? 'Левая · ' + remaining.left.join(', ') : '',
        remaining.right.length ? 'Правая · ' + remaining.right.join(', ') : '',
      ]
        .filter(Boolean)
        .join('     ')}
    >
      {#if !both || wrong}
        <small>
          <span class={{ wrong: !!wrong }}>
            {wrong ? 'Лишняя · ' + wrong : !ports.connected ? 'Подключите MIDI' : 'Осталось'}
          </span>
          · {remaining.pitches.length} из {snap.expected.length}
        </small>
      {/if}
      <div class={['missing', { long: both }]}>
        {#if remaining.left.length}
          <b class="left">Левая · {remaining.left.join(', ')}</b>
        {/if}
        {#if remaining.right.length}
          <b class="right">Правая · {remaining.right.join(', ')}</b>
        {/if}
      </div>
    </div>
  {:else if !playing && report && snap.phase === 'ended'}
    <button class="link" onclick={() => panel('result')}>Итог · {report.summary.percent}% вовремя</button>
  {:else if snap.phase === 'ended' && opts.stage > 0 && opts.stage < 5}
    <div role="status" class="finished">
      <b>Этап завершён</b><small>Дальше · N<span> / Т</span>　Повтор · R<span> / К</span></small>
    </div>
  {:else if notice}
    <div class="row" role="status">
      <span class="notice" title={notice}>{notice}</span>
      {#if undo && !playing}<button class="icon" title="Отменить правку · Ctrl+Z" onclick={back}>
          <Undo2 size={18} />
        </button>{/if}
    </div>
  {:else if !playing}
    <button class="link" title="Ноты текущего такта" onclick={() => panel('notes')}>
      <PencilLine size={16} /> Аппликатура
      {#if samplePedal}<small>· Педаль</small>{/if}
    </button>
  {:else if opts.mode === 'timed' && snap.feedback?.grade}
    <div class={{ wrong: !!wrong }} role="status">
      {messages[snap.feedback.grade]} · {noteName(snap.feedback.pitch, names, fifths)}
    </div>
  {:else}
    <div>
      <div class="legend"><span class="left">Левая</span><span class="right">Правая</span></div>
      {#if snap.pedal}<small>Ваша педаль нажата</small>
      {:else if samplePedal}<small>Педаль образца</small>{/if}
    </div>
  {/if}
</div>

<style>
  .status {
    display: flex;
    align-items: center;
    gap: 8px;
    line-height: 1.35;
    font-size: 14px;
    height: 44px;
  }
  .status :global(small) {
    display: block;
    font-size: 13px;
    font-weight: 490;
  }
  .status .row {
    min-width: 0;
  }
  .status .row .secondary {
    font-size: 13px;
    padding: 0 6px;
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .legend span::before {
    content: '';
    width: 8px;
    height: 12px;
    border-radius: 2px;
    background: currentColor;
  }
  .status b {
    font-weight: 620;
  }
  .link {
    padding: 0 8px;
    white-space: normal;
    text-align: left;
    color: var(--muted);
    margin-left: -8px;
  }
  .link b {
    color: var(--text);
  }
  .notice {
    display: -webkit-box;
    line-clamp: 2;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 13px;
    text-wrap: pretty;
  }
  .missing {
    display: flex;
    align-items: baseline;
    gap: 12px;
  }
  .long {
    display: grid;
    gap: 0;
    font-size: 13px;
  }
  .left {
    color: var(--left);
  }
  .right {
    color: var(--right);
  }
  .wrong {
    color: var(--error);
  }
  .wait {
    max-width: 100%;
    white-space: nowrap;
  }
  .wait.compact {
    font-size: 12px;
    line-height: 1.16;
  }
  .compact .long,
  .compact small {
    font-size: 12px;
  }
  .wait small,
  .missing b {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .missing.long {
    grid-template-columns: minmax(0, 1fr);
  }
  .status > div {
    max-width: 100%;
  }
  .status .row small {
    line-height: 1.15;
  }
  .count {
    font-size: 30px;
    font-weight: 640;
    min-width: 24px;
    color: var(--left);
  }
  @container (max-width:218px) {
    .reconnected {
      display: grid;
      grid-template-columns: minmax(0, 1fr) var(--control);
      gap: 1px 5px;
      text-align: center;
    }
    .reconnected .secondary {
      min-height: 26px;
    }
    .reconnected .icon {
      grid-row: 1/3;
      grid-column: 2;
    }
    .finished small span {
      display: none;
    }
  }
  @media (max-width: 1110px) {
    .status {
      font-size: 13px;
    }
    .status small,
    .notice {
      font-size: 12px;
    }
    .missing {
      gap: 6px;
    }
    .long {
      gap: 0;
      font-size: 12px;
    }
  }
  @media (min-width: 1550px) {
    .status {
      font-size: 16px;
    }
    .status small,
    .notice {
      font-size: 14px;
    }
  }
</style>
