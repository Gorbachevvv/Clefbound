import { language, t, translations, type Message } from './i18n.svelte'
import type { Lane } from './types'

// Only application diagnostics pass through here. Imported MIDI titles, instrument
// names and arbitrary system messages must not be used as translation keys.
const diagnostics: [RegExp, Message][] = [
  [/^Файл VST3 изменился/, 'pluginChanged'],
  [/^Слишком длинная пьеса/, 'tooLong'],
  [/^Временная шкала SMPTE/, 'smpte'],
  [/^В файле нет нот/, 'emptyMidi'],
  [/^(Размер MIDI|Выберите файл \.mid|Подходит MIDI)/, 'fileType'],
  [/^(Не удалось прочитать MIDI|Формат SMF|В MIDI|Невозможно определить размер|Пьеса короче)/, 'badMidi'],
  [
    /^(Файл недоступен|Не удалось открыть MIDI|Слишком длинный путь|Окно выбора файла|Не найдено окно)/,
    'fileLost',
  ],
  [/^(Канал 10)/, 'drums'],
  [
    /^(Не удалось прочитать настройки|Не удалось сохранить занятие|Не удаётся создать папку)|копию файла|доступ к папке данных/,
    'ioError',
  ],
  [/^Не найден банк|прочитать тембр пианино/, 'assetError'],
  [/MIDI-вход|^Вход MIDI|^Ввод недоступен|^Клавиша за пределами/, 'inputError'],
  [/^Этот порт|выход MIDI|^Выход MIDI|MIDI-выход|^Программный выход|виртуальный порт/, 'portError'],
  [/ASIO|буфера|^Драйвер|частоту звука/, 'asioError'],
  [/^Дождитесь подключения/, 'wait'],
  [/^Подключение отменено/, 'disconnected'],
  [/окн[аое] (VST3|редактора)|^Окно VST3|^Тембр не применён|в окне VST3/, 'editorError'],
  [/VST3|инструмент|Инструмент|плагина|^Плагин|^Состояние не поддерживается/, 'pluginError'],
  [/звук|Звук|Windows|^Устройство не ответило/, 'audioError'],
  [/правк|номер ноты|^Позиция изменилась/, 'retryEdit'],
  [/пьес|^Выберите MIDI|^Ещё нет|^Занятие уже закрыто/, 'noPiece'],
]

export function nativeText(raw?: string | null) {
  if (!raw || language() === 'ru') return raw ?? ''
  const unpaired = raw.match(/^Нет отпускания у (\d+) нот/)
  if (unpaired) return t('noRelease', { n: unpaired[1] })
  const outside = raw.match(/^(\d+) нот за пределами A0–C8/)
  if (outside) return t('outside', { n: outside[1] })
  const fallback = raw.endsWith(translations.ru.fallback)
  const text = fallback ? raw.slice(0, -translations.ru.fallback.length).trim() : raw
  const key = diagnostics.find(([pattern]) => pattern.test(text))?.[1]
  return (key ? t(key) : text) + (fallback ? ' ' + t('fallback') : '')
}

export function laneName(lane: Lane, demo?: boolean) {
  if (demo && lane.name === translations.ru.left) return t('left')
  if (demo && lane.name === translations.ru.right) return t('right')
  return lane.name || t('track') + ' ' + (lane.track + 1)
}
