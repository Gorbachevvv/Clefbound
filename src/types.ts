import { t } from './i18n.svelte'
export type Part = 'auto' | 'left' | 'right' | 'back' | 'off'
export type Side = 'left' | 'right'
export type Mode = 'show' | 'study' | 'timed'
export interface Note {
  id: number
  pitch: number
  velocity: number
  lane: number
  bar: number
  start: number
  end: number
  tail: number
  part: Part
  finger: number
  pinned: boolean
  edited: boolean
  conflict: boolean
}
export interface Lane {
  id: number
  track: number
  channel: number
  name: string
  count: number
  mean: number
  guess: Part
  choice: Part
}
export interface Bar {
  start: number
  end: number
  beats: number
  denom: number
  fifths: number
}
export interface Song {
  demo?: boolean
  key: string
  title: string
  duration: number
  lanes: Lane[]
  notes: Note[]
  tempos: { at: number; bpm: number }[]
  bars: Bar[]
  beats: { at: number; down: boolean }[]
  pedals: { at: number; channel: number; down: boolean }[]
  alerts: string[]
}
export interface Practice {
  mode: Mode
  hand: Part
  speed: number
  a: number
  b: number
  looping: boolean
  metro: boolean
  stage: number
  preview: number | null
}
export type NoteNames = 'solfege' | 'letters'
export interface Prefs {
  language: string
  autoUpdate: boolean
  device: string
  monitor: boolean
  sample: number
  backing: number
  live: number
  click: number
  count: number
  loopCount: number
  tolerance: number
  audioOffset: number
  visualOffset: number
  scoreOffset: number
  hands: boolean
  digits: boolean
  effects: boolean
  guides: boolean
  blackKeyLanes: boolean
  pedalMarks: boolean
  opacity: number
  noteNames: NoteNames
  showNoteNames: boolean
  showSheet: boolean
  lightSheet: boolean
}
export type Grade = 'hit' | 'early' | 'late' | 'miss' | 'extra'
export interface Totals {
  hit: number
  early: number
  late: number
  miss: number
  extra: number
}
export interface Summary {
  start: number
  end: number
  percent: number
  speed: number
  total: Totals
  hands: [Totals, Totals]
  hard: number
  success: boolean
  streak: number
  date: number
  part: Part
  late: [Side, number, number] | null
}
export interface Report {
  summary: Summary
  bars: Record<number, Totals>
  detail: Record<number, [Totals, Totals]>
}
export interface Snapshot {
  epoch: number
  origin: number
  pass: number
  wall: number
  pos: number
  rate: number
  until: number
  phase: 'paused' | 'count' | 'playing' | 'waiting' | 'ended'
  count: number
  countTotal: number
  beatMs: number
  group: number | null
  expected: number[]
  done: number[]
  held: number[]
  pedal: boolean
  feedback: { pitch: number; grade: Grade | null; wall: number } | null
}
export interface Source {
  path: string | null
  title: string
}
export interface Ports {
  names: string[]
  connected: string | null
  problem: string | null
}
export interface AudioStatus {
  device: string
  driver: string
  instrumentMs: number
  rate: number
  latency: number
  frames: number
  callbacks: number
  xruns: number
  errors: number
  gaps: number
  peak: number
  queueFull: number
  problem: string | null
}
export interface InstrumentStatus {
  id: string
  label: string
  detail: string
  loading: string | null
  problem: string | null
  editor: boolean
  editorBusy: boolean
  opened: boolean
  saved: boolean
  lastAudio: number
  nativePedal: boolean
  latencyFrames: number
  late: number
}
export interface InstrumentItem {
  id: string
  label: string
  detail: string
}
export interface Catalog {
  vst: InstrumentItem[]
  midi: InstrumentItem[]
}
export interface Boot {
  windows: boolean
  portable: boolean
  development: boolean
  loadingTone: boolean
  library: { prefs: Prefs; last: Source | null }
  ports: Ports
  audio: AudioStatus
  pending: boolean
  problem: string | null
}
export interface Reply {
  practice: Practice
  snapshot: Snapshot
}
export interface Page extends Reply {
  source: Source
  song: Song
  history: Summary[]
}
export type Action =
  | { type: 'pause' | 'toggle' | 'repeat' | 'home' }
  | { type: 'preview'; lane: number | null }
  | { type: 'seek'; pos: number; keep: boolean }
  | { type: 'scrub'; pos: number; play: boolean }
  | { type: 'configure'; practice: Practice }
  | { type: 'start'; practice: Practice; pos: number; bounded?: boolean }
export type Edit =
  | { type: 'lane'; id: number; part: Part }
  | { type: 'note'; id: number; part: Part; finger: number }
  | { type: 'range'; a: number; b: number; part: Part }
  | { type: 'undo' }
export interface Changes {
  notes: Note[]
  lanes: Lane[]
  undo: boolean
  snapshot: Snapshot
}
export type Notice =
  | { type: 'tick'; value: Snapshot }
  | { type: 'status'; value: AudioStatus }
  | { type: 'devices'; value: Ports }
  | { type: 'test'; value: number }
  | { type: 'keys'; value: number[] }
  | { type: 'loadingTone'; value: boolean }
  | { type: 'finish'; value: { pass: number; report: Report | null } }
  | { type: 'drop' }
  | { type: 'problem'; value: string }

export function handName(part: Part) {
  return t(({ left: 'left', right: 'right', auto: 'both', back: 'backingPart', off: 'off' } as const)[part])
}
export const active = (state: Snapshot) => state.phase !== 'paused' && state.phase !== 'ended'
export const countNotes = (v: Totals) => v.hit + v.late + v.early + v.miss
export function upper<T>(list: readonly T[], value: number, where: (t: T) => number) {
  let lo = 0,
    hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (where(list[mid]) <= value) lo = mid + 1
    else hi = mid
  }
  return lo
}
export const barAt = (song: Song, pos: number) =>
  Math.max(0, upper(song.bars, pos + 0.0001, (b) => b.start) - 1)
export const tempoAt = (song: Song, pos: number) =>
  song.tempos[Math.max(0, upper(song.tempos, pos, (t) => t.at) - 1)].bpm
export const clockText = (ms: number) =>
  Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
export const preciseTime = (ms: number) =>
  clockText(Math.round(ms)) + ',' + String(Math.round(ms) % 1000).padStart(3, '0')
