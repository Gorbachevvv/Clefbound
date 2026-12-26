import { spawn, execFileSync } from 'node:child_process'
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readdirSync,
  copyFileSync,
  linkSync,
  mkdtempSync,
} from 'node:fs'
import { resolve, dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { createServer } from 'node:net'
async function port() {
  const s = createServer()
  await new Promise((ok, fail) => s.listen(0, '127.0.0.1', ok).on('error', fail))
  const p = s.address().port
  s.close()
  return p
}
export async function native({
  file = '',
  bin = 'src-tauri/target/debug/clefbound.exe',
  profile = 'native',
  scale = 1,
  offline = false,
  physical = false,
  requirePortable = false,
} = {}) {
  const debug = await port()
  const exe = resolve(bin)
  if (!existsSync(exe)) throw Error('Missing binary ' + exe)
  const dir = resolve('.local', profile)
  mkdirSync(dir, { recursive: true })
  const marker = resolve(dirname(exe), 'Clefbound.portable')
  if (requirePortable) {
    if (!existsSync(marker)) throw Error('Portable marker missing from archive')
  } else if (exe.includes('target\\debug') || exe.includes('\\.local\\')) {
    if (!existsSync(marker)) writeFileSync(marker, '')
  }
  const flags =
    '--remote-debugging-port=' +
    debug +
    ' --remote-debugging-address=127.0.0.1 --no-first-run --disable-background-networking --force-device-scale-factor=' +
    scale +
    (offline ? ' --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost"' : '')
  const child = spawn(exe, file ? [resolve(file)] : [], {
    env: {
      ...process.env,
      ...(physical ? {} : { CLEFBOUND_SIMULATED_ONLY: '1' }),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: flags,
      WEBVIEW2_USER_DATA_FOLDER: dir,
    },
    cwd: dirname(exe),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (data) => process.stdout.write(data))
  child.stderr.on('data', (data) => process.stderr.write(data))
  let browser
  const windowAction = (action, ...args) =>
    execFileSync('py.exe', ['-3.13', 'scripts/window.py', String(child.pid), action, ...args.map(String)], {
      windowsHide: true,
      encoding: 'utf8',
    }).trim()
  const close = async () => {
    try {
      await browser?.close()
    } catch {}
    if (child.exitCode === null) {
      try {
        windowAction('close')
      } catch {}
      for (let i = 0; i < 60 && child.exitCode === null; i++) await delay(60)
      if (child.exitCode === null) {
        child.kill()
        console.error('child required forced shutdown')
      }
    }
  }
  try {
    const origin = 'http://127.0.0.1:' + debug
    for (let i = 0; i < 120; i++) {
      if (child.exitCode !== null) throw Error('Clefbound exited ' + child.exitCode)
      try {
        const r = await fetch(origin + '/json/list', { signal: AbortSignal.timeout(600) })
        const targets = await r.json()
        if (targets.some((t) => t.type === 'page' && t.url.includes('tauri.localhost'))) break
      } catch {}
      await delay(100)
    }
    browser = await chromium.connectOverCDP(origin, { timeout: 5000 })
    const context = browser.contexts()[0]
    const page = context.pages().find((p) => p.url().includes('tauri.localhost')) ?? context.pages()[0]
    if (!page) throw Error('No active WebView2 page.')
    if (!page.url().includes('tauri.localhost')) {
      await page.waitForURL(/tauri\.localhost/, { timeout: 3500, waitUntil: 'commit' }).catch(() => {})
      if (!page.url().includes('tauri.localhost'))
        throw Error(
          'Expected bundled WebView2 page, got ' + page.url() + '. Rebuild with scripts/test-app.ps1.'
        )
    }
    const errors = []
    page.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) {
        console.log(m.type(), m.text().slice(0, 800))
        if (m.type() === 'error') errors.push(m.text())
      }
    })
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.setDefaultTimeout(4500)
    if (offline) await context.setOffline(true)
    const command = (name, args = {}) =>
      page.evaluate(([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args), [name, args])
    const inject = (data) => command('test_event', { data })
    const size = async (w, h) => {
      console.log('client', windowAction('size', w, h))
      await delay(260)
    }
    const shot = async (path) => {
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path })
    }
    const selectFile = (path) =>
      execFileSync('py.exe', ['-3.13', 'scripts/open-dialog.py', String(child.pid), resolve(path)], {
        windowsHide: true,
        encoding: 'utf8',
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        timeout: 14000,
      }).trim()
    return { page, context, command, inject, size, shot, close, errors, pid: child.pid, debug, selectFile, windowAction }
  } catch (e) {
    await close()
    throw e
  }
}
// A private portable directory per run. Never reads or changes a musician's
// actual progress. SoundFont is read-only and can be hard linked on NTFS.
export function isolated(name, from = process.env.CLEFBOUND_TEST_BIN || '.local/test-input.exe') {
  mkdirSync('.local/runs', { recursive: true })
  const folder = mkdtempSync(resolve('.local/runs', name + '-'))
  const bin = resolve(folder, 'clefbound.exe')
  copyFileSync(resolve(from), bin)
  const resources = resolve(folder, 'resources')
  mkdirSync(resources)
  for (const f of readdirSync('src-tauri/resources', { withFileTypes: true }))
    if (f.isFile()) {
      const a = resolve('src-tauri/resources', f.name),
        b = resolve(resources, f.name)
      try {
        linkSync(a, b)
      } catch {
        copyFileSync(a, b)
      }
    }
  return { bin, profile: resolve(folder, 'view') }
}
export const stressFile = () =>
  resolve(
    'tests/midi',
    readdirSync('tests/midi').find((n) => n.startsWith('Плотный'))
  )
