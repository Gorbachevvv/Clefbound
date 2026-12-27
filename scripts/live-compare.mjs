// In this harness only, variant B reveals two reserved controls on focus,
// pause or hover. The captured WebGL frame and both inputs stay identical.
import { native, isolated, stressFile } from './native.mjs'
import { launch } from './browser.mjs'
import { readFileSync, mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = 'docs/1.2/compare/'
mkdirSync(dir, { recursive: true })
const app = await native({ ...isolated('compare'), file: stressFile() })
const { page, inject, size, shot, command } = app
const click = (s) => page.getByRole('button', { name: s, exact: true }).click()
const order = []
try {
  await page.waitForSelector('.field canvas')
  await inject([1])
  await click('Разбор')
  await click('Играть')
  await delay(400)
  for (const k of [63, 67, 72]) await inject([144, k, 80])
  await delay(500)
  const [state] = await command('test_snapshot')
  assert.equal(state.phase, 'waiting')
  assert.deepEqual(state.done, [63, 67, 72])
  assert.deepEqual(
    state.expected.filter((k) => !state.done.includes(k)),
    [48, 55]
  )
  await page.mouse.move(110, 235)
  await page.addStyleTag({
    content:
      'body.variant-b:has(button[aria-label="Пауза"]) :is(header .tools,.timeline .range):not(:hover,:focus-within) :is(.part,[title="Повтор A–B"]){opacity:0}',
  })
  const repeat = page.getByTitle('Повтор A–B')
  for (const w of [1280, 1920]) {
    await size(w, (w * 9) / 16)
    let box
    for (const name of ['A', 'B']) {
      await page.evaluate((b) => document.body.classList.toggle('variant-b', b), name === 'B')
      await delay(230)
      const now = await page.locator('canvas').first().boundingBox()
      if (box) assert.deepEqual(box, now)
      box = now
      const path = dir + name + '-real-' + w + '.png'
      assert.equal(await repeat.evaluate((el) => getComputedStyle(el).opacity), name === 'A' ? '1' : '0')
      await shot(path)
      order.push(path)
      console.log(path, box)
    }
    await repeat.focus()
    await delay(180)
    assert.equal(await repeat.evaluate((el) => getComputedStyle(el).opacity), '1')
    await page.locator('canvas').first().focus()
    await page.evaluate(() => document.activeElement?.blur())
  }
  assert.deepEqual(app.errors, [])
} finally {
  await app.close()
}
const browser = await launch()
try {
  const overview = await browser.newPage({ viewport: { width: 1120, height: 630 } })
  const images = order
    .map(
      (path) => '<img width="560" src="data:image/png;base64,' + readFileSync(path).toString('base64') + '">'
    )
    .join('')
  await overview.setContent(
    '<body style="display:grid;grid-template-columns:repeat(2,560px);margin:0">' + images + '</body>'
  )
  await overview.screenshot({ path: dir + 'overview-real.png' })
} finally {
  await browser.close()
}
