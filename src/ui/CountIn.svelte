<script lang="ts">
  import { t } from '../i18n.svelte'
  import type { Snapshot } from '../types'
  import type { Roll } from '../scene/roll'
  import type { Projection } from '../scene/geometry'
  let { snap, strike }: { snap: Snapshot; strike: number } = $props()
  let arc: SVGCircleElement
  let range: Projection | undefined
  let origin: number | undefined
  let offset = $state<number>()
  const diameter = $derived(Math.max(70, Math.min(126, strike * 0.28)))
  const total = $derived(Math.max(1, snap.countTotal))
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  // Use the metronome's deadline, including audio lead-in and loop tempo.
  export function update(wall: number, roll: Roll) {
    if (!arc) return
    if (range !== roll.range || origin !== snap.origin) {
      range = roll.range
      origin = snap.origin
      offset = roll.countOffset(strike * 0.46, diameter / 2)
    }
    const left = reduced.matches ? snap.count : (snap.epoch - wall) / Math.max(1, snap.beatMs)
    arc.style.strokeDashoffset = String(100 * (1 - Math.min(1, Math.max(0, left / total))))
  }
</script>

<div
  class="count-in"
  role="status"
  aria-label={t('count')}
  style:top={strike * 0.46 + 'px'}
  style:width={diameter + 'px'}
  style:visibility={offset === undefined ? 'hidden' : 'visible'}
  style:margin-left={(offset ?? 0) + 'px'}
>
  <svg aria-hidden="true" viewBox="0 0 100 100">
    <circle cx="50" cy="50" r="44" />
    <circle
      bind:this={arc}
      class="arc"
      cx="50"
      cy="50"
      r="44"
      pathLength="100"
      stroke-dasharray="100"
      transform="rotate(-90 50 50)"
    />
    {#if total > 1}
      {#each Array(total) as _, i}
        <path d="M50 2v8" transform={'rotate(' + (i * 360) / total + ' 50 50)'} />
      {/each}
    {/if}
  </svg>
  {#key snap.count}<strong>{snap.count}</strong>{/key}
</div>

<style>
  .count-in {
    pointer-events: none;
    position: absolute;
    left: 50%;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    border-radius: 50%;
    container-type: inline-size;
    background: var(--base);
    color: var(--ivory);
    box-shadow:
      0 0 0 1px var(--rule),
      0 5px 22px #0006;
  }
  svg {
    position: absolute;
    width: 100%;
    fill: none;
    stroke: var(--lift);
    stroke-width: 4;
  }
  .arc {
    stroke: var(--left);
  }
  path {
    stroke: var(--base);
    stroke-width: 3;
  }
  strong {
    font-size: 49cqw;
    line-height: 1;
    font-weight: 640;
    font-variant-numeric: tabular-nums;
  }
  @media (prefers-reduced-motion: no-preference) {
    strong {
      animation: beat 160ms ease-out;
    }
    @keyframes beat {
      from {
        transform: scale(1.12);
      }
      to {
        transform: scale(1);
      }
    }
  }
</style>
