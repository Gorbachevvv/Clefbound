// End-to-end tests for the piano roll. Only the test process and its own
// WebView2, temporary preferences and synthetic exercise are observed.
import { native, isolated, stressFile } from './native.mjs'
import { dirname, resolve } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = '.local/lesson-view/'
mkdirSync(root, { recursive: true })
const session = isolated('lesson-view')
const data = resolve(dirname(session.bin), 'userdata')
mkdirSync(data)
const settings = resolve(data, 'settings.json')
// Same shape as a 1.1 user, without a noteNames field.
writeFileSync(
  settings,
  JSON.stringify({ prefs: { live: 0.54, opacity: 0.61, digits: false, monitor: true } })
)
const results = { window: [], input: {}, captions: {} }
const report = () => writeFileSync(root + 'results.json', JSON.stringify(results, null, 2))
const near = (x, y, tolerance = 0.2) => assert(Math.abs(x - y) <= tolerance, x + ' does not match ' + y)
const file = stressFile()
const key = 'Полный экран',
  leave = 'Выйти из полноэкранного режима'

function observe() {
  // Read the actual rectangles sent to Three.js, not the projection formula.
  // The key front follows the keyboard backing in the instanced draw.
  const canvas = document.querySelector('canvas'),
    hud = document.querySelector('canvas[aria-hidden]')
  const gl = canvas.getContext('webgl2')
  const upload = gl.bufferSubData
  const metrics = (window.metrics = { frames: 0, text: [], strike: 0, inset: 0, hands: false })
  // Only the 3D hands render to a separate framebuffer before compositing.
  const bind = gl.bindFramebuffer
  gl.bindFramebuffer = function (target, buffer) {
    if (target === gl.FRAMEBUFFER && buffer) metrics.hands = true
    return bind.call(this, target, buffer)
  }
  const ink = hud.getContext('2d')
  const clear = ink.clearRect,
    print = ink.fillText
  ink.clearRect = function (...args) {
    metrics.text = []
    metrics.hands = false
    return clear.apply(this, args)
  }
  ink.fillText = function (value, x, y, ...args) {
    if (typeof value === 'string') metrics.text.push([value, x, y, this.font])
    return print.call(this, value, x, y, ...args)
  }
  gl.bufferSubData = function (target, offset, values, start = 0, length) {
    if (values instanceof Float32Array) {
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      for (let i = start; i + 11 < (length ? start + length : values.length); i += 4) {
        if (values[i] !== 0 || values[i + 2] !== w || values[i + 1] < h * 0.4 || values[i + 3] < 45) continue
        if (values[i + 4] !== 0 || values[i + 6] !== w || values[i + 7] !== 9) continue
        metrics.strike = values[i + 1]
        metrics.inset = h - values[i + 5]
        metrics.unit = values[i + 10] + 1.22
        metrics.frames++
        break
      }
    }
    return Reflect.apply(upload, this, arguments)
  }
  dispatchEvent(new Event('resize'))
}

async function run(restored) {
  const app = await native({ ...session, file: restored ? '' : file })
  const { page, shot, size, command, inject, windowAction } = app,
    p = page.mouse
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const title = (name) => page.getByTitle(name, { exact: true }).click()
  const snap = async () => (await command('test_snapshot'))[0]
  const press = (name) => page.keyboard.press(name)
  const wait = async (test) => {
    for (let i = 0; i < 140; i++) {
      if (await test()) return
      await delay(28)
    }
    throw Error('Timed out: ' + test + ' ' + JSON.stringify(await snap()))
  }
  const phase = (s) => wait(async () => (await snap()).phase === s)
  const escape = async () => {
    await press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
  }
  const settle = async () => {
    await page.locator('.timeline.scrubbing').waitFor({ state: 'detached' })
    await delay(60)
  }
  const metrics = () => page.evaluate(() => window.metrics)
  const rect = () => windowAction('bounds').split(' ').map(Number)
  const take = async (name) => {
    await delay(220)
    await shot(root + name + '.png')
  }
  const check = async (tag, inset = 24) => {
    await page.waitForFunction(() => window.metrics.strike > 0)
    await delay(260)
    const dims = await page.evaluate(() => {
      const box = (s) => document.querySelector(s)
      const canvas = box('canvas'),
        overlay = box('canvas[aria-hidden]')
      const errors = []
      const gl = canvas.getContext('webgl2')
      const error = gl.getError()
      if (error !== gl.NO_ERROR) errors.push(['piano roll', 'WebGL', error])
      for (const s of ['header', '.timeline', '.readout', '.rail']) {
        const el = box(s)
        if (el.scrollWidth > el.clientWidth + 1 && s !== '.rail')
          errors.push([s, el.clientWidth, el.scrollWidth])
      }
      const buttons = [...document.querySelectorAll('header button,.timeline button')]
      const sheet = box('.timeline > button.sheet')
      if (sheet?.innerText.trim() !== 'Ноты' || sheet !== box('.timeline').firstElementChild)
        errors.push(['Ноты', 'expected at start of timeline'])
      for (const b of buttons) {
        if (['Аппликатура', 'Уместить', '88 клавиш'].includes(b.textContent.trim()))
          errors.push([b.textContent.trim(), 'duplicate toolbar action'])
      }
      const boxes = buttons.map((b) => b.getBoundingClientRect())
      for (let i = 0; i < buttons.length; i++) {
        const a = boxes[i],
          label = buttons[i].getAttribute('title') || buttons[i].innerText
        if (a.width < 23.9 || a.height < 23.9 || a.left < -0.5 || a.right > innerWidth + 0.5)
          errors.push([label, 'bounds'])
        for (let j = 0; j < i; j++) {
          const b = boxes[j]
          if (
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.25 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.25
          )
            errors.push([label, buttons[j].innerText, 'overlap'])
        }
      }
      return {
        viewport: [innerWidth, innerHeight],
        fullscreen: box('.screen').getAttribute('aria-label'),
        errors,
        rail: box('.rail').clientWidth,
        field: [canvas.clientWidth, canvas.clientHeight],
        webgl: [canvas.width, canvas.height],
        hud: [overlay.width, overlay.height],
        dpr: devicePixelRatio,
        unit: window.metrics.unit,
        inset: window.metrics.inset,
        strike: window.metrics.strike,
        play: Math.round(box('.go').getBoundingClientRect().x),
        frames: window.metrics.frames,
      }
    })
    console.log(tag, dims.viewport, dims.inset, dims.rail, dims.errors)
    assert.deepEqual(dims.errors, [])
    assert.deepEqual(dims.hud, dims.webgl)
    near(dims.webgl[0], dims.field[0] * dims.dpr, 1)
    near(dims.webgl[1], dims.field[1] * dims.dpr, 1)
    near(dims.inset, Math.min(inset, dims.field[1] * 0.055))
    assert(dims.strike > dims.field[1] * 0.55 && dims.strike < dims.field[1])
    assert(dims.rail >= 140)
    results.window.push({ tag, ...dims })
    report()
    return dims
  }
  try {
    if (restored) {
      await size(1280, 720)
      await page.locator('.home').waitFor()
      await inject([144, 24, 55])
      await page.locator('.midi').getByText('C1', { exact: true }).waitFor()
      await inject([128, 24, 0])
      await click(key)
      await btn(leave).waitFor()
      await press('Escape')
      await btn(key).waitFor()
      await page.getByRole('button', { name: /Продолжить/ }).click()
    }
    await page.waitForSelector('.lesson canvas')
    await page.evaluate(observe)
    await page.waitForFunction(() => window.metrics.frames > 0)
    if (restored) {
      await check('restored')
      const s = await snap()
      near(s.pos, results.input.saved)
      assert((await metrics()).text.some(([label]) => label === 'G'))
      await title('Настройки')
      await click('Вид')
      assert.equal(await btn('C, D, E').getAttribute('aria-pressed'), 'true')
      assert.equal(await page.getByLabel('Тёмные полосы над чёрными клавишами').isChecked(), false)
      assert.equal(await page.getByLabel('Метки педали из MIDI').isChecked(), false)
      await escape()
      results.captions.restored = true
      report()
      return
    }

    await size(1510, 860)
    const start = rect()
    const base = await check('initial')
    near(base.unit, 1510 / 52)
    await take('initial')
    const ru = (await metrics()).text.map(([t]) => t)
    assert(!ru.includes('Ped.'), 'The dense exercise has no sustain controller')
    for (const text of ['До', 'Соль', 'Ля♯', 'Ре♯']) assert(ru.includes(text), text)
    assert(!ru.includes('До4'), 'The lesson keyboard has no octave labels since 1.2.1')
    assert(!ru.includes('Л') && !ru.includes('П'))
    results.captions.solfege = ru.length
    await click(key)
    await btn(leave).waitFor()
    const full = await check('native-full')
    near(full.unit, full.viewport[0] / 52)
    const bounds = rect()
    assert.equal(bounds[2] - bounds[0], bounds[4])
    assert.equal(bounds[3] - bounds[1], bounds[5])
    await take('full-screen')
    await press('Escape')
    await btn(key).waitFor()
    await check('after-escape')
    assert.deepEqual(rect(), start)

    await title('Масштаб клавиатуры')
    await click('Уместить фрагмент')
    const zoom = await check('fit')
    assert(zoom.unit > base.unit)
    assert((await metrics()).text.some(([label]) => label === 'Соль'))
    await take('fit')
    windowAction('maximize')
    await check('maximized-fit')
    const maxBounds = rect()
    assert.equal(maxBounds[6], 1)
    await press('F11')
    await btn(leave).waitFor()
    await check('maximized-full')
    await title('Настройки')
    await click('Вид')
    await escape()
    await btn(leave).waitFor()
    await click(leave)
    await btn(key).waitFor()
    await check('back-to-maximized')
    assert.deepEqual(rect(), maxBounds)
    windowAction('restore')
    const zoomBack = await check('fit-restored')
    assert.deepEqual(rect(), start)
    near(zoomBack.unit, zoom.unit)
    // Keep an open zoom panel consistent across a change of aspect ratio.
    await title('Масштаб клавиатуры')
    const zoomKnob = page.getByLabel('Приближение')
    const panKnob = page.getByLabel('Сдвиг')
    await zoomKnob.press('End')
    await panKnob.press('End')
    async function checkKnobs(tag) {
      const current = await check(tag)
      const whiteKeys = Math.round(current.field[0] / current.unit)
      const zoomMin = Number(await zoomKnob.getAttribute('min'))
      assert.equal(Number(await zoomKnob.inputValue()), 52 + zoomMin - whiteKeys)
      assert.equal(Number(await panKnob.getAttribute('max')), 52 - whiteKeys)
      const bounds = await page.locator('dialog').boundingBox()
      assert(bounds.x >= 10 && bounds.y >= 10 && bounds.x + bounds.width <= current.viewport[0] - 10)
      return [whiteKeys, Number(await panKnob.inputValue())]
    }
    const originalKnobs = await checkKnobs('zoom-panel')
    await press('F11')
    await btn(leave).waitFor()
    await checkKnobs('zoom-panel-full')
    await press('F11')
    await btn(key).waitFor()
    assert.deepEqual(await checkKnobs('zoom-panel-restored'), originalKnobs)
    await escape()
    await title('Масштаб клавиатуры')
    await click('Все 88 клавиш')
    const back = await check('all-keys')
    near(back.unit, base.unit)
    windowAction('minimize')
    await delay(200)
    windowAction('restore')
    await check('unminimized')
    assert.deepEqual(rect(), start)
    let previous
    for (const width of [
      880, 960, 961, 1060, 1061, 1090, 1091, 1160, 1161, 1230, 1231, 1499, 1500, 1640, 1920,
    ]) {
      await size(width, Math.max(560, Math.round((width * 9) / 16)))
      const g = await check('window-' + width)
      near(g.unit, g.field[0] / 52)
      if (previous && width - previous.viewport[0] === 1) near(g.play, previous.play, 2)
      previous = g
      if (width === 880) {
        const labels = (await metrics()).text.map(([t]) => t)
        for (const text of ['Ре♯', 'Фа', 'Ля', 'Соль', 'До']) assert(labels.includes(text), 'compact ' + text)
        await take('compact')
      }
    }
    await size(1280, 720)
    const desktop = await check('standard')
    assert((await metrics()).hands)
    await click('В темпе')
    await check('timed-no-hands', 6)
    assert(!(await metrics()).hands)
    await take('timed-no-hands')
    await click('Разбор')
    await check('study-hands')
    assert((await metrics()).hands)
    await click('Показ')
    await check('show-hands')
    assert((await metrics()).hands)
    const canvas = page.locator('canvas').first()
    const box = await canvas.boundingBox()
    const strike = desktop.strike,
      perPixel = 3800 / strike
    const x = box.x + 16.5 * desktop.unit,
      y = box.y + strike - 6
    await p.move(x, y)
    assert.match(await canvas.getAttribute('title'), /До3 · Левая/)
    await p.click(x, y)
    await page.getByText('До3 · Такт 1', { exact: true }).waitFor()
    await escape()
    await title('Настройки')
    await click('Вид')
    assert.equal(await btn('До, Ре, Ми').getAttribute('aria-pressed'), 'true')
    const lanes = page.getByLabel('Тёмные полосы над чёрными клавишами')
    assert.equal(await lanes.isChecked(), true)
    await lanes.uncheck()
    const pedal = page.getByLabel('Метки педали из MIDI')
    assert.equal(await pedal.isChecked(), true)
    await pedal.uncheck()
    assert.equal(await page.getByLabel('Непрозрачность кистей').inputValue(), '61')
    await click('C, D, E')
    await take('preferences')
    await page.getByLabel('Показывать руки').uncheck()
    await check('hands-off', 6)
    await escape()
    await click('В темпе')
    await click('Разбор')
    await check('study-hands-off', 6)
    assert(!(await metrics()).hands)
    await click('Показ')
    await title('Настройки')
    await click('Вид')
    assert(!(await page.getByLabel('Показывать руки').isChecked()))
    await page.getByLabel('Показывать руки').check()
    await escape()
    await check('hands-on')
    const en = (await metrics()).text.map(([t]) => t)
    for (const text of ['C', 'G', 'A♯', 'D♯']) assert(en.includes(text), text)
    assert(!en.includes('C4'))
    assert(!en.some((t) => /[А-Яа-я]/.test(t)))
    results.captions.letters = en.length
    await take('letters')
    await p.click(x, y)
    await page.getByText('C3 · Такт 1', { exact: true }).waitFor()
    await escape()
    await p.move(100, box.y + strike + 50)
    await p.wheel(0, -120)
    await delay(250)
    near((await snap()).pos, 0)

    // Each burst is committed once, after a silent local preview.
    const first = await snap()
    await p.move(100, box.y + 125)
    for (let i = 0; i < 3; i++) await p.wheel(0, -100)
    await page.locator('.timeline.scrubbing').waitFor()
    near((await snap()).pos, 0)
    await settle()
    const wheel = await snap()
    near(wheel.pos, 300 * perPixel)
    assert.equal(wheel.pass - first.pass, 1)
    assert.equal(wheel.phase, 'paused')
    results.input.wheel = wheel.pos
    await page.keyboard.down('Shift')
    await p.wheel(0, 100)
    await page.keyboard.up('Shift')
    await page.locator('.timeline.scrubbing').waitFor()
    await settle()
    const fine = await snap()
    near(fine.pos, wheel.pos - 20 * perPixel)
    results.input.fine = wheel.pos - fine.pos

    await p.down()
    await p.move(100, box.y + 225, { steps: 10 })
    await page.locator('.timeline.scrubbing').waitFor()
    const preview = Number(await page.locator('.track').getAttribute('aria-valuenow'))
    near(preview, fine.pos + 100 * perPixel, 0.51)
    near((await snap()).pos, fine.pos)
    await take('drag')
    await p.up()
    await settle()
    const dragged = await snap()
    near(dragged.pos, fine.pos + 100 * perPixel)
    assert.equal(dragged.phase, 'paused')
    assert.equal(await page.locator('dialog').count(), 0)
    results.input.pull = dragged.pos - fine.pos
    await p.down()
    await p.move(90, box.y + 115, { steps: 5 })
    await press('Escape')
    await p.up()
    await settle()
    near((await snap()).pos, dragged.pos)

    await click('Играть')
    await phase('playing')
    await delay(280)
    await p.move(170, box.y + 100)
    await p.down()
    await p.move(180, box.y + 235, { steps: 8 })
    await phase('paused')
    const target = Number(await page.locator('.track').getAttribute('aria-valuenow'))
    const held = await snap()
    await delay(235)
    near((await snap()).pos, held.pos)
    await p.up()
    await phase('playing')
    const resumed = await snap()
    near(resumed.origin, target, 1)
    assert.equal(resumed.count, 0)
    results.input.resume = resumed.origin
    await press('F11')
    await btn(leave).waitFor()
    await check('during-play')
    const during = await snap()
    assert.equal(during.pass, resumed.pass)
    assert(during.pos > resumed.pos)
    await press('F11')
    await btn(key).waitFor()
    await check('back-during-play')
    assert.equal((await snap()).pass, resumed.pass)
    await p.move(200, box.y + 100)
    await p.wheel(0, -100)
    await page.locator('.timeline.scrubbing').waitFor()
    await press('Space')
    await settle()
    await delay(350)
    await phase('paused')
    await page.locator('.track').press('Home')
    await wait(async () => (await snap()).pos === 0)
    await p.move(x, y)
    await p.down()
    await p.move(x, y + 76, { steps: 8 })
    await p.up()
    await settle()
    near((await snap()).pos, 76 * perPixel)
    assert.equal(await page.locator('dialog').count(), 0)
    await page.locator('.track').press('Home')
    await wait(async () => (await snap()).pos === 0)
    await inject([1])
    await click('Разбор')
    await click('Играть')
    await phase('waiting')
    await page.locator('.missing').waitFor()
    const text = await page.locator('.missing').innerText()
    assert.match(text, /C3/)
    assert.match(text, /D♯4/)
    await take('study')
    // Escape preserves a partly solved chord, even if the native audio
    // was paused for the entire drag.
    await inject([144, 63, 70])
    await wait(async () => (await snap()).done.includes(63))
    await inject([128, 63, 0])
    await p.move(180, box.y + 125)
    await p.down()
    await p.move(180, box.y + 245, { steps: 5 })
    await page.locator('.timeline.scrubbing').waitFor()
    await press('Escape')
    await p.up()
    await settle()
    await phase('waiting')
    assert.deepEqual((await snap()).done, [63])
    results.input.chordAfterCancel = (await snap()).done
    await p.move(180, box.y + 125)
    await p.wheel(0, -120)
    await page.locator('.timeline.scrubbing').waitFor()
    await settle()
    await phase('waiting')
    assert((await snap()).pos > 800)
    await p.down()
    await p.move(175, box.y + 215, { steps: 6 })
    await page.locator('.timeline.scrubbing').waitFor()
    await inject([])
    await page.getByText('MIDI отключён · Пауза', { exact: true }).waitFor()
    await p.up()
    await settle()
    await phase('paused')
    await inject([1])
    await btn('Продолжить').waitFor()
    await delay(240)
    assert.equal((await snap()).phase, 'paused')
    await click('Продолжить')
    await phase('waiting')
    await click('Пауза')
    await phase('paused')
    await click('Показ')
    await page.locator('.track').press('End')
    await wait(async () => (await snap()).pos > 85000)
    const end = await snap()
    await p.move(100, box.y + 120)
    await p.wheel(0, -50)
    await delay(240)
    near((await snap()).pos, end.pos)
    await p.wheel(0, 132)
    await page.locator('.timeline.scrubbing').waitFor()
    await settle()
    results.input.saved = (await snap()).pos
    near(results.input.saved, end.pos - 132 * perPixel)
    assert.deepEqual(app.errors, [])
    report()
  } catch (e) {
    await shot(root + 'error.png').catch(() => {})
    console.log((await page.locator('body').innerText()).slice(0, 450))
    throw e
  } finally {
    await app.close()
  }
}
await run(false)
const stored = JSON.parse(readFileSync(settings, 'utf8')).prefs
assert.equal(stored.noteNames, 'letters')
assert.equal(stored.monitor, true)
near(stored.live, 0.54, 0.00001)
await run(true)
console.log('Native window, gestures and pitch captions passed')
