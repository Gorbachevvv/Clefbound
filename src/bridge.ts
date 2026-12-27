import { t } from './i18n.svelte'
import { Channel, invoke } from '@tauri-apps/api/core'
import type { InstrumentStatus, Catalog } from './types'
import type { Action, AudioStatus, Boot, Changes, Edit, Notice, Page, Prefs, Reply, Snapshot } from './types'

export const api = {
  subscribe(handler: (event: Notice) => void) {
    const events = new Channel<Notice>()
    events.onmessage = handler
    return invoke<Boot>('subscribe', { events })
  },
  load: (kind: string) => invoke<Page | null>('load_song', { kind, title: t('openMidi') }),
  act: (action: Action) => invoke<Reply>('act', { action }),
  edit: (request: Edit) => invoke<Changes>('edit', { request }),
  prefs: (prefs: Prefs) => invoke<void>('preferences', { prefs }),
  screenKeys: (keys: number[]) => invoke<void>('screen_keys', { keys }),
  status: () => invoke<AudioStatus>('audio_status'),
  listDrivers: () => invoke<string[]>('list_drivers'),
  setDriver: (name: string) => invoke<AudioStatus>('set_driver', { name }),
  listInstruments: () => invoke<Catalog>('instruments'),
  instrumentStatus: () => invoke<InstrumentStatus>('instrument_status'),
  instrument: (action: string) => invoke<InstrumentStatus>('instrument', { action, title: t('openTrusted') }),
}
export class Sync {
  offset = 0
  private base: Snapshot | null = null
  private correction = 0
  private correctedAt = 0
  private syncing = false
  async calibrate(count = 9) {
    if (this.syncing) return
    this.syncing = true
    try {
      const times = []
      for (let i = 0; i < count; i++) {
        const before = performance.now()
        const wall = await invoke<number>('time_now')
        const after = performance.now()
        times.push({ rtt: after - before, offset: wall - (before + after) / 2 })
      }
      const best = times
        .sort((a, b) => a.rtt - b.rtt)
        .slice(0, 3)
        .sort((a, b) => a.offset - b.offset)
      this.offset = best[best.length >> 1].offset
      this.correction = 0
    } finally {
      this.syncing = false
    }
  }
  now() {
    return performance.now() + this.offset
  }
  position(wall = this.now(), visual = 0) {
    const s = this.base
    if (!s) return 0
    if (!s.rate) return s.pos
    const drift = this.correction * Math.max(0, Math.min(1, 1 - (wall - this.correctedAt) / 100))
    return Math.max(s.origin, Math.min(s.until, s.origin + (wall - s.epoch + visual) * s.rate + drift))
  }
  accept(s: Snapshot, wall = this.now()) {
    const old = this.base
    if (old && (s.pass < old.pass || (s.pass === old.pass && s.wall < old.wall))) return false
    const previous = this.position(wall)
    this.base = s
    this.correction = 0
    if (
      old &&
      old.pass === s.pass &&
      old.rate === s.rate &&
      old.phase === s.phase &&
      old.origin === s.origin &&
      s.rate > 0
    ) {
      const delta = previous - this.position(wall)
      if (Math.abs(delta) < 22) {
        this.correction = delta
        this.correctedAt = wall
      }
    }
    return true
  }
}
