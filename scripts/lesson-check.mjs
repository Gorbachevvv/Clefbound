import { native, isolated } from './native.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
const root = '.local/lesson/'
mkdirSync(root, { recursive: true })
const app = await native({
  ...isolated('lesson', process.env.CLEFBOUND_TEST_BIN),
  file: 'tests/midi/mixed.midi',
})
const { page, inject, size, shot, command } = app
const snapshot = () => command('test_snapshot')
const snap = async () => (await snapshot())[0]
const button = (s) => page.getByRole('button', { name: s, exact: true })
const click = async (s) => button(s).click()
const title = async (s) => page.getByTitle(s, { exact: true }).click()
const escape = () => page.keyboard.press('Escape')
const save = async (name) => {
  await page.mouse.move(1100, 310)
  await delay(250)
  await shot(root + name + '.png')
}
const wait = async (phase, max = 12500) => {
  const deadline = Date.now() + max
  while (Date.now() < deadline) {
    const s = await snap()
    if (s?.phase === phase) return s
    await delay(45)
  }
  throw Error('Expected ' + phase + ' got ' + JSON.stringify(await snapshot()))
}
async function group(expected) {
  const s = await wait('waiting')
  assert.deepEqual(s.expected, expected)
  for (const key of expected) await inject([0x90, key, 69])
  await delay(42)
  for (const key of expected) await inject([0x80, key, 0])
}
async function pass() {
  await wait('count')
  const [s, epoch, opts] = await snapshot()
  console.log('Timed', opts)
  assert.equal(opts.speed, 50)
  assert.equal(opts.stage, 5)
  assert.equal(opts.a, 0)
  let dt = epoch - s.wall
  assert(dt > 0)
  for (const [t, pitches] of [
    [0, [48, 64]],
    [500, [50, 64]],
    [1000, [52, 67]],
  ]) {
    const target = epoch + t / 0.5
    const latency = target - (await command('time_now'))
    if (latency > 0) await delay(latency)
    for (const k of pitches) await inject([0x90, k, 76])
    await delay(75)
    for (const k of pitches) await inject([0x80, k, 0])
  }
  await wait('ended', 5800)
  await page.locator('dialog').waitFor()
  const text = await page.locator('dialog').innerText()
  console.log(text)
  assert.match(text, /100% нот вовремя/)
}
try {
  await size(1280, 720)
  await page.waitForSelector('.field canvas')
  await inject([1])
  await delay(120)
  await title('Настройки')
  await save('settings')
  await click('Урок')
  await page.getByLabel('Отсчёт перед игрой').press('Home')
  await page.getByLabel('Отсчёт перед игрой').press('ArrowRight')
  await save('offsets')
  await escape()
  console.log('focus', await page.evaluate(() => document.activeElement?.getAttribute('title')))
  await title('Руки и дорожки')
  await click('Назначить дорожки и каналы')
  await save('tracks')
  await title('Прослушать канал 1')
  await delay(500)
  assert.equal((await snapshot())[2].preview, 0)
  await title('Прекратить прослушивание')
  await delay(200)
  assert.equal((await snapshot())[2].preview, null)
  await escape()
  await title('Масштаб клавиатуры')
  await click('Уместить фрагмент')
  await save('fit')
  await title('Скорость')
  await click('100')
  await escape()
  await delay(120)
  console.log(await snapshot())
  await click('Соединить руки')
  await click('Этот такт')
  await save('join')
  await click('Начать с показа')
  await wait('playing')
  await save('coach1')
  await wait('ended')
  console.log('Demo finished')
  await title('Правая')
  await wait('waiting')
  await save('coach2')
  await group([64])
  await group([64])
  await group([67])
  await wait('ended')
  console.log('Right finished')
  await title('Левая')
  await group([48])
  await group([50])
  await group([52])
  await wait('ended')
  console.log('Left finished')
  await title('Вместе')
  await wait('waiting')
  await inject([0x90, 64, 76])
  await delay(80)
  await save('coach4')
  assert.deepEqual((await snap()).done, [64])
  await inject([0x90, 48, 76])
  await delay(55)
  await inject([0x80, 48, 0])
  await inject([0x80, 64, 0])
  await group([50, 64])
  await group([52, 67])
  await wait('ended')
  console.log('Together finished')
  await title('Закрепи')
  await pass()
  await save('success')
  await click('Ещё раз')
  await pass()
  await save('streak')
  await click('Ускорить до 55%')
  await wait('count')
  assert.equal((await snapshot())[2].speed, 55)
  await wait('ended')
  await save('miss')
  await click('Разобрать эти два такта')
  const s = await wait('waiting')
  console.log('Suggested study', s)
  await inject([])
  await wait('paused')
  await save('lost')
  await inject([1])
  await delay(100)
  await click('Продолжить')
  await wait('waiting')
  await click('Пауза')
  await click('Выйти из урока')
  await click('Показ')
  await delay(300)
  console.log('Audio and errors', await command('audio_status'), app.errors)
  assert.deepEqual(app.errors, [])
} catch (e) {
  await shot(root + 'error.png')
  console.error(await page.locator('body').innerText(), await snapshot())
  throw e
} finally {
  await app.close()
}
