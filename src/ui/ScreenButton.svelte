<script lang="ts">
  import { t } from '../i18n.svelte'
  import { Expand, Shrink } from '@lucide/svelte'
  let { fullscreen, screen }: { fullscreen: boolean; screen: () => void } = $props()
  const label = $derived(fullscreen ? t('exitFull') : t('fullscreen'))
</script>

<button
  class="icon screen"
  aria-label={label}
  title={label + ' · F11'}
  aria-keyshortcuts="F11"
  onclick={screen}
>
  {#if fullscreen}<Shrink size={19} />{:else}<Expand size={19} />{/if}
</button>
