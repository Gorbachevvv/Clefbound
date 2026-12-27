import { native, isolated, stressFile } from './native.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const kind = process.argv[2] || 'frames'
if (!['frames', 'input', 'pause', 'pixel'].includes(kind)) throw Error('Use frames, input, pause or pixel.')
const seconds = Number(process.argv[3] || (kind === 'frames' ? 60 : 18))
const width = Number(process.argv[4] || 1920),
  height = Number(process.argv[5] || 1080)
const name = process.argv[6] || kind + '-' + width
const path =
  process.env.CLEFBOUND_TEST_BIN ||
  (kind === 'frames' ? 'src-tauri/target/release/clefbound.exe' : '.local/optimized-input.exe')
const profile = isolated('bench', path)
const hw = JSON.parse(
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_VideoController | Where-Object CurrentRefreshRate | Select-Object Name,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate,DriverVersion | ConvertTo-Json -Compress',
    ],
    { windowsHide: true, encoding: 'utf8' }
  )
)
const frequency = (Array.isArray(hw) ? hw[0] : hw).CurrentRefreshRate
const root = '.local/bench/'
mkdirSync(root, { recursive: true })
const app = await native({ ...profile, file: stressFile() })
const { page, command, size, errors, inject, shot } = app
function stats(xs) {
  const s = xs.toSorted((a, b) => a - b),
    n = s.length
  const q = (p) => s[Math.max(0, Math.ceil(n * p) - 1)]
  return {
    n,
    min: s[0],
    median: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: q(1),
    mean: s.reduce((a, b) => a + b, 0) / n,
  }
}
function differences(a, i) {
  return a.slice(1).map((r, j) => r[i] - a[j][i])
}
async function calibrate() {
  return page.evaluate(async () => {
    const probe = []
    for (let i = 0; i < 17; i++) {
      const t = performance.now()
      const now = await window.__TAURI_INTERNALS__.invoke('time_now')
      const end = performance.now()
      probe.push({ rtt: end - t, offset: now - (t + end) * 0.5 })
    }
    const low = probe
      .sort((a, b) => a.rtt - b.rtt)
      .slice(0, 5)
      .sort((a, b) => a.offset - b.offset)
    return { offset: low[2].offset, worstKeptRtt: Math.max(...low.map((v) => v.rtt)) }
  })
}
try {
  await size(width, height)
  await page.waitForSelector('.field canvas')
  await page.bringToFront()
  if (kind !== 'frames') await inject([1])
  const btn = (t) => page.getByRole('button', { name: t, exact: true })
  const plugin = process.env.CLEFBOUND_VST
  const driver = process.env.CLEFBOUND_OUTPUT
  if (plugin || driver || process.env.CLEFBOUND_QUIET) {
    await page.getByTitle('Настройки', { exact: true }).click()
    const level = page.getByLabel('Образец', { exact: true })
    await level.press('Home')
    for (let i = 0; i < 8; i++) await level.press('ArrowRight')
    if (driver) {
      await page.getByLabel('Выход ПК', { exact: true }).selectOption(driver)
      for (let n = 0; n < 50 && (await command('audio_status')).driver !== driver; n++) await delay(120)
      assert.equal((await command('audio_status')).driver, driver)
    }
    if (plugin) {
      await btn('Тембр').click()
      await page.getByLabel('Плагин VST3', { exact: true }).selectOption({ label: plugin })
      await btn('Подключить').click()
      for (let n = 0; n < 250 && (await command('instrument_status')).label !== plugin; n++) await delay(120)
      assert.equal((await command('instrument_status')).label, plugin)
    }
    await page.keyboard.press('Escape')
    await delay(290)
  }
  await page.getByTitle('Скорость', { exact: true }).click()
  await btn('100').click()
  await page.keyboard.press('Escape')
  await delay(350)
  // Collect the application's actual rAF and the first instanced submission in
  // the same callback. The instrumentation is injected by the test only.
  const settings = await page.evaluate((kind) => {
    const track = kind !== 'frames'
    const canvas = document.querySelector('canvas')
    const gl = canvas.getContext('webgl2')
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    const native = window.requestAnimationFrame.bind(window)
    const startDraw = WebGL2RenderingContext.prototype.drawElementsInstanced
    const upload = WebGL2RenderingContext.prototype.bufferSubData
    let current = 0,
      stamp = 0,
      begin = 0,
      submitted = false
    const frames = [],
      events = []
    window.stats = { frames, events, recording: false, pending: null }
    let readback = null
    const rgba = new Uint8Array(4)
    window.requestAnimationFrame = (callback) =>
      native((ts) => {
        stamp = ts
        begin = performance.now()
        current++
        submitted = false
        callback(ts)
        // A separate run stalls on one real framebuffer pixel after the
        // complete rAF, including both hands. Never mix this into FPS data.
        if (readback) {
          gl.readPixels(
            Math.floor(readback.x * devicePixelRatio),
            canvas.height - 1 - Math.floor(readback.y * devicePixelRatio),
            1,
            1,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            rgba
          )
          readback.read = performance.now()
          readback.rgba = Array.from(rgba)
          readback = null
        }
      })
    if (track) {
      // A low white key absent from the dense exercise is used for each tap.
      // Pressed keys receive a tint rectangle directly on the moving surface.
      // Observe that exact duplicate geometry, not an IPC callback or empty rAF.
      WebGL2RenderingContext.prototype.bufferSubData = function (target, offset, data, start = 0, length) {
        const q = window.stats.pending
        if (this === gl && q && !q.matched && data instanceof Float32Array) {
          const end = length ? length + start : data.length
          for (let i = start + 4; i + 3 < end; i += 4) {
            if (
              Math.abs(data[i] - q.left) < 0.16 &&
              data[i] === data[i - 4] &&
              data[i + 1] === data[i - 3] &&
              data[i + 1] > canvas.clientHeight * 0.46 &&
              data[i + 2] === data[i - 2] &&
              data[i + 3] === data[i - 1] &&
              data[i + 2] > (canvas.clientWidth / 52) * 0.85
            ) {
              q.matched = true
              q.x = data[i] + data[i + 2] * 0.5
              q.y = data[i + 1] + data[i + 3] * 0.78
              break
            }
          }
        }
        return Reflect.apply(upload, this, arguments)
      }
    }
    WebGL2RenderingContext.prototype.drawElementsInstanced = function (...args) {
      const result = Reflect.apply(startDraw, this, args)
      if (this === gl && !submitted) {
        submitted = true
        const t = performance.now()
        if (window.stats.recording) frames.push([stamp, begin, t, current, args[4]])
        const q = window.stats.pending
        if (q?.matched) {
          q.draw = t
          if (kind === 'pixel') readback = q
          window.stats.pending = null
        }
      }
      return result
    }
    return {
      inner: [innerWidth, innerHeight],
      buffer: [canvas.width, canvas.height],
      screen: [screen.width, screen.height],
      dpr: devicePixelRatio,
      renderer: dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL),
      ua: navigator.userAgent,
      focus: document.hasFocus(),
      visibility: document.visibilityState,
    }
  }, kind)
  console.log(settings)
  assert.equal(settings.visibility, 'visible')
  await btn('Играть').click()
  await delay(3700)
  await shot(root + name + '.png')
  await delay(500)
  if (kind === 'pause') {
    await btn('Пауза').click()
    await delay(400)
  }
  const startClock = await calibrate()
  const prior = await command('audio_status')
  const beforeInstrument = await command('instrument_status')
  const elapsed = await page.evaluate(
    async ({ seconds, kind }) => {
      const metrics = window.stats
      metrics.recording = true
      const start = performance.now()
      const sleep = (t) => new Promise((r) => setTimeout(r, t))
      if (kind === 'frames') await sleep(seconds * 1000)
      else {
        const keys = [
          [24, 2],
          [26, 3],
          [28, 4],
          [29, 5],
          [31, 6],
        ]
        const width = document.querySelector('canvas').clientWidth
        let i = 0
        while (performance.now() - start < seconds * 1000) {
          const [pitch, x] = keys[i % keys.length]
          const q = { left: (x * width) / 52 + 0.61, ready: performance.now() }
          metrics.pending = q
          q.mono = await window.__TAURI_INTERNALS__.invoke('test_event', { data: [144, pitch, 70] })
          metrics.events.push(q)
          await sleep(62)
          await window.__TAURI_INTERNALS__.invoke('test_event', { data: [128, pitch, 0] })
          await sleep(81 + ((i * 17) % 38))
          i++
        }
      }
      metrics.recording = false
      return performance.now() - start
    },
    { seconds, kind }
  )
  const after = await command('audio_status')
  const afterInstrument = await command('instrument_status')
  const endClock = await calibrate()
  const { frames, events, visible, focus } = await page.evaluate(() => ({
    frames: window.stats.frames,
    events: window.stats.events,
    visible: document.visibilityState,
    focus: document.hasFocus(),
  }))
  if (kind !== 'pause') await btn('Пауза').click()
  const times = stats(differences(frames, 0))
  const lengths = stats(differences(frames, 1))
  const cpu = stats(frames.map((f) => f[2] - f[1]))
  const gpuSubmit = stats(differences(frames, 2))
  const valid = events.filter((q) => q.matched && q.draw)
  const latency = stats(valid.map((q) => q.draw + startClock.offset - q.mono))
  const pixels = valid.filter(
    (q) => q.read && q.rgba[0] < 212 && q.rgba[0] > 116 && q.rgba[2] > q.rgba[0] && q.rgba[3] === 255
  )
  const framebuffer = stats(pixels.map((q) => q.read + startClock.offset - q.mono))
  const budget = 1000 / frequency
  const elapsedFrames = frames.at(-1)[1] - frames[0][1]
  const summary = {
    kind,
    seconds,
    elapsed,
    binSha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    hw,
    settings,
    visible,
    focus,
    startClock,
    endClock,
    frequency,
    budget,
    intervalLimit: budget * 1.2,
    inputLimit: budget * 2,
    frames: frames.length,
    fps: ((frames.length - 1) * 1000) / elapsedFrames,
    rafStamp: times,
    callbackInterval: lengths,
    submissionInterval: gpuSubmit,
    drawCpu: cpu,
    taps: events.length,
    latency,
    framebuffer,
    pixelOverLimit: pixels.filter((q) => q.read + startClock.offset - q.mono > budget * 2).length,
    overLimit: valid.filter((q) => q.draw + startClock.offset - q.mono > budget * 2).length,
    prior,
    after,
    beforeInstrument,
    afterInstrument,
    lateInstrumentBlocks: afterInstrument.late - beforeInstrument.late,
    deltas: Object.fromEntries(
      ['callbacks', 'gaps', 'xruns', 'errors', 'queueFull'].map((k) => [k, after[k] - prior[k]])
    ),
    errors,
  }
  writeFileSync(root + name + '.json', JSON.stringify(summary, null, 2))
  writeFileSync(root + name + '-raw.json', JSON.stringify({ frames, events }))
  console.log(
    JSON.stringify(
      {
        fps: summary.fps,
        times,
        lengths,
        gpuSubmit,
        cpu,
        latency,
        framebuffer,
        taps: events.length,
        over: summary.overLimit,
        delta: summary.deltas,
        startClock,
        endClock,
        focus,
        visible,
      },
      null,
      1
    )
  )
  assert.deepEqual(errors, [])
  if (plugin) assert.equal(afterInstrument.label, plugin)
  if (driver) assert.equal(after.driver, driver)
  assert(visible === 'visible')
  if (kind !== 'frames') {
    assert.equal(valid.length, events.length)
    assert(latency.min >= -1)
  }
  if (kind === 'pixel')
    assert.equal(pixels.length, events.length, 'Expected tinted pixels in the final framebuffer')
} finally {
  await app.close()
}
