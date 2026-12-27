// Real, explicitly selected local VST3 only. Test profile and score are private
// copies. Never enumerate plugin contents by loading the other installed DLLs.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { native, isolated } from './native.mjs'

const label = process.argv[2] || 'Pianoteq 9'
const standard = process.argv.includes('--release')
const driver = process.env.CLEFBOUND_OUTPUT
const profile = isolated(
  'instrument',
  process.env.CLEFBOUND_TEST_BIN ||
    (standard ? 'src-tauri/target/release/clefbound.exe' : '.local/optimized-input.exe')
)
const root = '.local/' + (standard ? 'vst-release' : 'vst-check') + '/'
const local = dirname(profile.bin)
mkdirSync(root, { recursive: true })
const data = { label, standard }
const section = async (fn, opts = {}) => {
  const app = await native({ ...profile, ...opts })
  const { command, page, shot, inject, size } = app
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const press = (name) => btn(name).click()
  const status = () => command('instrument_status')
  const action = (type, params = {}) => command('act', { action: { type, ...params } })
  const audio = () => command('audio_status')
  const until = async (check, ms = 12000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      const state = await status()
      if (await check(state)) return state
      await delay(55)
    }
    throw Error('Timed out: ' + check + ' ' + JSON.stringify(await status()))
  }
  const go = async () => {
    await page.getByTitle('Настройки', { exact: true }).click()
    await press('Тембр')
    await page.getByLabel('Плагин VST3', { exact: true }).waitFor()
    await delay(330)
  }
  const esc = async () => {
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
  }
  const snap = async (s) => {
    await page.mouse.move(60, 300)
    await delay(320)
    await shot(root + s + '.png')
  }
  try {
    await size(1280, 720)
    await until(async () => !!(await audio()).rate)
    await fn({ app, page, status, command, btn, press, until, action, audio, go, esc, snap, inject })
    assert.deepEqual(app.errors, [])
  } finally {
    await app.close()
  }
}
const wrong = resolve(local, 'Неверный файл.vst3')
writeFileSync(wrong, 'Clefbound negative fixture. No binary code.', 'utf8')
function helper(pid) {
  // Only the child of this test's exact disposable Clefbound copy can match.
  const rec = JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter "ParentProcessId=' +
          pid +
          '" | Where-Object { $_.Name -eq "clefbound.exe" -and $_.CommandLine -like "*--clefbound-instrument*" } | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress',
      ],
      { windowsHide: true, encoding: 'utf8' }
    ).replace(/^\uFEFF/, '')
  )
  assert(!Array.isArray(rec))
  assert.equal(resolve(rec.ExecutablePath).toLowerCase(), profile.bin.toLowerCase())
  assert(rec.CommandLine.trim().endsWith('--clefbound-instrument'))
  assert(rec.ProcessId > 0 && rec.ProcessId !== pid)
  return rec.ProcessId
}
await section(async ({ app, page, status, command, btn, press, until, audio, go, esc, snap, inject }) => {
  console.log('catalog and failure')
  await page.locator('.midi').waitFor()
  await go()
  const catalog = await command('instruments')
  assert(!catalog.midi.find((v) => /casio|privia|px-150/i.test(v.label)))
  const plugin = catalog.vst.find((v) => v.label === label)
  assert(plugin, 'Trusted named VST3 was not found.')
  data.hardwareExcluded = true
  data.vstCandidates = catalog.vst.length
  data.softwarePorts = catalog.midi.map((v) => v.label)
  data.builtin = await status()
  assert.equal(data.builtin.id, 'builtin')
  await snap('sound')
  await press('Выбрать файл VST3')
  console.log(app.selectFile(wrong))
  const alert = page.locator('dialog .attention').first()
  await alert.waitFor({ timeout: 9000 })
  data.badFile = await alert.innerText()
  assert.equal((await status()).id, 'builtin')
  await snap('invalid')
  await page.getByLabel('Плагин VST3', { exact: true }).selectOption(plugin.id)
  console.log('connect', label)
  const then = Date.now()
  await press('Подключить')
  data.loaded = await until((s) => s.id === plugin.id && !s.loading, 35000)
  data.loadMs = Date.now() - then
  assert(data.loaded.editor && !data.loaded.problem)
  await snap('connected')
  await press('Проверить звук')
  await until((s) => s.attacks[0] && s.lastPeak > 0)
  data.listened = await until((s) => s.held === 0 && s.releases[0] && s.lastPeak < 0.0001)
  assert(data.listened.peak > 0.001)
  data.wasapi = await audio()
  if (!standard) assert(Math.abs(data.wasapi.peak - data.listened.peak) < 0.0001)
  await press('Окно плагина')
  await until((s) => s.opened)
  const pid = helper(app.pid)
  data.editorVisible = execFileSync('py.exe', ['-3.13', 'scripts/window.py', String(pid), 'probe'], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim()
  assert.match(data.editorVisible, /VST3PluginWindow/)
  await btn('Применить и закрыть').waitFor()
  await press('Применить и закрыть')
  data.edited = await until((s) => !s.opened && s.saved)
  assert(!data.edited.problem)
  // Both ways of closing must detach the view and apply all three voices.
  // Re-open without reloading the plug-in, and audition the current edit.
  await press('Окно плагина')
  await until((s) => s.opened && !s.editorBusy && !s.saved)
  const before = await status()
  await press('Проверить звук')
  await until((s) => s.attacks[0] > before.attacks[0] && s.lastAudio > before.lastAudio)
  await until((s) => s.opened && !s.editorBusy && s.held === 0)
  execFileSync('py.exe', ['-3.13', 'scripts/window.py', String(pid), 'close'], { windowsHide: true })
  data.nativeClose = await until((s) => !s.opened && !s.editorBusy && s.saved)
  assert(!data.nativeClose.problem)
  await press('Окно плагина')
  await until((s) => s.opened && !s.editorBusy)
  await press('Применить и закрыть')
  await until((s) => !s.opened && !s.editorBusy && s.saved && !s.problem)
  await press('MIDI и звук')
  if (driver) {
    await page.getByLabel('Выход ПК', { exact: true }).selectOption(driver)
    await until(async () => (await audio()).driver === driver)
    await delay(740)
    data.asio = await audio()
    await snap('asio')
    assert(data.asio.instrumentMs > 0)
    assert.equal((await status()).id, plugin.id)
  }
  if (!standard) {
    console.log('live input and damper')
    await inject([1])
    await inject([0x90, 65, 58])
    await delay(90)
    await inject([0x80, 65, 0])
    data.muted = await status()
    assert.equal(data.muted.attacks[2], 0)
    await page.getByLabel('Озвучивать мои нажатия на ПК').check()
    await inject([0x90, 60, 74])
    data.live = await until((s) => s.attacks[2] === 1 && s.lastPeak > 0.001)
    await inject([0xb0, 64, 127])
    await delay(55)
    await inject([0x90, 60, 0])
    await delay(340)
    data.pedal = await status()
    assert(data.pedal.lastPeak > 0.00005 && data.pedal.held === 0 && data.pedal.pedals === 1)
    await inject([0xb0, 64, 0])
    await until((s) => s.pedals === 2)
    await page.getByLabel('Озвучивать мои нажатия на ПК').uncheck()
    data.silenced = await until((s) => s.lastPeak === 0 && s.held === 0)
  }
  await press('Урок')
  for (const name of ['Перед повтором', 'Отсчёт перед игрой'])
    await page.getByLabel(name, { exact: true }).press('Home')
  await esc()
  await page.getByRole('button', { name: /Две линии/ }).click()
  await page.waitForSelector('.field canvas')
})
const dir = resolve(local, 'userdata', 'Instruments')
const states = readdirSync(dir).filter((p) => p.endsWith('.state'))
assert.equal(states.length, 1)
data.savedBytes = statSync(resolve(dir, states[0])).size
assert(data.savedBytes > 10)
const settings = JSON.parse(readFileSync(resolve(local, 'userdata/settings.json'), 'utf8'))
assert.equal(settings.prefs.monitor, false)
await section(async ({ app, page, status, command, action, until, audio, go, press, snap, inject, esc }) => {
  console.log('restore and loop')
  data.restored = await until((s) => s.id === data.loaded.id && s.saved && !s.loading, 35000)
  await page.getByRole('button', { name: /Продолжить/ }).click()
  await page.waitForSelector('.field canvas')
  const practice = {
    mode: 'show',
    hand: 'auto',
    speed: 100,
    a: 0,
    b: 125,
    looping: true,
    metro: false,
    stage: 0,
    preview: null,
  }
  const defaultAction = (p) => action('start', { practice: p, pos: 0 })
  if (!standard) {
    await inject([1])
    await defaultAction({ ...practice, mode: 'study', hand: 'right', looping: false, b: 6000 })
    data.backing = await until((s) => s.attacks[1] === 2 && s.lastPeak > 0.0001)
    assert.deepEqual(data.backing.attacks, [0, 2, 0])
    await action('pause')
    await until((s) => s.held === 0 && s.lastPeak === 0)
  }
  data.preLoop = await audio()
  if (driver) assert.equal(data.preLoop.driver, driver)
  await defaultAction(practice)
  await until((s) => s.attacks[0] >= 100, 10000)
  data.loop = await status()
  assert(data.loop.peak > 0.001)
  await action('pause')
  await delay(350)
  data.stopped = await status()
  data.postLoop = await audio()
  assert.equal(data.stopped.held, 0)
  assert.equal(data.stopped.lastPeak, 0)
  assert.equal(data.postLoop.xruns, data.preLoop.xruns)
  assert.equal(data.postLoop.queueFull, data.preLoop.queueFull)
  await defaultAction({ ...practice, looping: false, b: 6000 })
  await until((s) => s.held >= 3)
  await action('seek', { pos: 4200, keep: false })
  data.seek = await until((s) => s.held === 0 && s.lastPeak === 0)
  await defaultAction({ ...practice, looping: false, b: 6000 })
  await until((s) => s.held >= 3)
  console.log('child loss and automatic fallback')
  // Simulate a lost plugin process. All other apps and PID trees are untouched.
  process.kill(helper(app.pid))
  data.recovered = await until((s) => s.id === 'builtin' && s.problem)
  await delay(240)
  assert(await page.locator('canvas').first().isVisible())
  if (!standard) assert.equal((await command('test_snapshot'))[0].phase, 'paused')
  await snap('recovered')
  await go()
  if (driver) {
    await press('MIDI и звук')
    await page.getByLabel('Выход ПК', { exact: true }).selectOption('')
    await until(async () => !(await audio()).driver)
    await press('Тембр')
  }
  const gs = (await command('instruments')).midi.find((i) => i.label === 'Microsoft GS Wavetable Synth')
  if (gs) {
    console.log('system synth')
    await page.getByLabel('Программный выход MIDI').selectOption(gs.id)
    await press('Подключить выход MIDI')
    await until((s) => s.id === gs.id)
    await press('Проверить звук')
    data.gs = await until((s) => s.releases[0] === 1 && s.held === 0)
    await press('Вернуть встроенное')
    await until((s) => s.id === 'builtin')
  }
  await press('Проверить звук')
  await delay(350)
  await esc()
})
await section(async ({ status, command }) => {
  await delay(400)
  assert.equal((await status()).id, 'builtin')
  await command('instrument', { action: 'test' })
  await delay(400)
  data.finalAudio = await command('audio_status')
  assert(data.finalAudio.peak > 0)
})
writeFileSync(root + 'results.json', JSON.stringify(data, null, 2))
console.log(
  'PASS',
  data.loaded.detail,
  data.loadMs,
  'ms',
  data.savedBytes,
  'bytes. Late blocks:',
  data.stopped.late,
  '/ total',
  data.stopped.blocks,
  '; WASAPI errors',
  data.postLoop.errors,
  'xruns',
  data.postLoop.xruns
)
