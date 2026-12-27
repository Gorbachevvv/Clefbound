import { afterEach, describe, expect, it } from 'vitest'
import { languages, resolveLanguage, setLanguage, t, translations } from '../src/i18n.svelte'
import { noteName } from '../src/scene/geometry'
import { nativeText } from '../src/nativeText'
import { handName } from '../src/types'
import { rangeIssue } from '../src/lesson'

afterEach(() => setLanguage('ru'))

describe('Clefbound languages', () => {
  it('resolves regional tags and handles unknown preferences', () => {
    expect(Object.keys(languages)).toHaveLength(11)
    expect(resolveLanguage('ru-RU')).toBe('ru')
    expect(resolveLanguage('pt_PT')).toBe('pt-BR')
    expect(resolveLanguage('zh-Hans-CN')).toBe('zh-CN')
    expect(resolveLanguage('invalid')).toBe('en')
  })
  for (const [locale, messages] of Object.entries(translations)) {
    it(locale + ' has complete strings and consistent placeholders', () => {
      const slots = (text: string) => text.match(/\{\w+\}/g)?.sort() ?? []
      expect(Object.keys(messages).sort()).toEqual(Object.keys(translations.ru).sort())
      for (const [id, label] of Object.entries(messages)) {
        const original = translations.ru[id as keyof typeof translations.ru]
        expect(label.trim(), id).not.toBe('')
        expect(slots(label), id).toEqual(slots(original))
        if (locale !== 'ru' && locale !== 'uk') expect(label, id).not.toMatch(/[а-яё]/i)
      }
      expect(messages.solfege.split(' ')).toHaveLength(7)
    })
  }
  it('refreshes labels and music terminology without reloading', () => {
    setLanguage('ja')
    expect(noteName(60)).toBe('ド4')
    expect(handName('left')).toBe('左手')
    expect(noteName(61, 'letters')).toBe('C♯4')
    setLanguage('fr')
    expect(noteName(62)).toBe('Ré4')
    expect(rangeIssue(1, 8, 7)).toContain('7')
    expect(t('connecting', { name: '$& {test}' })).toContain('$& {test}')
    setLanguage('ru')
    expect(noteName(60)).toBe('До4')
  })
})

it('localizes native errors and preserves system messages and note counts', () => {
  const damaged = 'Не удалось прочитать MIDI. Файл повреждён.'
  expect(nativeText(damaged)).toBe(damaged)
  setLanguage('en')
  expect(nativeText(damaged)).toBe(t('badMidi'))
  expect(nativeText('15 нот за пределами A0–C8. Они отправлены в сопровождение.')).toContain('15')
  expect(nativeText('Driver 23 unavailable')).toBe('Driver 23 unavailable')
  expect(nativeText('Файл VST3 изменился. Включено встроенное пианино.')).toBe(
    t('pluginChanged') + ' ' + t('fallback')
  )
})
