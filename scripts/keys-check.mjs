// Exercise the real WebView and input pipeline without a connected instrument.
import { native, isolated } from './native.mjs'
import { mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = '.local/keys/'
mkdirSync(root, { recursive: true })
const app = await native(isolated('keys'))
const { page, size, command, inject, shot } = app
const mouse = page.mouse
const btn = (name) => page.getByRole('button', { name, exact: true })
const snapshot = async () => (await command('test_snapshot'))[0]
const wait = async (condition) => {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return
    await delay(25)
  }
  throw Error('Timed out: ' + condition)
}
const held = async (...keys) => {
  await wait(async () => (await snapshot()).held.join() === keys.join())
}
const vst = process.argv.includes('--pianoteq')
const voice = () => command('instrument_status')
try {
  await size(1440, 840)
  await page.locator('.keys').waitFor()
  await wait(async () => (await command('audio_status')).rate > 0)
  assert.equal(await btn('Мои ноты на ПК').count(), 0)
  if (vst) {
    const plugin = (await command('instruments')).vst.find((v) => v.label === 'Pianoteq 9')
    assert(plugin)
    await btn('Настройки').click()
    await btn('Тембр').click()
    await page.getByLabel('Плагин VST3', { exact: true }).selectOption(plugin.id)
    await btn('Подключить').click()
    const start = Date.now()
    assert(!(await page.getByLabel('Озвучивать мои нажатия на ПК').isChecked()))
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
    const loading = page.locator('.midi').getByText('Загружается тембр…')
    await loading.waitFor()
    assert.equal(await page.locator('.keys').evaluate((node) => getComputedStyle(node).cursor), 'wait')
    await loading.waitFor({ state: 'detached', timeout: 35000 })
    while (Date.now() - start < 35000) {
      const current = await voice()
      if (current.id === plugin.id && !current.loading && current.blocks > 0) break
      await delay(50)
    }
    const ready = await voice()
    assert.equal(ready.id, plugin.id)
    assert.equal(ready.loading, null)
    console.log('Connected:', ready.label, ready.blocks, Date.now() - start)
  }
  await shot(root + 'home.png')
  const box = await page.locator('.keys').boundingBox()
  const x = (units) => box.x + (box.width * units) / 52
  const front = box.y + box.height - 44
  const back = box.y + 26
  await mouse.move(x(23.5), front)
  await mouse.down()
  await page.locator('.midi').getByText('До4', { exact: true }).waitFor()
  await wait(async () => (await command('audio_status')).peak > 0)
  if (vst) {
    const state = await voice()
    assert.equal(state.attacks[2], 1)
    assert.equal(state.held, 1)
    assert(state.lastPeak > 0)
  }
  await mouse.move(x(23.88), back)
  await page.locator('.midi').getByText('До♯4', { exact: true }).waitFor()
  await delay(150)
  await shot(root + 'black.png')
  await mouse.up()
  if (vst) await wait(async () => (await voice()).held === 0)
  await page
    .locator('.midi')
    .getByText(/Нажмите клавишу/)
    .waitFor()
  await page.getByRole('button', { name: /Две линии/ }).click()
  await page.waitForSelector('.field canvas')
  await delay(450)
  await shot(root + 'lesson.png')
  await mouse.move(x(23.5), front)
  await mouse.down()
  await held(60)
  await mouse.move(x(23.88), back)
  await held(61)
  if (vst) await wait(async () => (await voice()).held === 1)
  await mouse.move(x(23.88), front)
  await held(60)
  await mouse.move(x(23.5), box.y - 10)
  await held()
  await mouse.up()
  assert.equal(await page.locator('dialog').count(), 0)
  if (vst) {
    await wait(async () => (await voice()).held === 0)
    console.log('Pianoteq 9 received screen notes and releases on both screens')
  }
  assert.equal((await snapshot()).pos, 0)
  await mouse.move(x(23.5), front)
  await mouse.down()
  await held(60)
  await inject([144, 60, 55])
  await mouse.up()
  await held(60)
  await inject([128, 60, 0])
  await held()
  await mouse.down()
  await held(60)
  await page.evaluate(() => dispatchEvent(new Event('blur')))
  await held()
  await mouse.up()
  await btn('Разбор').click()
  await btn('Играть').click()
  await wait(async () => (await snapshot()).phase === 'waiting')
  const chord = await snapshot()
  for (const pitch of chord.expected) {
    const offset = [0.5, 0.88, 1.5, 2.12, 2.5, 3.5, 3.85, 4.5, 5, 5.5, 6.15, 6.5][pitch % 12]
    await mouse.click(x((Math.floor(pitch / 12) - 2) * 7 + 2 + offset), back)
  }
  await wait(async () => (await snapshot()).group !== chord.group)
  await btn('Пауза').click()
  await btn('В темпе').click()
  await btn('Играть').click()
  const counter = page.locator('.count-in')
  await counter.waitFor()
  const first = await snapshot()
  assert.equal(first.count, 4)
  assert.equal(first.countTotal, 4)
  assert(first.beatMs > 0)
  await delay(first.beatMs * 1.35)
  await shot(root + 'count.png')
  assert.equal(await counter.innerText(), '3')
  assert.equal(await counter.locator('path').count(), 4)
  assert.equal(await counter.evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
  await counter.waitFor({ state: 'detached', timeout: 6000 })
  assert.equal((await snapshot()).phase, 'playing')
  await btn('Пауза').click()
  await size(880, 560)
  await page.locator('header .file').click()
  await btn('На главный экран').click()
  await page.locator('.keys').waitFor()
  await delay(250)
  await shot(root + 'small-home.png')
  const compact = await page.locator('.keys').boundingBox()
  assert(Math.abs(compact.y + compact.height - 560) < 1)
  assert.deepEqual(app.errors, [])
  console.log('Home, key sound, drag, overlap with MIDI, blur, study chord and count-in passed')
} catch (error) {
  console.log('Audio state', await command('audio_status'), await voice())
  await shot(root + 'error.png')
  throw error
} finally {
  await app.close()
}
