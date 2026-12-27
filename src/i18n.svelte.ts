import ru from './locales/ru.json'
import en from './locales/en.json'
import de from './locales/de.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import it from './locales/it.json'
import pt from './locales/pt-BR.json'
import pl from './locales/pl.json'
import uk from './locales/uk.json'
import ja from './locales/ja.json'
import zh from './locales/zh-CN.json'

export const languages = {
  ru: 'Русский',
  en: 'English',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  'pt-BR': 'Português (Brasil)',
  pl: 'Polski',
  uk: 'Українська',
  ja: '日本語',
  'zh-CN': '简体中文',
}
export type Language = keyof typeof languages
export type Message = keyof typeof ru
export const translations: Record<Language, typeof ru> = {
  ru,
  en,
  de,
  es,
  fr,
  it,
  'pt-BR': pt,
  pl,
  uk,
  ja,
  'zh-CN': zh,
}
let current = $state<Language>('ru')

export function resolveLanguage(value?: string): Language {
  const base = value?.toLowerCase().split(/[-_]/)[0]
  return (Object.keys(languages) as Language[]).find((k) => k.split('-')[0] === base) ?? 'en'
}
export function language() {
  return current
}
export function setLanguage(value: string) {
  current = resolveLanguage(value)
  if (typeof document !== 'undefined') document.documentElement.lang = current
}
export function t(key: Message, args?: Record<string, string | number>) {
  const text = translations[current][key]
  return args ? text.replace(/\{(\w+)\}/g, (match, name) => String(args[name] ?? match)) : text
}
export function shortcut(key: string) {
  return current === 'ru' ? key : key.split(' / ')[0]
}
