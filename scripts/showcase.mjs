// Record the actual Windows release. Only the application's webview is captured.
// Neither microphone, system audio nor another application window is recorded.
import { native, isolated } from './native.mjs'
import { film } from './film.mjs'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const exe = 'src-tauri/target/release/clefbound.exe'
const out = 'docs/evidence/'
const metrics = '.local/showcase/'
mkdirSync(out, { recursive: true })
mkdirSync(metrics, { recursive: true })
async function record(name, file, seconds, normal) {
  const app = await native({ ...isolated(name, exe), file, physical: true })
  const { page, command, size, shot, errors } = app
  const by = (s) => page.getByRole('button', { name: s, exact: true })
  const title = (s) => page.getByTitle(s, { exact: true }).click()
  const back = async () => {
    await page.keyboard.press('Escape')
    await delay(260)
  }
  try {
    await size(1920, 1080)
    if (!file)
      await page
        .getByRole('button', { name: /Две линии/ })
        .first()
        .click()
    await page.waitForSelector('.field canvas')
    await delay(500)
    await assert.rejects(command('test_snapshot'))
    await title('Настройки')
    const level = page.getByLabel('Образец', { exact: true })
    await level.press('Home')
    for (let i = 0; i < 8; i++) await level.press('ArrowRight')
    if (name === 'technique') {
      await by('Вид').click()
      await page.getByLabel('Номера пальцев', { exact: true }).uncheck()
      const opacity = page.getByLabel('Непрозрачность кистей', { exact: true })
      await opacity.press('End')
      for (let i = 0; i < 10; i++) await opacity.press('ArrowLeft')
    }
    await back()
    if (normal) {
      await title('Скорость')
      await by('100').click()
      await back()
    }
    await title('Масштаб клавиатуры')
    await by('Уместить фрагмент').click()
    await page.mouse.move(1701, 344)
    await delay(470)
    await shot(out + name + '-start.png')
    const before = await command('audio_status')
    const finish = await film(page, name)
    // Keep the pointer away from all UI overlays during capture.
    await page.keyboard.press('Space')
    await by('Пауза').waitFor({ state: 'visible' })
    await delay(seconds * 1000)
    // Stop playback before flushing the recorded frames to disk.
    await page.keyboard.press('Space')
    await by('Пауза').waitFor({ state: 'hidden' })
    await finish()
    const after = await command('audio_status')
    await delay(260)
    await shot(out + name + '-pause.png')
    const data = {
      exe: createHash('sha256').update(readFileSync(exe)).digest('hex'),
      name,
      file: file || 'Две линии',
      speed: normal ? 100 : 75,
      before,
      after,
      errors,
    }
    writeFileSync(metrics + name + '.json', JSON.stringify(data, null, 2))
    assert.equal(after.errors, before.errors)
    assert.equal(after.xruns, before.xruns)
    assert.ok(after.peak > 0)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}
await record('hands', '', 10.15, false)
await record('transfer', 'tests/midi/poses.mid', 5.94, true)
await record('technique', 'tests/midi/transfer.mid', 26.1, true)
