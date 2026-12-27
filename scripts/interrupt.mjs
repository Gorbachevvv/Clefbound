import { native, isolated } from './native.mjs'
import { film } from './film.mjs'
import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
const tag = process.argv[2] || 'after'
const before = tag === 'before'
const app = await native({
  ...isolated('interrupt', process.env.CLEFBOUND_TEST_BIN || (before ? '.local/pre-ui.exe' : undefined)),
  file: 'tests/midi/poses.mid',
})
const { page, size, command, inject, shot } = app
const root = '.local/motion-' + tag + '/'
const title = (t) => page.getByTitle(t, { exact: true })
const snap = async () => await command('test_snapshot')
const expectMode = async (mode) => assert.equal((await snap())[2].mode, mode)
mkdirSync(root, { recursive: true })
const result = []
const exec = async (type, o = {}) => command('act', { action: { type, ...o } })
try {
  await size(1280, 720)
  await page.waitForSelector('.field canvas')
  await inject([1])
  const session = await page.context().newCDPSession(page)
  await session.send('Animation.enable')
  await delay(400)
  await shot(root + 'initial.png')
  const play = async (slow, reduced, record) => {
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
    await session.send('Animation.setPlaybackRate', { playbackRate: slow ? 0.25 : 1 })
    const done = record ? await film(page, 'panels-' + tag, 1280) : null
    for (const [name, ms] of [
      ['Скорость', 180],
      ['Настройки', 240],
    ]) {
      for (const frac of [0.3, 0.7]) {
        await page.evaluate(
          ({ name }) => {
            window.taps = []
            window.begin = performance.now()
            window.rolling = true
            const draw = () => {
              const el = document.querySelector('dialog')
              const styles = el && getComputedStyle(el)
              window.taps.push([
                +(performance.now() - window.begin).toFixed(2),
                !!el?.open,
                Number(styles?.opacity ?? 0),
                styles?.transform ?? '-',
                styles?.pointerEvents ?? '-',
              ])
              if (window.rolling) window.monitorFrame = requestAnimationFrame(draw)
            }
            const trigger = document.querySelector('button[title="' + name + '"]')
            trigger.focus()
            trigger.click()
            window.monitorFrame = requestAnimationFrame(draw)
          },
          { name }
        )
        await delay((slow ? 4 : 1) * ms * frac)
        const when = await page.evaluate(() => performance.now() - window.begin)
        await page.keyboard.press('Escape')
        const focus = await page.evaluate(() => document.activeElement?.getAttribute('title'))
        const stopped = await page.evaluate(() => !document.querySelector('dialog[open]'))
        await delay((slow ? 4 : 1) * 260)
        const ticks = await page.evaluate(() => {
          window.rolling = false
          cancelAnimationFrame(window.monitorFrame)
          return window.taps
        })
        const clean = (await page.locator('dialog').count()) === 0
        result.push({ name, slow, reduced, frac, when, focus, stopped, clean, ticks })
        assert(clean && stopped)
        if (!before) assert.equal(focus, name)
      }
    }
    await done?.()
  }
  await play(true, false, true)
  await play(false, false, false)
  await play(false, true, false)
  await play(true, true, false)
  await session.send('Animation.setPlaybackRate', { playbackRate: 1 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Use native hit testing instead of dispatching a click to a covered element.
  const modeButton = page.getByRole('button', { name: 'Разбор', exact: true })
  const box = await modeButton.boundingBox()
  await title('Скорость').click()
  await delay(58)
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await delay(180)
  const through = (await snap())[2].mode
  console.log('outside click ->', through)
  if (!before) assert.equal(through, 'study')
  await page.keyboard.press('Escape')
  // Opening again during an unfinished exit must never lose the last click.
  const states = []
  for (let i = 0; i < 5; i++) {
    await title('Скорость').click({ force: true })
    await delay(57)
    states.push(await page.locator('dialog[open]').count())
  }
  console.log('five toggles ->', states)
  if (!before) assert.deepEqual(states, [1, 0, 1, 0, 1])
  await page.keyboard.press('Escape')
  await delay(220)
  for (const name of ['Разбор', 'В темпе', 'Показ', 'Разбор', 'Показ']) {
    await page.getByRole('button', { name, exact: true }).click({ force: true })
    await delay(44)
  }
  await expectMode('show')
  // A controlled two-octave transfer where one finger is still tied.
  const opts = (await snap())[2]
  await exec('start', {
    pos: 4180,
    practice: { ...opts, mode: 'show', hand: 'auto', speed: 25, stage: 0, looping: false },
  })
  const [s] = await snap()
  await delay(Math.max(0, s.epoch - s.wall + (4440 - s.origin) / s.rate))
  await exec('pause')
  const pause = (await snap())[0]
  assert.equal(pause.phase, 'paused')
  await delay(370)
  assert.equal((await snap())[0].pos, pause.pos)
  await shot(root + 'frozen.png')
  console.log('paused transfer', pause.pos)
  // Repeated drag in both directions while the engine is running.
  await exec('seek', { pos: 0, keep: false })
  await title('Повтор A–B').click()
  await page.getByRole('button', { name: 'Играть', exact: true }).click()
  await delay(100)
  const rail = await page.locator('.rail').boundingBox()
  const changed = []
  for (const [handle, ratio] of [
    ['a', 0.111],
    ['b', 0.47],
    ['b', 0.29],
    ['a', 0.031],
  ]) {
    const g = await page.locator('.handle.' + handle).boundingBox()
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
    await page.mouse.down()
    await page.mouse.move(rail.x + rail.width * ratio, rail.y + rail.height / 2, { steps: 5 })
    await page.mouse.up()
    await delay(70)
    const [cur, , p] = await snap()
    changed.push([handle, cur.phase, p.a, p.b])
    assert(cur.phase === 'playing' && p.a < p.b && p.looping, JSON.stringify(changed))
  }
  assert.notEqual(changed[0][2], 0)
  assert.notEqual(changed[1][3], changed[2][3])
  assert.notEqual(changed[0][2], changed[3][2])
  await exec('pause')
  await shot(root + 'drag.png')
  const status = await command('audio_status')
  console.log('dragged', changed)
  console.log('audio', status)
  assert.deepEqual(app.errors, [])
  writeFileSync(
    root + 'outcome.json',
    JSON.stringify({ states, through, pause: pause.pos, changed, status }, null, 2)
  )
} finally {
  writeFileSync(root + 'animation.json', JSON.stringify(result))
  await app.close()
}
