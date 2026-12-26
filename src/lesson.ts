import type { Song, Snapshot, Practice, Note, NoteNames } from './types'
import { barAt, upper } from './types'
import { keys, noteName, type View } from './scene/geometry'

export function selectedBars(s: Song, a: number, b: number) {
  const first = barAt(s, a) + 1,
    last = barAt(s, Math.max(a, b - 0.01)) + 1
  return first === last ? String(first) : first + '–' + last
}

export function rangeIssue(a: number, b: number, count: number) {
  if (!Number.isInteger(a) || !Number.isInteger(b)) return 'Введите целые номера тактов в оба поля.'
  if (a < 1 || b > count || a > count || b < 1)
    return count === 1
      ? 'В пьесе один такт. Укажите 1 в обоих полях.'
      : 'Укажите такты от 1 до ' + count + '.'
  if (b < a) return 'Последний такт должен быть не раньше первого.'
  return ''
}

export function missingNotes(song: Song, s: Snapshot, names?: NoteNames, sheet = false) {
  const target = s.group
  const byHand: { left: string[]; right: string[] } = { left: [], right: [] }
  const pitches = s.expected.filter((k) => !s.done.includes(k))
  if (target === null) return { pitches, ...byHand }
  const i = upper(song.notes, target - 0.001, (n) => n.start)
  for (let j = i; j < song.notes.length && song.notes[j].start < target + 27; j++) {
    const n = song.notes[j]
    if ((n.part === 'left' || n.part === 'right') && pitches.includes(n.pitch)) {
      const name = noteName(n.pitch, names, sheet ? song.bars[n.bar].fifths : undefined)
      if (!byHand[n.part].includes(name)) byHand[n.part].push(name)
    }
  }
  return { pitches, ...byHand }
}
function student(n: Note, p: Practice) {
  return (
    (n.part === 'left' || n.part === 'right') && (p.mode === 'show' || p.hand === 'auto' || p.hand === n.part)
  )
}
export function offscreen(song: Song, p: Practice, s: Snapshot, v: View, names?: NoteNames, sheet = false) {
  if (v.count >= 52) return
  const i = upper(song.notes, s.pos - 30, (n) => n.start)
  const end = Math.min(p.looping || p.stage > 0 ? p.b : song.duration, s.pos + 1550)
  for (let j = i; j < song.notes.length && song.notes[j].start < end; j++) {
    const n = song.notes[j]
    if (!student(n, p)) continue
    if (s.phase === 'waiting' && (!s.expected.includes(n.pitch) || s.done.includes(n.pitch))) continue
    const x = keys[n.pitch].x
    if (x < v.first || x >= v.first + v.count) {
      const label = noteName(n.pitch, names, sheet ? song.bars[n.bar].fifths : undefined)
      return x < v.first ? '← ' + label + ' левее' : label + ' правее →'
    }
  }
}

export function beatBefore(s: Song, at: number) {
  const beats = s.beats
  const i = upper(beats, at + 0.0001, (b) => b.at) - 1
  if (i <= 0) return 0
  // Preserve the fraction of a beat across changes of tempo or time signature.
  const progress = (at - beats[i].at) / Math.max(0.001, (beats[i + 1]?.at ?? s.duration) - beats[i].at)
  return beats[i - 1].at + progress * (beats[i].at - beats[i - 1].at)
}
export function beatLabel(s: Song, at: number) {
  const first = s.bars[barAt(s, at)].start
  const beats = s.beats
  return Math.max(1, upper(beats, at + 0.0001, (b) => b.at) - upper(beats, first - 0.0001, (b) => b.at))
}
