import { Channel, invoke } from '@tauri-apps/api/core'

export type UpdateState =
  'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'updateFail' | 'installFail'

export class Updates {
  state = $state<UpdateState>('idle')
  version = $state('')
  progress = $state(0)
  windows = $state(false)
  portable = $state(false)
  development = $state(false)

  async check() {
    if (this.state === 'checking' || this.state === 'downloading') return
    this.state = 'checking'
    this.version = ''
    try {
      this.version = (await invoke<string | null>('check_update')) ?? ''
      this.state = this.version ? 'available' : 'current'
    } catch {
      this.state = 'updateFail'
    }
  }

  async install() {
    if (this.state !== 'available' || this.portable || this.development) return
    this.state = 'downloading'
    this.progress = 0
    const progress = new Channel<number>()
    progress.onmessage = (value) => (this.progress = value)
    try {
      // A successful installation restarts the application.
      await invoke('install_update', { version: this.version, progress })
    } catch {
      this.state = 'installFail'
    }
  }
}
