// Launch the real portable archive twice, under an isolated WebView profile.
// No test events, fake keyboard, developer server or changes to network settings.
import { native } from './native.mjs'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = '.local/delivery/'
mkdirSync(root, { recursive: true })
const folder = mkdtempSync(resolve(root, 'распаковка-'))
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const file = 'tests/midi/mixed.midi'
const out = 'out/Clefbound_' + version + '_x64'
const exe = resolve(folder, 'Clefbound/Clefbound.exe')
const hash = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const data = {
  version,
  portable: hash(out + '-portable.zip'),
  installer: hash(out + '-setup.exe'),
  midi: hash(file),
  sessions: [],
}
execFileSync('py.exe', ['-3', '-m', 'zipfile', '-e', out + '-portable.zip', folder], { windowsHide: true })
data.bin = hash(exe)
assert.equal(data.bin, hash('src-tauri/target/release/clefbound.exe'))
const seven = resolve(process.env.ProgramFiles || 'C:/Program Files', '7-Zip/7z.exe')
if (existsSync(seven)) {
  const installer = resolve(folder, 'NSIS')
  const args = { windowsHide: true, encoding: 'utf8' }
  const result = execFileSync(seven, ['t', out + '-setup.exe'], args)
  assert.match(result, /Everything is Ok/i)
  execFileSync(seven, ['x', out + '-setup.exe', '-o' + installer], args)
  const match = readdirSync(installer, { recursive: true }).find((p) =>
    p.toLowerCase().endsWith('clefbound.exe')
  )
  assert.ok(match)
  // The Tauri CLI temporarily tags the PE for the NSIS bundle, then resets
  // its own tag in target/release. Compare every byte, including the two
  // expected values of that tag. Neither file on disk is ever modified.
  const standalone = readFileSync(exe),
    packaged = readFileSync(resolve(installer, match))
  data.nsisBin = hash(resolve(installer, match))
  const index = standalone.indexOf('BUNDLE_TYPE_VAR_UNK')
  assert.ok(index >= 0)
  assert.equal(packaged.indexOf('BUNDLE_TYPE_VAR_NSS'), index)
  const tagged = Buffer.from(standalone)
  tagged.write('BUNDLE_TYPE_VAR_NSS', index, 'ascii')
  assert.ok(tagged.equals(packaged), 'Unexpected difference between portable and NSIS executables')
  data.onlyDifference = 'BUNDLE_TYPE_VAR_UNK / BUNDLE_TYPE_VAR_NSS'
  data.nsisFiles = []
  for (const f of readdirSync(resolve(dirname(exe), 'resources'))) {
    const from = resolve(installer, 'resources', f)
    assert.equal(hash(from), hash(resolve(dirname(exe), 'resources', f)))
    data.nsisFiles.push(f)
  }
  assert.ok(!existsSync(resolve(installer, 'Clefbound.portable')))
  console.log(
    'NSIS and portable payloads match except for bundle tag:',
    data.nsisFiles.length,
    'resources and executable'
  )
}
const launch = async (second) => {
  const app = await native({
    bin: exe,
    profile: resolve(folder, second ? 'view-second' : 'view-first'),
    offline: true,
    requirePortable: true,
    physical: true,
  })
  const { size, page, command, errors, shot, selectFile } = app
  const resources = new Set()
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (['http:', 'https:'].includes(u.protocol)) resources.add(u.origin)
  })
  const name = second ? 'second' : 'first'
  const take = async (label) => {
    await delay(235)
    await shot(root + label + '.png')
  }
  const btn = (s) => page.getByRole('button', { name: s, exact: true })
  const title = (s) => page.getByTitle(s, { exact: true }).click()
  const click = (s) => btn(s).click()
  const esc = async () => {
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
  }
  const menu = async (s) => {
    await page.locator('header .file').click()
    await click(s)
    await delay(230)
  }
  const sess = { name }
  data.sessions.push(sess)
  try {
    await size(1280, 720)
    // Let the first subscription and RTT samples finish before reloading
    // offline. No resource may be supplied by a previous navigation's cache.
    await btn('Открыть MIDI').waitFor()
    assert.equal(await page.title(), 'Clefbound')
    assert.equal((await page.locator('.identity').innerText()).trim(), 'Clefbound')
    await delay(800)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 8500 })
    await btn('Открыть MIDI').waitFor()
    sess.web = await page.evaluate(() => ({
      url: location.href,
      online: navigator.onLine,
      pixels: [innerWidth, innerHeight],
      localFonts: document.fonts.size,
    }))
    assert.equal(sess.web.online, false)
    assert.match(sess.web.url, /^https?:\/\/tauri\.localhost/)
    for (const cmd of ['test_snapshot', 'test_event']) {
      await assert.rejects(command(cmd, cmd === 'test_event' ? { data: [] } : {}), (err) => {
        assert.match(String(err), /not found|unknown command|not allowed/i)
        sess[cmd] = String(err)
        return true
      })
    }
    await take(name + '-home')
    sess.instrument = (await command('instrument_status')).id
    assert.equal(sess.instrument, 'builtin')
    if (!second) {
      const keys = await page.locator('.keys').boundingBox()
      await page.mouse.move(keys.x + (keys.width * 23.5) / 52, keys.y + keys.height - 44)
      await page.mouse.down()
      await page.locator('.midi').getByText('До4', { exact: true }).waitFor()
      await page.mouse.up()
      await page.locator('.midi').getByText(/Нажмите клавишу/).waitFor()
      await click('Открыть MIDI')
      sess.dialog = selectFile(file)
      await page.waitForSelector('.field canvas')
      await delay(630)
      await page.evaluate(() => {
        window.auditDraws = 0
        const draw = WebGL2RenderingContext.prototype.drawElementsInstanced
        WebGL2RenderingContext.prototype.drawElementsInstanced = function (...args) {
          window.auditDraws++
          return draw.apply(this, args)
        }
      })
      await delay(1250)
      sess.idleDraws = await page.evaluate(() => window.auditDraws)
      const canvas = await page.locator('canvas').first().boundingBox()
      const key = 16.5 // MIDI 48, the first attack of the mixed SMF 0
      const board =
        Math.min(24, canvas.height * 0.055) +
        Math.min(canvas.height * 0.39, (canvas.width / 52) * 0.88 * 6.28)
      await page.mouse.click(canvas.x + (canvas.width * key) / 52, canvas.y + canvas.height - board - 12)
      await page.getByText('До3 · Такт 1', { exact: true }).waitFor()
      await page.locator('dialog select').selectOption('left')
      await page.locator('dialog .wide button').filter({ hasText: /^5$/ }).click()
      await take('pin')
      await click('Закрепить')
      await page.locator('dialog').waitFor({ state: 'detached' })
      await title('Настройки')
      const level = page.getByLabel('Образец', { exact: true })
      await level.press('Home')
      for (let i = 0; i < 8; i++) await level.press('ArrowRight')
      await click('Урок')
      await page.getByLabel('Отсчёт перед игрой').press('Home')
      await esc()
      await title('Скорость')
      await click('125')
      await esc()
      await title('Перейти к такту')
      await page.getByLabel('По такт').fill('1')
      await click('Выделить')
      await page.locator('dialog').waitFor({ state: 'detached' })
      await click('Играть')
      await delay(740)
      sess.drawsAfterPlay = await page.evaluate(() => window.auditDraws)
      assert.ok(sess.drawsAfterPlay - sess.idleDraws > 10)
      sess.playing = await command('audio_status')
      assert.ok(sess.playing.peak > 0 && sess.playing.rate > 0)
      await take('show')
      await click('Пауза')
      await click('В темпе')
      await page.keyboard.press('r')
      await page.getByText('По тактам и рукам', { exact: true }).waitFor({ timeout: 11000 })
      sess.report = await page.locator('dialog tbody tr').nth(2).innerText()
      assert.match(sess.report, /\/ 6/)
      await take('report')
      await esc()
      await title('Перейти к такту')
      await page.getByLabel('Номер такта').fill('1')
      await click('Перейти')
      await page.locator('dialog').waitFor({ state: 'detached' })
      await page.keyboard.press('Shift+ArrowRight')
      await delay(325)
      await click('Нотный стан')
      await page.waitForFunction(() => document.querySelector('.score .measure')?.offsetWidth > 0)
      assert(await page.evaluate(() => document.fonts.check('36px Bravura')))
      sess.cursor = await page.locator('.rail [role=slider]').first().getAttribute('aria-valuenow')
      await take('before-close')
    } else {
      await page.getByRole('button', { name: /Продолжить.*mixed/ }).click()
      await page.waitForFunction(() => document.querySelector('.score .measure')?.offsetWidth > 0)
      assert.equal(await btn('Нотный стан').getAttribute('aria-pressed'), 'true')
      await delay(425)
      await take('continued')
      assert.equal(await btn('В темпе').getAttribute('aria-pressed'), 'true')
      assert.match(await page.getByTitle('Скорость', { exact: true }).innerText(), /125%/)
      assert.match(await page.getByTitle('Перейти к такту', { exact: true }).innerText(), /1–1|A–B · 1\b/)
      sess.cursor = await page.locator('.rail [role=slider]').first().getAttribute('aria-valuenow')
      assert.equal(sess.cursor, data.sessions[0].cursor)
      await menu('Изменить аппликатуру')
      sess.pin = await page.locator('.note-list button').first().innerText()
      assert.match(sess.pin, /Палец 5 · задан/)
      await take('saved-pin')
      await esc()
      await menu('История занятий')
      sess.history = await page.locator('.history-line').first().innerText()
      assert.match(sess.history, /125%/)
      await take('saved-history')
      await esc()
    }
    sess.origins = Array.from(resources)
    assert.ok(sess.origins.every((s) => /^https?:\/\/(tauri|ipc)\.localhost$/.test(s)))
    sess.errors = errors
    await cdp.detach()
    assert.deepEqual(errors, [])
    console.log(name, JSON.stringify(sess))
  } catch (e) {
    await shot(root + name + '-error.png').catch(() => {})
    console.log(
      name,
      await page
        .locator('body')
        .innerText({ timeout: 2000 })
        .catch(() => ''),
      sess
    )
    throw e
  } finally {
    await app.close()
  }
}
await launch(false)
const stored = resolve(dirname(exe), 'userdata')
const record = () =>
  JSON.parse(
    readFileSync(
      resolve(
        stored,
        readdirSync(stored).find((x) => /^[a-f0-9]+\.json$/.test(x))
      ),
      'utf8'
    )
  )
data.progress = record()
assert.equal(data.progress.position, 500)
assert.equal(data.progress.practice.speed, 125)
assert.equal(data.progress.practice.b, 3000)
assert.equal(data.progress.history.length, 1)
assert.ok(Object.values(data.progress.edits.notes).some((n) => n.finger === 5 && n.part === 'left'))
await launch(true)
assert.deepEqual(record(), data.progress)
assert.equal(hash(file), data.midi)
data.originalUnchanged = true
writeFileSync(root + 'results.json', JSON.stringify(data, null, 2))
console.log('Portable release offline check passed; progress identical after restart.')
