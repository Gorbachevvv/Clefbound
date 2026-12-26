import { createServer } from 'vite'
import { launch } from './browser.mjs'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const server = await createServer({ server: { port: 1422, host: '127.0.0.1' } })
await server.listen()
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 740 } })
  page.on('pageerror', console.error)
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) console.log(m.text().slice(0, 240))
  })
  await page.goto('http://127.0.0.1:1422/lab/model.html')
  await page.waitForFunction(() => window.load)
  const details = {}
  for (const name of ['demo', 'poses', 'dense', 'mixed', 'transfer']) {
    const data = JSON.parse(readFileSync('.local/' + name + '.json', 'utf8'))
    const loaded = await page.evaluate((json) => window.load(json), data)
    console.log(name, loaded)
    const onsets = [...new Set(data.song.notes.map((n) => n.start))].slice(0, name === 'dense' ? 16 : 48)
    const frames = await page.evaluate((times) => times.map((t) => window.pose(t)), onsets)
    const contacts = frames.flatMap((f) => f.errors),
      collisions = frames.flatMap((f) => f.collisions)
    const missed = contacts.filter((f) => !f.inside || f.dy > 0.09)
    const errors = {
      coordinates: contacts.length,
      missed: missed.length,
      collisions: collisions.length,
      maxX: Math.max(...contacts.map((f) => f.dx)),
      maxY: Math.max(...contacts.map((f) => f.dy)),
    }
    console.log(errors, JSON.stringify(missed.slice(0, 3)), JSON.stringify(collisions.slice(0, 2)))
    const motion = await page.evaluate(() => window.motion())
    console.log('motion', JSON.stringify(motion.stats))
    const performance = await page.evaluate(() => window.motion(true))
    console.log('playback', JSON.stringify(performance.stats))
    details[name] = { loaded, errors, missed, collisions, contacts, motion, performance }
    mkdirSync('.local/poses', { recursive: true })
    if (process.argv.includes('--capture')) {
      for (const i of [0, 1, 2, 4, 8, 11, 13]) {
        if (!onsets[i] && i > 0) continue
        await page.evaluate((t) => window.pose(t, true, 0.9), onsets[i])
        await page.waitForTimeout(100)
        await page.screenshot({
          path: '.local/poses/' + name + '-' + i + '.png',
          clip: { x: 0, y: 370, width: 1440, height: 370 },
        })
      }
    }
  }
  writeFileSync('.local/contacts.json', JSON.stringify(details, null, 2))
  for (const [name, study] of Object.entries(details)) {
    assert(
      study.loaded.independent && study.loaded.joints >= 21,
      name + ' requires two independent skeletons'
    )
    assert(study.errors.coordinates > 0 && study.motion.stats.measured > 0, name + ' has no playable notes')
    assert.equal(study.errors.collisions + study.errors.missed, 0, name + ' attack error')
    for (const { stats } of [study.motion, study.performance]) {
      assert.equal(stats.outside + stats.cross + stats.collisions, 0, name + ' hold or separation error')
      if (name !== 'poses') assert.equal(stats.jerks, 0, name + ' abrupt position change')
    }
  }
} finally {
  await browser.close()
  await server.close()
}
