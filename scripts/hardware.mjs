// Read-only MIDI check. The test binary provides a snapshot reader. This
// scenario never creates any incoming events and never sends MIDI output.
import { native, isolated } from './native.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
const root = '.local/' + (process.argv[3] || 'real-midi') + '/'
mkdirSync(root, { recursive: true })
const app = await native({
  ...isolated('real'),
  physical: true,
  file: 'src-tauri/resources/coordination.mid',
})
const { page, size, command, shot } = app
const snapshot = async () => (await command('test_snapshot'))[0]
const button = (s) => page.getByRole('button', { name: s, exact: true })
const save = (x) => writeFileSync(root + 'status.json', JSON.stringify(x, null, 2))
try {
  await size(1280, 720)
  await page.waitForSelector('.field canvas')
  await page.getByText('CASIO USB-MIDI', { exact: false }).first().waitFor({ timeout: 5000 })
  await button('Разбор').click()
  await button('Играть').click()
  await delay(500)
  const first = await snapshot()
  console.log('READY', first.expected)
  const info = {
    transport: 'midir -> ingest -> Engine -> WebView2',
    inject: false,
    connected: 'CASIO USB-MIDI',
    started: new Date().toISOString(),
    expected: first.expected,
    attacks: 0,
    release: false,
    pedalDown: false,
    pedalUp: false,
    completed: false,
    partial: [],
    responded: false,
    errors: [],
  }
  save(info)
  await shot(root + 'wait.png')
  const started = Date.now()
  let seen = 0,
    lastHeld = 0,
    last = 0,
    partial = 0,
    captured = false
  while (Date.now() - started < Number(process.argv[2] || 180) * 1000 && !existsSync(root + 'finish')) {
    await delay(27)
    const s = await snapshot()
    if (s.feedback && s.feedback.wall > seen) {
      seen = s.feedback.wall
      last = Date.now()
      info.attacks++
      if (s.feedback.grade === 'hit' || s.feedback.grade === 'extra') info.responded = true
      if (!captured) {
        await delay(60)
        await shot(root + 'first-event.png')
        captured = true
      }
      if (s.group === first.group && s.done.length > partial) {
        partial = s.done.length
        info.partial.push([...s.done])
        await delay(40)
        await shot(root + 'accepted-' + partial + '.png')
      }
      if (s.group !== first.group && !info.completed) {
        info.completed = true
        await delay(220)
        await shot(root + 'joined.png')
      }
    }
    if (s.held.length < lastHeld) info.release = true
    lastHeld = s.held.length
    if (s.pedal) info.pedalDown = true
    if (!s.pedal && info.pedalDown) info.pedalUp = true
    save(info)
    if (info.completed && info.release && info.pedalUp && Date.now() - last > 10000) break
  }
  info.errors = app.errors
  info.finished = new Date().toISOString()
  await command('act', { action: { type: 'pause' } })
  console.log(info)
  save(info)
} finally {
  await app.close()
}
