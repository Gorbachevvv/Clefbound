<script lang="ts">
  import { t } from '../i18n.svelte'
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
<Panel title={countNotes(s.total) ? t('scoreTitle', { n: s.percent }) : t('emptyPart')} width={676} {close}>
  <p class="hint">
    {first === last ? t('bar') + ' ' + first : t('bars') + ' ' + first + '–' + last} · {handName(s.part)} · {t(
      'speed'
    )}
    {s.speed}%
  </p>
  {#if empty}
    <p>{t('emptyHelp')}</p>
    <div class="actions">
      <button class="secondary" onclick={() => run('range')}>{t('changeRange')}</button>
      <button class="primary" onclick={() => run('parts')}>{t('choosePart')}</button>
    </div>
  {:else}
    <table>
      <thead>
        <tr>
          <th scope="col">{t('part')}</th><th scope="col">{t('hit')}</th><th scope="col">{t('early')}</th><th
            scope="col"
          >
            {t('late')}
          </th><th scope="col">{t('miss')}</th><th scope="col">{t('extras')}</th>
        </tr>
      </thead>
      <tbody>
        {@render row(t('left'), s.hands[0], false)}
        {@render row(t('right'), s.hands[1], false)}
        {@render row(t('total'), s.total, true)}
      </tbody>
    </table>
    <details>
      <summary>{t('byBar')}</summary>
      <div class="bars">
        <table>
          <thead>
            <tr>
              <th>{t('bar')}</th><th>{t('hit')}</th><th>{t('early')}</th><th>{t('late')}</th><th>
                {t('miss')}
              </th><th>{t('extras')}</th>
            </tr>
          </thead>
          <tbody>
            {#each Object.entries(report.bars) as [number, data]}
              {@render row(t('bar') + ' ' + (+number + 1), data, true)}
              {#each report.detail[+number] ?? [] as part, i}
                {#if countNotes(part)}{@render row(
                    i === 0 ? '　' + t('left') : '　' + t('right'),
                    part,
                    false
                  )}{/if}
              {/each}
            {/each}
          </tbody>
        </table>
      </div>
    </details>
    {#if s.total.extra > 0}<p class="hint">
        {t('extraHelp')}
      </p>{/if}
    {#if s.streak >= 2}
      <p class="message">{t('streak')}</p>
    {:else if s.success}
      <p class="message">
        {t('success')}
      </p>
    {:else if countNotes(s.total)}
      <p class="message">
        {hard < last
          ? t('hardest', { bars: hard + '–' + (hard + 1) })
          : hard < song.bars.length
            ? t('hardNext', { n: hard })
            : t('returnBar', { n: hard })}
      </p>
    {/if}
    {#if s.late}
      <div class="late">
        <span>
          {t(again ? 'lateAgain' : 'lateHand', {
            hand: handName(s.late[0]),
            bar: s.late[1] + 1,
            beat: beatLabel(song, s.late[2]),
          })}
        </span>
        <button class="secondary" onclick={() => run('lead')}>
          {s.late[2] === 0 ? t('restart') : t('lead')}
        </button>
      </div>
    {/if}
    <div class="actions">
      <button class={s.success && s.streak === 1 ? 'primary' : 'secondary'} onclick={() => run('repeat')}>
        {t('again')}
      </button>
      {#if s.streak >= 2 && next}<button class="secondary" onclick={() => run('next')}>
          {t('nextRange')}
        </button>{/if}
      {#if s.streak >= 2 && s.speed < 150}
        <button class="primary" onclick={() => run('faster')}>
          {t('faster', { n: Math.min(150, s.speed + 5) })}
        </button>
      {:else if !s.success && countNotes(s.total) > 0}
        <button class="primary" onclick={() => run('study')}>
          {hard < song.bars.length ? t('studyTwo') : t('studyBar')}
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
