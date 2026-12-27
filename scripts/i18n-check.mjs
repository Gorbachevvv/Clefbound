// Production frontend with a deterministic, offline Tauri command stub.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { preview } from 'vite'
import { launch } from './browser.mjs'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await launch()
const errors = []
try {
  const page = await browser.newPage({
    viewport: { width: 880, height: 560 },
    locale: 'fr-FR',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const prefs = JSON.parse(
      localStorage.getItem('prefs') || '{"autoUpdate":true,"noteNames":"solfege","device":""}'
    )
    const audio = { rate: 48000, frames: 128, device: 'Test', driver: '' }
    window.calls = []
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: () => 1,
      async invoke(cmd, args) {
        window.calls.push(cmd)
        switch (cmd) {
          case 'subscribe':
            return {
              windows: location.search !== '?unix',
              portable: location.search === '?portable',
              development: false,
              library: { prefs, last: null },
              ports: { names: [] },
              audio,
            }
          case 'preferences':
            localStorage.setItem('prefs', JSON.stringify(args.prefs))
            return
          case 'time_now':
            return performance.now()
          case 'audio_status':
            return audio
          case 'instrument_status':
            return { id: 'builtin', label: '', detail: '' }
          case 'instruments':
            return { vst: [], midi: [] }
          case 'list_drivers':
            return []
          case 'check_update':
            if (window.offline) throw new Error('offline')
            return window.current ? null : '1.6.0'
          case 'install_update':
            window.installVersion = args.version
            throw new Error('test failure')
          default:
            return false
        }
      },
    }
  })
  const base = server.resolvedUrls.local[0]
  await page.goto(base)
  const select = page.locator('header select')
  await page.locator('html[lang=fr] header .update').waitFor()
  const checkBounds = async (label) => {
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('header, .home, dialog .body, .sections, button:not(.ellipsis)')]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className + ': ' + el.textContent.trim().slice(0, 45))
    )
    if (overflow.length) errors.push([label, overflow])
  }
  for (const file of readdirSync('src/locales').filter((x) => x.endsWith('.json'))) {
    const lang = file.slice(0, -5)
    const strings = JSON.parse(readFileSync('src/locales/' + file, 'utf8'))
    await select.selectOption(lang)
    await page.getByRole('button', { name: strings.openMidi, exact: true }).waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), lang)
    await checkBounds(lang)
    await page.locator('header .update').click()
    await page.getByRole('button', { name: strings.install, exact: true }).waitFor()
    assert.equal(await page.locator('dialog select').inputValue(), lang)
    for (const tab of [
      strings.app,
      strings.audio,
      strings.tone,
      strings.lesson,
      strings.view,
      strings.keys,
    ]) {
      await page.locator('dialog .sections').getByRole('button', { name: tab, exact: true }).click()
      await checkBounds(lang + ' ' + tab)
    }
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'hidden' })
  }
  assert.ok(!(await page.evaluate(() => window.calls)).includes('install_update'))
  await select.selectOption('en')
  await page.reload()
  await page.locator('html[lang=en] .update').click()
  await page.getByRole('button', { name: 'Install and restart' }).click()
  await page.getByText('Update not installed.', { exact: false }).waitFor()
  assert.equal(await page.evaluate(() => window.installVersion), '1.6.0')
  await page.evaluate(() => (window.offline = true))
  await page.getByRole('button', { name: 'Check for updates' }).click()
  await page.getByText('Couldn’t check for updates.', { exact: false }).waitFor()
  await page.evaluate(() => {
    window.offline = false
    window.current = true
  })
  await page.getByRole('button', { name: 'Check for updates' }).click()
  await page.getByText('You’re up to date.').waitFor()
  await page.goto(base + '?unix')
  await page.locator('header .update').click()
  await page.locator('.sections button').first().click()
  assert.equal(await page.getByText('Windows default · WASAPI').count(), 0)
  await page.locator('.sections button').nth(1).click()
  await page.getByLabel('Virtual MIDI output', { exact: true }).waitFor()
  assert.equal(await page.getByText('VST3 plug-in').count(), 0)
  await page.goto(base + '?portable')
  await page.locator('header .update').click()
  await page.getByText('GitHub Releases ↗').click()
  assert.ok((await page.evaluate(() => window.calls)).includes('open_releases'))
  assert.equal(await page.getByRole('button', { name: 'Install and restart' }).count(), 0)
  await page.getByRole('checkbox').uncheck()
  await page.reload()
  await page.locator('html[lang=en] header select:enabled').waitFor()
  assert.ok(!(await page.evaluate(() => window.calls)).includes('check_update'))
  assert.deepEqual(errors, [])
  console.log(
    '11 languages at 880x560, preferences, manual/automatic checks, failure recovery and portable mode OK'
  )
} finally {
  await browser.close()
  await server.close()
}
