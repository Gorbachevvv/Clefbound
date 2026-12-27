// Isolated WebView2 test. Uses only the bundled practice exercise.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { native, isolated } from './native.mjs'

const session = isolated('sheet')
const dir = resolve(dirname(session.bin), 'userdata')
mkdirSync(dir)
const prefs = resolve(dir, 'settings.json')
writeFileSync(prefs, JSON.stringify({ prefs: { count: 0, sample: 0, backing: 0, opacity: 0.6 } }))
const root = '.local/sheet/'
mkdirSync(root, { recursive: true })

async function run(restored) {
  const app = await native({ ...session, offline: true })
  const { page, size, shot, command, inject } = app
  const button = (name) => page.getByRole('button', { name, exact: true })
  const toggle = button('Нотный стан')
  const score = page.locator('.score canvas')
  const cursor = () => page.locator('.score .cursor').evaluate((e) => e.getBoundingClientRect().x)
  const snapshot = async () => (await command('test_snapshot'))[0]
  const waitBar = (bar) => page.waitForSelector('.score canvas[aria-valuenow="' + bar + '"]')
  const ready = () => page.waitForFunction(() => document.querySelector('.score .measure')?.offsetWidth > 0)
  async function checkLayout(w, h) {
    await size(w, h)
    await ready()
    const result = await page.evaluate(() => {
      const sheet = document.querySelector('.score canvas')
      const roll = document.querySelector('.field canvas')
      const rail = document.querySelector('.timeline')
      return {
        gap: roll.getBoundingClientRect().top - sheet.getBoundingClientRect().bottom,
        overflow: rail.scrollWidth - rail.clientWidth,
        pixels: Math.abs(sheet.width - sheet.clientWidth * devicePixelRatio),
        content: sheet
          .getContext('2d')
          .getImageData(0, 0, sheet.width, sheet.height)
          .data.filter((v, i) => i % 4 === 3 && v > 100).length,
        field: roll.clientHeight,
      }
    })
    console.log(w, h, result)
    assert(
      result.overflow <= 1 &&
        result.pixels <= 1 &&
        Math.abs(result.gap) <= 1 &&
        result.content > 2000 &&
        result.field > 280
    )
  }
  async function take(name) {
    await page.mouse.move(50, 340)
    await delay(240)
    await shot(root + name + '.png')
  }
  try {
    await size(1280, 720)
    await page.getByRole('button', { name: /^Две линии/ }).click()
    await toggle.waitFor()
    if (restored) {
      await ready()
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
      assert.equal(await page.locator('.score.light').count(), 1)
      assert.deepEqual(app.errors, [])
      return
    }
    assert.equal(await score.count(), 0)
    const full = await page.locator('.field').evaluate((e) => e.clientHeight)
    await toggle.click()
    await ready()
    await checkLayout(1280, 720)
    const x = await cursor()
    await take('graphite')
    await page.keyboard.press('Shift+ArrowRight')
    await page.waitForFunction(
      (x) => document.querySelector('.score .cursor').getBoundingClientRect().x > x + 12,
      x
    )
    const second = await cursor()
    await score.click({ position: { x: x + 1, y: 50 } })
    await delay(120)
    assert.equal((await snapshot()).pos, 0)
    await score.click({ position: { x: second + 1, y: 55 } })
    await delay(120)
    assert.equal((await snapshot()).pos, 750)
    await button('Играть').click()
    await delay(390)
    assert((await cursor()) > second)
    await toggle.click()
    await score.waitFor({ state: 'detached' })
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
    assert.equal((await snapshot()).phase, 'playing')
    assert.equal(await page.locator('.field').evaluate((e) => e.clientHeight), full)
    await page.keyboard.press('s')
    await ready()
    await button('Пауза').click()
    await score.press('End')
    await waitBar(8)
    await take('last')
    await score.press('Home')
    await waitBar(1)
    await page.keyboard.press('ArrowRight')
    await waitBar(2)
    await page.getByTitle('Настройки', { exact: true }).click()
    await button('Вид').click()
    await button('Светлый').click()
    const check = page.getByLabel('Нотный стан над падающими нотами')
    await check.uncheck()
    await score.waitFor({ state: 'detached' })
    await check.check()
    await ready()
    await take('settings')
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
    await checkLayout(1440, 840)
    await take('paper')
    await checkLayout(880, 560)
    await inject([1])
    await delay(120)
    await button('Соединить руки').click()
    await button('Этот такт').click()
    await button('Начать с показа').click()
    await page.getByTitle('Правая', { exact: true }).click()
    await page.locator('.wait').waitFor()
    assert.match(await page.locator('.wait').innerText(), /Ми♭4/)
    await checkLayout(880, 560)
    await take('small-study')
    const frozen = await cursor()
    await delay(240)
    assert.equal(await cursor(), frozen)
    for (const pitch of (await snapshot()).expected) await inject([144, pitch, 70])
    await delay(300)
    assert((await cursor()) > frozen)
    assert.deepEqual(app.errors, [])
  } catch (e) {
    await shot(root + 'error.png').catch(() => {})
    throw e
  } finally {
    await app.close()
  }
}
await run(false)
const saved = JSON.parse(readFileSync(prefs, 'utf8')).prefs
assert(saved.showSheet && saved.lightSheet && saved.opacity === 0.6)
await run(true)
console.log('MIDI sheet in both themes, seek, playback, study wait and restart passed')
