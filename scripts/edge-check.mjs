import { native, isolated } from './native.mjs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdirSync, writeFileSync } from 'node:fs'

const root = '.local/edges/'
mkdirSync(root, { recursive: true })
const app = await native(isolated('edge', process.env.CLEFBOUND_TEST_BIN))
const { page, size, command, inject, shot, selectFile } = app
const snapshot = () => command('test_snapshot')
const snap = async () => (await snapshot())[0]
const opts = async () => (await snapshot())[2]
const button = (s) => page.getByRole('button', { name: s, exact: true })
const click = (s) => button(s).click()
const title = (s) => page.getByTitle(s, { exact: true }).click()
const esc = async () => {
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
}
const save = async (name) => {
  await page.mouse.move(40, 290)
  await delay(275)
  await shot(root + name + '.png')
}
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms
  do {
    if (await check()) return
    await delay(35)
  } while (Date.now() < end)
  throw Error('Timed out at ' + check + ' ' + JSON.stringify(await snapshot()))
}
const notes = async () => {
  await page.locator('header .file').click()
  await click('Изменить аппликатуру')
  await page.locator('.note-list button').first().waitFor()
  return page.locator('.note-list button')
}
const settle = async () => page.locator('dialog').waitFor({ state: 'detached' })
const prefs = async (label, offset) => {
  const slider = page.getByLabel(label, { exact: true })
  await slider.press('Home')
  for (let i = 0; i < offset; i++) await slider.press('ArrowRight')
}
const data = {}
try {
  await size(1280, 720)
  await page.locator('.midi').waitFor()
  await inject([1])
  await until(async () => !!(await command('audio_status')).rate)
  await inject([144, 60, 55])
  await until(async () => /Получена нота До4/.test(await page.locator('.midi').innerText()))
  await inject([128, 60, 0])
  await delay(110)
  data.muted = await command('audio_status')
  assert.equal(data.muted.peak, 0)
  const liveButton = () => button('Мои ноты на ПК')
  assert.equal(await liveButton().getAttribute('aria-pressed'), 'false')
  await liveButton().click()
  await until(async () => (await liveButton().getAttribute('aria-pressed')) === 'true')
  await title('Настройки')
  const monitor = page.getByLabel('Озвучивать мои нажатия на ПК')
  assert(await monitor.isChecked())
  await prefs('Мои ноты', 10)
  await delay(100)
  await inject([144, 60, 55])
  await inject([176, 64, 127])
  await delay(200)
  await inject([144, 60, 0])
  await inject([176, 64, 0])
  data.monitor = await command('audio_status')
  assert(data.monitor.peak > 0)
  await prefs('Мои ноты', 0)
  await monitor.uncheck()
  await prefs('Образец', 8)
  await click('Урок')
  await prefs('Перед повтором', 0)
  await prefs('Отсчёт перед игрой', 1)
  await prefs('Допуск попадания', 10)
  await esc()
  await page.getByRole('button', { name: /Две линии/ }).click()
  await page.waitForSelector('canvas')
  await liveButton().click()
  await until(async () => (await liveButton().getAttribute('aria-pressed')) === 'true')
  await title('Настройки')
  await click('Тембр')
  assert(await monitor.isChecked())
  assert.equal(await page.getByLabel('Мои ноты', { exact: true }).inputValue(), '72')
  await esc()
  await liveButton().click()
  await until(async () => (await liveButton().getAttribute('aria-pressed')) === 'false')
  const lane = await notes()
  await lane.nth(0).click()
  await page.locator('dialog .wide button').filter({ hasText: /^1$/ }).click()
  await click('Закрепить')
  await settle()
  let list = await notes()
  await save('conflict')
  assert.match(await list.first().innerText(), /Проверить/)
  await list.first().click()
  assert.match(await page.locator('dialog').innerText(), /Перенесите ноту/)
  await click('Сбросить')
  await settle()
  list = await notes()
  assert.doesNotMatch(await list.first().innerText(), /Проверить|задан/)
  await esc()
  await page.keyboard.press('Control+z')
  await until(async () => /Спорный аккорд/.test(await page.locator('.readout').innerText()))
  await page.keyboard.press('Control+z')
  await until(async () => /Правка отменена/.test(await page.locator('.readout').innerText()))
  await title('Скорость')
  await click('100')
  await esc()
  const rail = await page.locator('.rail').boundingBox()
  const handle = await page.locator('.handle.b').boundingBox()
  await page.mouse.move(handle.x + 4, handle.y + 8)
  await page.mouse.down()
  await page.keyboard.down('Shift')
  await page.mouse.move(rail.x - 5, rail.y + 25, { steps: 10 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await until(async () => (await opts()).b === 20)
  await title('Повтор A–B')
  await until(async () => (await opts()).looping)
  await click('Играть')
  await until(async () => {
    const s = await snap()
    return s.phase === 'playing' && s.wall >= s.epoch
  })
  const first = await snap(),
    before = await command('audio_status')
  // Hold only the JS thread of this test WebView. CPAL and MIDI keep running.
  const blocked = await page.evaluate(() => {
    const t = performance.now()
    while (performance.now() - t < 1020) {}
    return performance.now() - t
  })
  const last = await snap(),
    after = await command('audio_status')
  const passes = last.pass - first.pass
  data.cycles = { blocked, passes, first, last, before, after }
  assert(passes >= 50)
  assert(Math.abs(last.epoch - first.epoch - passes * 20) < 1e-4)
  assert(after.callbacks - before.callbacks > 50)
  for (const k of ['errors', 'xruns', 'queueFull']) assert.equal(after[k] - before[k], 0)
  await click('Пауза')
  await save('short')
  await page.keyboard.press('Control+o')
  console.log(selectFile('tests/midi/mixed.midi'))
  await until(async () => /mixed/.test(await page.locator('header .file').innerText()))
  await title('Скорость')
  await click('100')
  await esc()
  await click('В темпе')
  await title('Перейти к такту')
  await page.getByLabel('По такт').fill('1')
  await click('Выделить')
  await settle()
  await until(async () => (await opts()).b === 3000)
  await page.keyboard.press('r')
  await until(async () => (await snap()).phase === 'count')
  const { epoch } = await snap()
  data.timing = []
  // Six targets. Two hits, one early, two late, one missed. One extra.
  for (const [t, keys] of [
    [0, [48, 64]],
    [325, [64]],
    [675, [50]],
    [1175, [52]],
    [1600, [76]],
  ]) {
    const wait = epoch + t - (await command('time_now'))
    if (wait > 0) await delay(wait)
    for (const k of keys) data.timing.push([k, (await inject([144, k, 80])) - epoch])
    await delay(25)
    for (const k of keys) await inject([128, k, 0])
  }
  await page.locator('dialog[open] summary').click()
  await save('graded')
  const total = await page
    .locator('dialog tbody')
    .first()
    .locator('tr')
    .last()
    .locator('td')
    .allTextContents()
  assert.deepEqual(
    total.map((s) => s.trim()),
    ['2 / 6', '1', '2', '1', '1']
  )
  data.grade = await page.locator('dialog').innerText()
  assert.match(data.grade, /Левая рука снова опоздала. Такт 1, доля 2/)
  await click('Начать за долю')
  await until(async () => (await snap()).phase === 'waiting')
  assert.equal((await opts()).a, 0)
  assert.equal((await opts()).mode, 'study')
  await inject([144, 64, 80])
  await inject([144, 69, 80])
  await inject([176, 64, 127])
  await until(async () => /Лишняя/.test(await page.locator('.readout').innerText()))
  await save('incorrect')
  assert.deepEqual((await snap()).done, [64])
  assert((await snap()).pedal)
  await inject([176, 64, 0])
  await click('Пауза')
  await click('Выйти из урока')
  await title('Руки и дорожки')
  await click('Назначить дорожки и каналы')
  const lanePick = page.locator('.lane select').first()
  await lanePick.selectOption('left')
  await until(async () => await button('Отменить правку').isEnabled())
  await esc()
  await title('Руки и дорожки')
  await click('Правая')
  await settle()
  await click('В темпе')
  await until(async () => (await opts()).mode === 'timed')
  await page.keyboard.press('r')
  await button('Выбрать партию').waitFor({ timeout: 7500 })
  await save('empty')
  assert.match(await page.locator('dialog').innerText(), /нет нот выбранной партии/)
  await click('Выбрать партию')
  await click('Левая')
  await until(async () => (await opts()).hand === 'left')
  data.final = await command('audio_status')
  console.log(
    '20 ms cycles during webview stall',
    passes,
    'callbacks',
    after.callbacks - before.callbacks,
    'log',
    data.timing
  )
  console.log('grade', total, 'monitor output peak', data.monitor.peak)
  assert.deepEqual(app.errors, [])
} catch (e) {
  await shot(root + 'error.png')
  console.log(await page.locator('body').innerText(), await snapshot())
  throw e
} finally {
  writeFileSync(root + 'results.json', JSON.stringify(data, null, 2))
  await app.close()
}
