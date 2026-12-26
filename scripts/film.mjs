import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

// Record only the WebView that belongs to our test program, never the desktop.
// Timing is reconstructed from compositor timestamps, independently of rAF.
export async function film(page, name, maxWidth = 1920) {
  const cdp = await page.context().newCDPSession(page)
  const dir = resolve('.local/films', name)
  mkdirSync(dir, { recursive: true })
  const frames = []
  let started = false
  cdp.on('Page.screencastFrame', ({ metadata, data, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    frames.push({ data, ts: metadata.timestamp ?? performance.timeOrigin / 1000 + performance.now() / 1000 })
  })
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 94,
    maxWidth,
    maxHeight: 1080,
    everyNthFrame: 1,
  })
  started = true
  return async () => {
    if (!started) return
    started = false
    await cdp.send('Page.stopScreencast')
    await cdp.detach()
    if (frames.length < 2) throw Error('WebView2 provided no frames')
    const durations = []
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i]
      const file = String(i).padStart(6, '0') + '.jpg'
      const duration = i + 1 < frames.length ? Math.max(0.001, frames[i + 1].ts - f.ts) : 0.2
      durations.push({ file, duration })
      writeFileSync(resolve(dir, file), Buffer.from(f.data, 'base64'))
    }
    writeFileSync(resolve(dir, 'frames.json'), JSON.stringify(durations))
    console.log(
      'Recorded',
      frames.length,
      'app frames over',
      (frames.at(-1).ts - frames[0].ts).toFixed(3),
      's'
    )
  }
}
