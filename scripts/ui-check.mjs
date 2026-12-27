import { native, isolated, stressFile } from './native.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const root = '.local/ui/'
mkdirSync(root, { recursive: true })
const report = {}
const measure = async () => {
  const get = (sel) => document.querySelector(sel)
  const widths = (sel) => {
    const a = get(sel)
    if (!a) return null
    return [
      a.clientWidth,
      a.scrollWidth,
      a.getBoundingClientRect().right,
      a.getBoundingClientRect().height,
    ].map(Math.round)
  }
  return {
    w: innerWidth,
    h: innerHeight,
    dpr: devicePixelRatio,
    header: widths('header'),
    time: widths('.timeline'),
    rail: widths('.rail'),
    status: widths('.readout'),
    go: widths('.go'),
    file: widths('.file small'),
    coach: widths('.coach'),
    canvas: widths('canvas'),
    pixels: get('canvas')?.width,
    overflow: [...document.querySelectorAll('button:not(.file)')]
      .filter((e) => e.scrollWidth - e.clientWidth > 1)
      .map((e) => e.innerText),
  }
}
const scenario = async (name, options, exercise) => {
  const app = await native(options)
  const { page, size, command, inject, shot, selectFile } = app
  const snapshot = () => command('test_snapshot')
  const snap = async () => (await snapshot())[0]
  const opts = async () => (await snapshot())[2]
  const until = async (callback) => {
    for (let i = 0; i < 130; i++) {
      if (await callback()) return
      await delay(35)
    }
    throw Error('Condition failed ' + callback.toString() + ' ' + JSON.stringify(await snapshot()))
  }
  const btn = (s) => page.getByRole('button', { name: s, exact: true })
  const title = (s) => page.getByTitle(s, { exact: true }).click()
  const click = (s) => btn(s).click()
  const esc = async () => {
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
  }
  const take = async (filename) => {
    await page.mouse.move(72, 310)
    await delay(280)
    await shot(root + filename + '.png')
  }
  try {
    console.log(name)
    await exercise({
      page,
      size,
      snapshot,
      snap,
      opts,
      inject,
      command,
      selectFile,
      btn,
      title,
      click,
      esc,
      take,
      until,
    })
    assert.deepEqual(app.errors, [])
    report[name] ??= 'passed'
    writeFileSync(root + 'results.json', JSON.stringify(report, null, 2))
  } catch (err) {
    await shot(root + name + '-error.png')
    console.log(await page.locator('body').innerText(), await snapshot())
    throw err
  } finally {
    await app.close()
  }
}
const session = isolated('actions')
async function actions({ page, size, snap, opts, btn, click, title, esc, take, selectFile, until }) {
  await size(1280, 720)
  assert.match(await page.locator('.midi').innerText(), /Инструмент не подключён/)
  await click('Открыть MIDI')
  console.log(selectFile('tests/midi/broken.mid'))
  const alert = page.getByRole('alert')
  await alert.waitFor()
  assert.match(await alert.innerText(), /повреждён/)
  await take('broken')
  await click('Закрыть')
  await page.keyboard.press('Control+o')
  console.log(selectFile(stressFile()))
  await page.locator('.field canvas').first().waitFor()
  const file = page.locator('header .file')
  assert.match(await file.innerText(), /Плотный фрагмент для проверки/)
  assert.match(await file.getAttribute('title'), /длинного названия/)
  await title('Настройки')
  await click('Вид')
  const alpha = page.getByLabel('Непрозрачность кистей')
  await alpha.press('Home')
  assert.equal(await alpha.inputValue(), '12')
  await page.getByLabel('Показывать руки').uncheck()
  assert(await alpha.isDisabled())
  await page.getByLabel('Показывать руки').check()
  await alpha.press('End')
  assert.equal(await alpha.inputValue(), '100')
  await click('Клавиши')
  await page.keyboard.press('Tab')
  await esc()
  assert.equal(await page.evaluate(() => document.activeElement?.title), 'Настройки')
  assert(await page.evaluate(() => document.activeElement?.matches(':focus-visible')))
  await title('Перейти к такту')
  await page.getByLabel('С такта').fill('5')
  await page.getByLabel('По такт').fill('2')
  assert(await btn('Повторять').isDisabled())
  assert.match(await alert.innerText(), /не раньше/)
  await take('invalid')
  await esc()
  await title('Следующее вступление')
  await until(async () => Math.abs((await snap()).pos - 166.667) < 0.01)
  await page.keyboard.press('Shift+ArrowLeft')
  await until(async () => (await snap()).pos === 0)
  await page.keyboard.press('ArrowRight')
  await until(async () => Math.abs((await snap()).pos - 2666.67) < 0.1)
  const physical = async (code, key) =>
    page.evaluate(
      ([code, key]) =>
        window.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true })),
      [code, key]
    )
  await physical('KeyA', 'ф')
  await until(async () => (await opts()).a > 2666)
  await page.keyboard.press('ArrowRight')
  await until(async () => (await snap()).pos > 5333)
  await physical('KeyB', 'и')
  await until(async () => Math.abs((await opts()).b - 8000) < 0.1)
  await physical('KeyR', 'к')
  await until(async () => ['playing', 'count'].includes((await snap()).phase))
  await page.keyboard.press('Space')
  await until(async () => (await snap()).phase === 'paused')
  assert(Math.abs((await snap()).pos - 2666.67) < 230)
  const track = await page.locator('.track').boundingBox()
  const thumb = page.locator('.head')
  const shift = () => thumb.evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m41)
  await page.mouse.move(track.x + track.width * 0.36, track.y + 9)
  await page.mouse.down()
  await page.mouse.move(track.x + track.width * 0.43, track.y + 9, { steps: 10 })
  await delay(80)
  const fraction = (await shift()) / track.width
  assert(Math.abs(fraction - 0.43) < 0.003)
  assert((await snap()).pos < 4000)
  assert.match(await page.locator('.numbers').innerText(), /14 /)
  await takeScrub()
  async function takeScrub() {
    await page.screenshot({ path: root + 'scrub.png' })
  }
  await page.mouse.up()
  await until(async () => Math.abs((await snap()).pos - 85333.376 * fraction) < 5)
  const position = (await snap()).pos
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype,
      draw = proto.fillText
    window.edges = {}
    proto.fillText = function (text, x, ...args) {
      if (text === '15' || text === '16') window.edges[text] = x
      return draw.call(this, text, x, ...args)
    }
  })
  await title('Масштаб клавиатуры')
  await page.getByLabel('Приближение').press('End')
  await page.getByLabel('Сдвиг').press('End')
  await esc()
  await click('Играть')
  const fit = page.getByRole('button', { name: /Пауза и уместить/ })
  await fit.waitFor()
  await take('outside')
  report.edgeLabels = await page.evaluate(() => window.edges)
  assert.deepEqual(report.edgeLabels, { 15: 1258, 16: 1258 })
  assert(await page.getByTitle('Масштаб клавиатуры', { exact: true }).isDisabled())
  await fit.click()
  await until(async () => (await snap()).phase === 'paused')
  assert(!(await page.locator('.readout').innerText()).includes('Уместить ноты'))
  await click('Разбор')
  await title('Руки и дорожки')
  await click('Правая')
  await title('Скорость')
  await click('125')
  await esc()
  await title('Метроном')
  await until(async () => (await opts()).metro)
  const saved = await snap(),
    practice = await opts()
  assert(saved.pos >= position && saved.pos < position + 3000)
  report.bookmark = { pos: saved.pos, practice }
  await title('Руки и дорожки')
  await click('Назначить дорожки и каналы')
  await title('Прослушать канал 1')
  await until(async () => (await opts()).preview === 0)
  await title('Прослушать канал 2')
  await until(async () => (await opts()).preview === 1)
  await take('preview')
  assert((await snap()).pos < 1900)
  assert.equal((await opts()).mode, 'show')
}
async function restored({ page, opts, snap, take, until, esc, title, click }) {
  await page.getByRole('button', { name: /Продолжить/ }).click()
  await page.locator('.field canvas').first().waitFor()
  assert.deepEqual(await opts(), report.bookmark.practice)
  assert(Math.abs((await snap()).pos - report.bookmark.pos) < 0.001)
  await take('restored')
  await title('Руки и дорожки')
  await click('Назначить дорожки и каналы')
  const lanes = page.locator('.lane select')
  assert.equal(await lanes.count(), 2)
  const undo = page.getByRole('button', { name: 'Отменить правку', exact: true })
  const choice = lanes.first()
  for (const part of ['left', 'right', 'back', 'off', 'auto']) {
    await choice.selectOption(part)
    await until(async () => (await choice.isEnabled()) && (await undo.isEnabled()))
    assert.equal(await choice.inputValue(), part)
  }
  await page.getByLabel('Партия отрезка').selectOption('left')
  await click('Применить к отрезку')
  await until(async () => await undo.isEnabled())
  await take('assigned')
  await undo.click()
  await esc()
  await page.keyboard.press('Control+z')
  await until(async () => /Правка отменена/.test(await page.locator('.readout').innerText()))
  await title('Руки и дорожки')
  await click('Назначить дорожки и каналы')
  assert.equal(await choice.inputValue(), 'off')
  await esc()
}
if (!process.argv.includes('--dpi-only')) {
  await scenario('actions', session, actions)
  await scenario('restored', session, restored)
}
if (!process.argv.includes('--actions-only'))
  for (const scale of [1, 1.25, 1.5]) {
    const label = 'scale-' + scale * 100
    await scenario(
      label,
      { ...isolated('dpi'), scale, file: stressFile() },
      async ({ page, size, click, title, inject, take, until, snap, opts }) => {
        await page.locator('.field canvas').first().waitFor()
        await inject([1])
        const list = (report[label] = [])
        const verify = async () => {
          const dims = await page.evaluate(measure)
          assert.equal(dims.dpr, scale)
          assert.equal(dims.header[0], dims.header[1])
          assert.equal(dims.time[0], dims.time[1])
          assert.equal(dims.go[0], dims.go[3])
          assert(dims.rail[0] >= 140)
          assert(Math.abs(dims.pixels - dims.canvas[0] * scale) <= 1)
          assert.deepEqual(dims.overflow, [])
          list.push(dims)
        }
        for (const width of scale === 1 ? [880, 1280, 1920] : [1280, 1920]) {
          await size(width, Math.max(560, (width * 9) / 16))
          await verify()
        }
        await size(1280, 720)
        await take(label + '-start')
        await click('Соединить руки')
        await click('Сразу вместе')
        await until(async () => (await snap()).phase === 'waiting')
        await verify()
        await take(label + '-waiting')
        const railWidth = list.at(-1).rail[0]
        for (const stage of ['Послушай', 'Правая', 'Левая', 'Вместе', 'Закрепи']) {
          await title(stage)
          await until(
            async () =>
              (await opts()).stage === ['', 'Послушай', 'Правая', 'Левая', 'Вместе', 'Закрепи'].indexOf(stage)
          )
          await delay(55)
          await verify()
          assert(Math.abs(list.at(-1).rail[0] - railWidth) <= 1)
        }
        await click('Пауза')
      }
    )
  }
console.log('Native UI checks passed')
