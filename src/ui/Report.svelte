<script lang="ts">
  import { barAt, countNotes, handName } from '../types'
  import { beatLabel } from '../lesson'
  import type { Report, Song, Totals, Summary } from '../types'
  import Panel from './Panel.svelte'
  let {
    report,
    song,
    close,
    run,
    history,
  }: { report: Report; song: Song; close: () => void; run: (action: string) => void; history: Summary[] } =
    $props()
  const s = $derived(report.summary)
  const first = $derived(barAt(song, s.start) + 1)
  const last = $derived(barAt(song, s.end - 0.01) + 1)
  const hard = $derived(s.hard + 1)
  const next = $derived(last < song.bars.length)
  const again = $derived(
    s.late &&
      (s.hands[s.late[0] === 'left' ? 0 : 1].late >= 2 ||
        history.slice(-4, -1).some((v) => v.late?.[0] === s.late?.[0] && v.late?.[1] === s.late?.[1]))
  )
  const empty = $derived(countNotes(s.total) === 0)
</script>

{#snippet row(label: string, data: Totals, extra: boolean)}
  <tr>
    <th scope="row">{label}</th><td>{data.hit} / {countNotes(data)}</td><td>{data.early}</td><td>
      {data.late}
    </td><td>{data.miss}</td><td>{extra ? data.extra : '—'}</td>
  </tr>
{/snippet}
<Panel
  title={countNotes(s.total) ? s.percent + '% нот вовремя' : 'В этом отрезке нет нот выбранной партии'}
  width={676}
  {close}
>
  <p class="hint">
    {first === last ? 'Такт ' + first : 'Такты ' + first + '–' + last} · {handName[s.part]} · Скорость {s.speed}%
  </p>
  {#if empty}
    <p>Проверьте назначение дорожек или выберите такты, где вступает нужная рука.</p>
    <div class="actions">
      <button class="secondary" onclick={() => run('range')}>Изменить отрезок</button>
      <button class="primary" onclick={() => run('parts')}>Выбрать партию</button>
    </div>
  {:else}
    <table>
      <thead>
        <tr>
          <th scope="col">Партия</th><th scope="col">Вовремя</th><th scope="col">Рано</th><th scope="col">
            Поздно
          </th><th scope="col">Пропуск</th><th scope="col">Лишние</th>
        </tr>
      </thead>
      <tbody>
        {@render row('Левая', s.hands[0], false)}
        {@render row('Правая', s.hands[1], false)}
        {@render row('Всего', s.total, true)}
      </tbody>
    </table>
    <details>
      <summary>По тактам и рукам</summary>
      <div class="bars">
        <table>
          <thead>
            <tr><th>Такт</th><th>Вовремя</th><th>Рано</th><th>Поздно</th><th>Пропуск</th><th>Лишние</th></tr>
          </thead>
          <tbody>
            {#each Object.entries(report.bars) as [number, data]}
              {@render row('Такт ' + (+number + 1), data, true)}
              {#each report.detail[+number] ?? [] as part, i}
                {#if countNotes(part)}{@render row(i === 0 ? '　Левая' : '　Правая', part, false)}{/if}
              {/each}
            {/each}
          </tbody>
        </table>
      </div>
    </details>
    {#if s.total.extra > 0}<p class="hint">
        Лишние нажатия отмечены только в общем результате. По MIDI нельзя надёжно определить, какой рукой вы
        их сыграли.
      </p>{/if}
    {#if s.streak >= 2}
      <p class="message">Два удачных прохода подряд. Можно ускориться или выбрать другой отрезок.</p>
    {:else if s.success}
      <p class="message">
        Удалось сыграть вовремя не менее 90% нот без лишних нажатий. Повторите ещё раз для закрепления.
      </p>
    {:else if countNotes(s.total)}
      <p class="message">
        {hard < last
          ? 'Больше всего ошибок в тактах ' + hard + '–' + (hard + 1) + '.'
          : hard < song.bars.length
            ? 'Повторите такт ' + hard + '. Для разбора добавим следующий такт.'
            : 'Вернитесь к такту ' + hard + '.'}
      </p>
    {/if}
    {#if s.late}
      <div class="late">
        <span>
          {handName[s.late[0]]} рука {again ? 'снова ' : ''}опоздала. Такт {s.late[1] + 1}, доля {beatLabel(
            song,
            s.late[2]
          )}.
        </span>
        <button class="secondary" onclick={() => run('lead')}>
          {s.late[2] === 0 ? 'Начать сначала' : 'Начать за долю'}
        </button>
      </div>
    {/if}
    <div class="actions">
      <button class={s.success && s.streak === 1 ? 'primary' : 'secondary'} onclick={() => run('repeat')}>
        Ещё раз
      </button>
      {#if s.streak >= 2 && next}<button class="secondary" onclick={() => run('next')}>
          Следующий фрагмент
        </button>{/if}
      {#if s.streak >= 2 && s.speed < 150}
        <button class="primary" onclick={() => run('faster')}>
          Ускорить до {Math.min(150, s.speed + 5)}%
        </button>
      {:else if !s.success && countNotes(s.total) > 0}
        <button class="primary" onclick={() => run('study')}>
          {hard < song.bars.length ? 'Разобрать эти два такта' : 'Разобрать такт'}
        </button>
      {/if}
    </div>
  {/if}
</Panel>

<style>
  table {
    border-collapse: collapse;
    table-layout: fixed;
    width: 100%;
    margin: 16px 0;
  }
  th,
  td {
    text-align: right;
    font-size: 13px;
    font-weight: 510;
    padding: 10px 4px;
    border-bottom: 1px solid var(--rule);
  }
  th:first-child {
    text-align: left;
  }
  thead th {
    font-size: 12px;
    color: var(--muted);
  }
  tbody tr:last-child th,
  tbody tr:last-child td {
    font-weight: 690;
  }
  summary {
    cursor: pointer;
    color: var(--right);
    padding: 4px;
  }
  .bars {
    max-height: 144px;
    overflow: auto;
  }
  .message {
    margin-top: 16px;
    font-size: 15px;
  }
  .late {
    display: flex;
    align-items: center;
    margin-top: 12px;
    gap: 12px;
    font-size: 13px;
    color: var(--muted);
  }
</style>
