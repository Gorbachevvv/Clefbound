import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'

export async function launch(browserOptions = {}) {
  const executablePath = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find((p) => p && existsSync(p))
  return chromium.launch({
    executablePath,
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
    ...browserOptions,
  })
}
