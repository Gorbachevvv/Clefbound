<script lang="ts">
  import { Download, Languages, RefreshCw } from '@lucide/svelte'
  import { invoke } from '@tauri-apps/api/core'
  import { languages, language, t } from '../i18n.svelte'
  import type { Updates } from '../updates.svelte'
  import type { Prefs } from '../types'
  import { version } from '../../package.json'

  let {
    updates,
    prefs,
    change,
    home,
  }: {
    updates: Updates
    prefs: Prefs
    change: (patch: Partial<Prefs>) => void
    home: boolean
  } = $props()
  const installing = $derived(updates.state === 'downloading')
</script>

<label class="language">
  <Languages size={18} />{t('language')}
  <select value={language()} onchange={(e) => change({ language: e.currentTarget.value })}>
    {#each Object.entries(languages) as [code, label]}
      <option lang={code} value={code}>{label}</option>
    {/each}
  </select>
</label>
<div class="row heading">
  <h3 class="spacer">{t('updates')}</h3>
  <span>Clefbound {version}{updates.portable ? ' · Portable' : ''}</span>
</div>
<label class="row">
  <input
    type="checkbox"
    checked={prefs.autoUpdate}
    onchange={(e) => change({ autoUpdate: e.currentTarget.checked })}
  />
  {t('autoUpdate')}
</label>
<div role="status" class="hint">
  {#if updates.state !== 'idle'}
    {t(updates.state, { version: updates.version })}
  {/if}
  {#if installing}
    {updates.progress ? updates.progress + '%' : ''}
    <progress max="100" value={updates.progress || undefined} aria-label={t('downloading')}></progress>
  {:else if updates.state === 'available' && updates.portable}
    <p>{t('portable')}</p>
  {:else if updates.state === 'available' && !home && !updates.development}
    <p>{t('homeInstall')}</p>
  {/if}
</div>
<div class="actions">
  {#if updates.state === 'available'}
    {#if updates.portable || updates.development}
      <button
        class="primary"
        onclick={() => invoke('open_releases').catch(() => (updates.state = 'updateFail'))}
      >
        GitHub Releases ↗
      </button>
    {:else if home}
      <button class="primary" onclick={() => updates.install()}><Download size={16} />{t('install')}</button>
    {/if}
  {:else if !installing}
    <button class="secondary" disabled={updates.state === 'checking'} onclick={() => updates.check()}>
      <RefreshCw size={16} />{t('checkNow')}
    </button>
  {/if}
</div>

<style>
  .language {
    display: grid;
    grid-template-columns: auto 1fr minmax(180px, 50%);
    gap: 10px;
    align-items: center;
  }
  .heading {
    margin: 20px 0 12px;
    padding-top: 16px;
    border-top: 1px solid var(--rule);
  }
  h3 {
    margin: 0;
  }
  .heading span {
    color: var(--muted);
    font-size: 13px;
  }
  input {
    width: 18px;
    height: 18px;
  }
  progress {
    width: 100%;
    accent-color: var(--left);
    display: block;
    margin-top: 10px;
  }
  .hint {
    margin-top: 18px;
  }
</style>
