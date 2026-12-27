import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
const colors = Object.fromEntries(
  [...css.matchAll(/--([\w-]+):\s*(#[\da-f]{6});/gi)].map((m) => [m[1], m[2]])
)
const scene = ['scene/roll.ts', 'scene/piano.ts', 'ui/Sheet.svelte']
  .map((file) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'))
  .join('\n')
const luminance = (key: string) => {
  const hex: string = key.startsWith('#') ? key : colors[key]
  expect(hex, key).toMatch(/^#[\da-f]{6}$/i)
  const linear = (offset: number) => {
    const s = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
}
const pairs = [
  ['text', 'base'],
  ['muted', 'base'],
  ['hint', 'surface'],
  ['left', 'base'],
  ['right', 'base'],
  ['error', 'surface'],
  ['text', 'select'],
  ['ink', 'accent'],
  ['left', '#202327'],
  ['right', '#202327'],
  ['left', '#242529'],
  ['right', '#242529'],
  ['#55585c', 'ivory'],
  ['ivory', 'base'],
  ['#585a5d', 'ivory'],
  ['#1d4367', 'ivory'],
  ['#254c37', 'ivory'],
  ['left', 'surface'],
  ['right', 'surface'],
  ['muted', 'surface'],
  ['focus', 'base'],
  ['focus', 'surface'],
]
it('основные пары текста, цифр и подсказок имеют контраст не менее 4,5 к 1', () => {
  const report: Record<string, number> = {}
  for (const [a, b] of pairs) {
    if (a.startsWith('#')) expect(scene).toContain(a)
    if (b.startsWith('#')) expect(scene).toContain(b)
    const x = luminance(a),
      y = luminance(b)
    const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
    report[a + '/' + b] = Number(ratio.toFixed(2))
    expect(ratio, a + '/' + b).toBeGreaterThanOrEqual(4.5)
  }
  console.info('contrast', JSON.stringify(report))
})
