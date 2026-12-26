import { createServer } from 'vite'
import { launch } from './browser.mjs'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
const server = await createServer({
  optimizeDeps: {
    noDiscovery: true,
    include: [
      'three',
      'three/addons/loaders/GLTFLoader.js',
      'three/addons/utils/SkeletonUtils.js',
      '@tauri-apps/api/core',
    ],
  },
  server: { port: 1437, host: '127.0.0.1', strictPort: true, watch: null, hmr: false },
})
await server.listen()
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 740 } })
  page.on('pageerror', console.error)
  page.on('console', (m) => {
    if (m.type() === 'error') console.warn(m.text().slice(-420))
  })
  await page.goto(server.resolvedUrls.local[0] + 'lab/model.html')
  await page.waitForFunction(() => window.load, undefined, { timeout: 5500 })
  const args = process.argv.slice(2)
  const [name = 'poses', ...samples] = args.filter((v) => !v.startsWith('--'))
  if (!['demo', 'poses', 'dense', 'mixed', 'transfer'].includes(name)) throw Error('Use a technical exercise')
  const data = JSON.parse(readFileSync('.local/' + name + '.json'))
  await page.evaluate((data) => window.load(data), data)
  const folder = '.local/studio/'
  mkdirSync(folder, { recursive: true })
  const alpha = args.includes('--opaque') ? 1 : 0.61
  if (args.includes('--take')) {
    await page.setViewportSize({ width: 720, height: 720 })
    await page.waitForTimeout(125)
    const take = JSON.parse(readFileSync('.local/take.json'))
    for (const frame of [0, 3, 7, 10, 14, 18])
      for (const side of [1, -1]) {
        const bytes = await page.evaluate(
          ([transforms, side]) => window.original(transforms, side),
          [take[frame], side]
        )
        writeFileSync(
          folder + 'take-' + frame + '-' + side + '.png',
          Buffer.from(bytes.split(',')[1], 'base64')
        )
      }
    await page.setViewportSize({ width: 1440, height: 740 })
    await page.waitForTimeout(120)
  }
  const digits = args.includes('--digits')
  const zoom = !args.includes('--wide')
  for (const time of samples.length ? samples : ['3000']) {
    const t = Number(time)
    const file = folder + name + '-' + time
    await page.evaluate(([t, z, a, d]) => window.pose(t, z, a, d), [t, zoom, alpha, digits])
    await page.waitForTimeout(70)
    await page.screenshot({ path: file + '.png', clip: { x: 0, y: 370, width: 1440, height: 370 } })
    if (args.includes('--profile')) {
      for (const angle of [0, 1, -1]) {
        const bytes = await page.evaluate(
          ([t, angle, index]) => window.profile(t, index, angle),
          [t, angle, Number(!args.includes('--left'))]
        )
        writeFileSync(file + '-view' + angle + '.png', Buffer.from(bytes.split(',')[1], 'base64'))
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}
