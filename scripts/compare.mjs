import { mkdir } from 'node:fs/promises'
import { createServer } from 'vite'
import { launch } from './browser.mjs'
const server = await createServer({ server: { port: 1422, host: '127.0.0.1' } })
await server.listen()
const browser = await launch()
try {
  const page = await browser.newPage()
  page.on('pageerror', console.error)
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
  await mkdir('docs/compare', { recursive: true })
  for (const width of [1280, 1920]) {
    const height = (width * 9) / 16
    await page.setViewportSize({ width, height })
    for (const name of ['A', 'B']) {
      await page.goto('http://127.0.0.1:1422/lab/?' + name)
      await page.waitForFunction(() => window.sample)
      await page.evaluate(async () => {
        await document.fonts.ready
        window.sample(1550)
      })
      await page.waitForTimeout(300)
      const file = 'docs/compare/' + name + '-' + width + '.png'
      console.log(
        file,
        await page.evaluate(() => [
          document.body.scrollWidth,
          document.querySelector('canvas').getBoundingClientRect().height,
        ])
      )
      await page.screenshot({ path: file })
      await page.locator('[title="Пуск"]').click()
      await page.locator('[title="Повтор"]').click()
      if ((await page.locator('[title="Повтор"]').getAttribute('aria-pressed')) !== 'false')
        throw Error('repeat action failed')
    }
  }
  await page.setViewportSize({ width: 1120, height: 630 })
  await page.setContent(
    '<body style="display:grid;grid-template-columns:repeat(2,560px);margin:0">' +
      ['A-1280', 'B-1280', 'A-1920', 'B-1920']
        .map((n) => '<img width="560" src="/docs/compare/' + n + '.png">')
        .join('') +
      '</body>'
  )
  await page.screenshot({ path: 'docs/compare/overview.png' })
} finally {
  await browser.close()
  await server.close()
}
