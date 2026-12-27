import { native, isolated } from './native.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const tag = process.argv[2] || 'audit'
const root = '.impeccable/review/' + tag + '/'
mkdirSync(root, { recursive: true })
const app = await native(isolated('inspect-' + tag, process.env.CLEFBOUND_TEST_BIN))
const { size, page, shot, inject } = app
const button = (s) => page.getByRole('button', { name: s, exact: true })
const take = async (name, detect = false) => {
  await page.mouse.move(1100, 310)
  await delay(280)
  await shot(root + name + '.png')
  if (detect && process.argv.includes('--detector')) {
    const bin = resolve(process.env.USERPROFILE, '.codex/skills/impeccable/scripts/impeccable.cmd')
    const exec = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    let log
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '& $env:REVIEWER detect --cdp ' + app.debug + " --target 'tauri.localhost' --json;exit $LASTEXITCODE",
    ]
    try {
      log = execFileSync(exec, args, {
        env: { ...process.env, REVIEWER: bin },
        windowsHide: true,
        encoding: 'utf8',
        timeout: 45000,
        maxBuffer: 16000000,
      })
    } catch (e) {
      log = e.stdout || String(e)
      console.log('detector exit', e.status, String(e.stderr || '').slice(0, 200))
    }
    writeFileSync(root + name + '.json', log)
    console.log(name, log.slice(0, 350))
  }
}
try {
  await size(1280, 720)
  await page
    .getByText('Две линии', { exact: false })
    .first()
    .waitFor({ timeout: 2700 })
    .catch(() => {})
  await take('home', true)
  await page
    .getByRole('button', { name: /Две линии|пример|упражнение/i })
    .first()
    .click()
  await page.waitForSelector('.field canvas')
  await delay(600)
  await take('lesson', true)
  await inject([1])
  await button('Разбор').click()
  await button('Играть').click()
  await delay(240)
  await inject([144, 63, 76])
  await inject([144, 67, 85])
  await take('wait', true)
  await button('Пауза').click()
  await button('Соединить руки').click()
  await take('join', true)
  await page.keyboard.press('Escape')
  await page.getByTitle('Настройки', { exact: true }).click()
  await take('settings', true)
  await page.keyboard.press('Escape')
  await button('Показ').click()
  await size(1920, 1080)
  await take('full')
  assert.deepEqual(app.errors, [])
} finally {
  await app.close()
}
