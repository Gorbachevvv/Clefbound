<script lang="ts">
  import { t, setLanguage, language } from './i18n.svelte'
  import { onMount, tick, setContext } from 'svelte'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { scrollField } from './scene/scroll'
  import { playKeys } from './scene/playKeys'
  import { homePiano } from './scene/homePiano'
  import CountIn from './ui/CountIn.svelte'
  import { panelState, type PanelState } from './ui/panel-state'
  import { api, Sync } from './bridge'
  import { active, barAt, upper, handName, preciseTime } from './types'
  import type {
    Action,
    AudioStatus,
    Notice,
    Ports,
    Prefs,
    Practice,
    Snapshot,
    Song,
    Source,
    Edit,
    Note,
    Summary,
    Report,
  } from './types'
  import { Roll } from './scene/roll'
  import { clamp, fitView, fullView, keyAt, minimumKeys, noteName, type Projection } from './scene/geometry'
  import { beatBefore } from './lesson'
  import type { View } from './scene/geometry'
  import Home from './ui/Home.svelte'
  import Toolbar from './ui/Toolbar.svelte'
  import Timeline from './ui/Timeline.svelte'
  import type Sheet from './ui/Sheet.svelte'
  import Settings from './ui/Settings.svelte'
  import LessonMenus from './ui/LessonMenus.svelte'
  import Panel from './ui/Panel.svelte'
  import Results from './ui/Report.svelte'
  import LessonStatus from './ui/LessonStatus.svelte'
  import { nativeText } from './nativeText'
  import { Updates } from './updates.svelte'
  const updates = new Updates()
  let appSettings = $state(false)
  const sync = new Sync()
  let prefs = $state.raw<Prefs>(),
    last = $state.raw<Source | null>(null)
  let ports = $state.raw<Ports>({ names: [], connected: null, problem: null }),
    audio = $state.raw<AudioStatus>()
  let song = $state.raw<Song>(),
    opts = $state.raw<Practice>(),
    snap = $state.raw<Snapshot>()
  let pitch = $state(-1),
    busy = $state(false),
    problem = $state('')
  let timeline = $state<Timeline>(),
    sheet = $state<Sheet>(),
    canvas = $state<HTMLCanvasElement>(),
    hud = $state<HTMLCanvasElement>(),
    roll: Roll | undefined
  let menu = $state(''),
    anchor = $state<HTMLElement | null>(null),
    point = $state<{ x: number; y: number }>()
  let fullscreen = $state(false)
  let screenChange = Promise.resolve()
  let cursor = $state<number | null>(null)
  let dragging = $state(false)
  let field: ReturnType<typeof scrollField> | undefined
  let keyboard: ReturnType<typeof playKeys> | undefined
  let homeKeys = $state.raw<number[]>([])
  let loadingTone = $state(false)
  let overKey = $state(false)
  let countIn = $state<CountIn>()
  let strike = $state(0)
  function listenKeys(node: HTMLCanvasElement, range: () => Projection | undefined) {
    const handler = playKeys(
      node,
      () => (!shown && !busy && !loadingTone && !editing && prefs && cursor === null ? range() : undefined),
      (held) => void api.screenKeys(held).catch(fail)
    )
    keyboard = handler
    return () => {
      handler.destroy()
      if (keyboard === handler) keyboard = undefined
    }
  }
  function homeKeyboard(node: HTMLCanvasElement) {
    const piano = homePiano(node)
    const cleanup = listenKeys(node, () => piano.range)
    $effect(() => {
      if (prefs) piano.update(homeKeys, prefs)
    })
    return () => {
      cleanup()
      piano.dispose()
    }
  }
  function screen() {
    field?.finish()
    screenChange = screenChange
      .then(async () => {
        const win = getCurrentWindow()
        const current = await win.isFullscreen()
        await win.setFullscreen(!current)
        fullscreen = await win.isFullscreen()
        roll?.refresh()
      })
      .catch(fail)
  }
  let shown = $state(false)
  setContext<PanelState>(panelState, {
    get visible() {
      return shown
    },
    finish() {
      if (!shown) {
        menu = ''
        anchor = null
        point = undefined
      }
    },
  })
  let editing = $state(false),
    undo = $state(false),
    note = $state.raw<Note>()
  let view = $state.raw<View>(fullView()),
    minKeys = $state(20)
  let report = $state.raw<Report>(),
    history = $state.raw<Summary[]>([])
  let lost = $state(false),
    noticeText = $state(''),
    hovering = $state.raw<Note>(),
    pedalTip = $state<string>(),
    overField = $state(false)
  const hoverTitle = $derived(
    hovering && cursor === null && snap && !active(snap) && !shown
      ? noteName(
          hovering.pitch,
          prefs?.noteNames,
          prefs?.showSheet ? song?.bars[hovering.bar].fifths : undefined
        ) +
          ' · ' +
          handName(hovering.part) +
          (hovering.finger ? ' · ' + t('finger') + ' ' + hovering.finger : '') +
          ' · ' +
          preciseTime(hovering.start)
      : undefined
  )
  let timer: ReturnType<typeof setTimeout>
  let listening = false
  function hint(text: string, duration = 4200) {
    clearTimeout(timer)
    noticeText = text
    timer = setTimeout(() => (noticeText = ''), duration)
  }
  function fail(error: unknown) {
    problem = String(error)
  }
  function panel(name: string, button?: HTMLElement) {
    if (name === 'settings') appSettings = false
    keyboard?.release()
    const modal = ['tracks', 'notes', 'join', 'note', 'file', 'settings'].includes(name)
    field?.finish(false, modal)
    if (shown && name === menu && anchor === button) {
      close()
      return
    }
    if (listening && name !== 'tracks') void preview(null)
    if (modal && snap && (active(snap) || resuming)) void act({ type: 'pause' })
    anchor = button ?? null
    point = undefined
    menu = name
    shown = true
  }
  function close() {
    if (updates.state === 'downloading') return
    if (listening) void preview(null)
    shown = false
  }
  function selectNote(n: Note) {
    note = n
    panel('note')
  }
  function hit(e: MouseEvent) {
    if (!roll || !snap || active(snap) || cursor !== null) return
    const n = roll.hit(e.offsetX, e.offsetY)
    if (n) {
      selectNote(n)
      point = { x: e.clientX, y: e.clientY }
    }
  }
  function hover(e: PointerEvent) {
    overField = !!roll && e.offsetY < roll.range.strike
    overKey = !!roll && keyAt(roll.range, e.offsetX, e.offsetY) !== undefined
    hovering = roll && snap && cursor === null && !active(snap) ? roll.hit(e.offsetX, e.offsetY) : undefined
    pedalTip = snap && !active(snap) && cursor === null ? roll?.pedalHint(e.offsetX, e.offsetY) : undefined
  }
  function toggleSheet() {
    if (prefs) volume({ showSheet: !prefs.showSheet })
  }
  function volume(patch: Partial<Prefs>) {
    if (!prefs) return
    if (patch.language) {
      setLanguage(patch.language)
      noticeText = ''
      pedalTip = undefined
    }
    prefs = { ...prefs, ...patch }
    if (snap && opts) roll?.update(snap, prefs, opts)
    void api.prefs(prefs).catch(fail)
  }
  function accept(s: Snapshot) {
    if (!song || !prefs || !opts || !sync.accept(s)) return
    if (
      !snap ||
      snap.pass !== s.pass ||
      snap.phase !== s.phase ||
      snap.count !== s.count ||
      snap.pedal !== s.pedal ||
      snap.feedback?.wall !== s.feedback?.wall ||
      snap.done.length !== s.done.length ||
      snap.group !== s.group ||
      snap.wall + 160 < s.wall ||
      barAt(song, snap.pos) !== barAt(song, s.pos)
    )
      snap = s
    roll?.update(s, prefs, opts)
    timeline?.update(cursor ?? sync.position())
  }
  function notice(event: Notice) {
    switch (event.type) {
      case 'tick':
        accept(event.value)
        break
      case 'devices':
        if (ports.connected && ports.connected !== event.value.connected && song) {
          lost = true
          resuming = false
          field?.finish(false, true)
        }
        if (lost && event.value.connected) hint(t('reconnected'), 2000)
        ports = event.value
        pitch = -1
        if (ports.problem) fail(ports.problem)
        break
      case 'status':
        audio = event.value
        if (audio.problem) fail(audio.problem)
        break
      case 'test':
        pitch = event.value
        break
      case 'keys':
        homeKeys = event.value
        break
      case 'loadingTone':
        loadingTone = event.value
        if (loadingTone) keyboard?.release()
        break
      case 'drop':
        void open('drop')
        break
      case 'problem':
        fail(event.value)
        break
      case 'finish': {
        if (!snap || event.value.pass < snap.pass) break
        if (listening) {
          void preview(null)
          break
        }
        const r = event.value.report
        if (r) {
          history = [...history.slice(-31), r.summary]
          report = r
          if (!opts?.looping || opts.stage) panel('result')
          else
            hint(
              r.summary.percent + '% ' + t('onTime') + ' · ' + t('extras') + ' ' + r.summary.total.extra,
              2500
            )
        } else if (opts?.stage) noticeText = ''
        break
      }
    }
  }
  async function open(kind: string) {
    if (busy || !prefs || updates.state === 'downloading') return
    keyboard?.release()
    field?.finish(false, true)
    timeline?.cancelPreview()
    problem = ''
    busy = true
    close()
    noticeText = ''
    try {
      await queue
      if (snap && active(snap)) await act({ type: 'pause' })
      const page = await api.load(kind)
      if (!page) return
      resetCursor()
      roll?.dispose()
      roll = undefined
      song = { ...page.song, demo: page.source.path === null }
      opts = page.practice
      snap = page.snapshot
      history = page.history
      report = undefined
      view = fullView()
      undo = false
      lost = false
      hovering = undefined
      pedalTip = undefined
      last = page.source
      sync.accept(snap)
      await tick()
      roll = new Roll(canvas!, hud!, song, prefs, opts, snap, sync, fail)
      roll.onFrame((pos, wall) => {
        timeline?.update(pos)
        sheet?.update(pos)
        if (countIn && roll) countIn.update(wall, roll)
      })
      roll.onRange((v) => {
        view = v
        if (roll) {
          minKeys = minimumKeys(roll.range.width, roll.range.height)
          strike = roll.range.strike
        }
      })
      timeline?.update(snap.pos)
      const confusing = song.notes.find((n) => n.conflict)
      if (confusing) hint(t('bar') + ' ' + (confusing.bar + 1) + ' · ' + t('orange'), 6000)
      else if (song.alerts.length) hint(nativeText(song.alerts[0]), 5500)
    } catch (e) {
      fail(e)
    } finally {
      busy = false
    }
  }
  let queue = Promise.resolve()
  let revision = 0
  function act(action: Action) {
    const id = ++revision
    queue = queue
      .then(async () => {
        const reply = await api.act(action)
        if (id === revision) opts = reply.practice
        accept(reply.snapshot)
        if (action.type === 'home') {
          homeKeys = []
          resetCursor()
          roll?.dispose()
          roll = undefined
          song = undefined
          snap = undefined
          menu = ''
          shown = false
        }
      })
      .catch(fail)
    return queue
  }
  function toggle() {
    if (dragOrigin && cursor !== null) {
      resuming = !resuming
      if (!field?.finish()) scrub(cursor, true)
      return queue
    }
    lost = false
    hovering = undefined
    return act({ type: 'toggle' })
  }
  function configure(patch: Partial<Practice>) {
    if (!opts) return
    field?.finish(false, !!patch.mode || !!patch.hand)
    if (patch.mode || patch.hand) noticeText = ''
    if (patch.a !== undefined || patch.b !== undefined) hint(t('changed'), 1250)
    const practice = { ...opts, ...patch }
    opts = practice
    return act({ type: 'configure', practice })
  }
  function seek(pos: number, keep = false) {
    field?.finish(false, true)
    hovering = undefined
    return act({ type: 'seek', pos, keep })
  }
  let dragOrigin: { pos: number } | null = null
  let resuming = $state(false)
  let scrubId = 0
  const displayed = $derived<Snapshot | undefined>(
    cursor !== null && snap
      ? {
          ...snap,
          pos: cursor,
          phase: resuming ? 'playing' : 'paused',
          count: 0,
          group: null,
          done: [],
          expected: [],
          feedback: null,
        }
      : snap
  )
  function resetCursor() {
    ++scrubId
    dragOrigin = null
    cursor = null
    resuming = false
    roll?.scrub(null)
  }
  function scroll(node: HTMLCanvasElement) {
    const cleanup = listenKeys(node, () => roll?.range)
    field = scrollField(node, {
      bounds: () =>
        roll && song && !shown && !busy && !editing
          ? { duration: song.duration, strike: roll.range.strike }
          : undefined,
      position: () => cursor ?? sync.position(),
      preview: (pos) => scrub(pos, false),
      finish: (revert, pause) => {
        if (!dragOrigin) return
        if (pause) resuming = false
        scrub(revert ? null : cursor, true)
      },
      dragging: (moving) => {
        dragging = moving
        if (moving) hovering = undefined
      },
    })
    return () => {
      cleanup()
      field?.destroy()
      field = undefined
    }
  }
  function railScrub(pos: number | null, commit: boolean) {
    field?.finish()
    scrub(pos, commit)
  }
  function scrub(pos: number | null, commit: boolean) {
    if (!roll || !snap) return
    hovering = undefined
    const id = ++scrubId
    if (!dragOrigin) {
      if (cursor === null) resuming = active(snap)
      dragOrigin = { pos: cursor ?? sync.position() }
      if (resuming) void act({ type: 'pause' })
    }
    cursor = pos ?? dragOrigin.pos
    roll.scrub(cursor)
    if (!commit) return
    dragOrigin = null
    // A cancelled gesture has not moved the native transport. Resume the
    // same attempt (including a partially played chord) without seeking.
    let pending = queue
    if (pos === null) {
      if (resuming && !lost) pending = act({ type: 'toggle' })
    } else {
      const inRange = !opts || (!opts.stage && !opts.looping) || (pos >= opts.a && pos < opts.b - 0.001)
      resuming = resuming && !lost && !!song && pos < song.duration - 0.001 && inRange
      pending = act({ type: 'scrub', pos, play: resuming })
    }
    void pending.then(() => {
      if (scrubId === id) resetCursor()
    })
  }
  function step(dir: number) {
    if (!song || !snap) return
    const notes = song.notes
    const pos = cursor ?? sync.position()
    const index =
      dir > 0 ? upper(notes, pos + 27, (n) => n.start) : upper(notes, pos - 27, (n) => n.start) - 1
    void seek(notes[index]?.start ?? (dir < 0 ? 0 : song.duration))
  }
  function jump(delta: number) {
    if (!song || !snap) return
    const n = barAt(song, cursor ?? snap.pos) + delta
    void seek(song.bars[clamp(n, 0, song.bars.length - 1)].start, active(snap) || resuming)
  }
  function fit() {
    if (!opts || !song || !roll) return
    let lo = 108,
      hi = 21
    for (const n of song.notes)
      if (n.start < opts.b && n.end > opts.a && (n.part === 'left' || n.part === 'right')) {
        lo = Math.min(lo, n.pitch)
        hi = Math.max(hi, n.pitch)
      }
    changeView(lo > hi ? fullView() : fitView(lo, hi))
  }
  function changeView(next: View) {
    if (!roll || (snap && active(snap))) return
    hovering = undefined
    roll.setView(next)
  }
  async function recover() {
    if (!opts || !snap) return
    if (active(snap)) await act({ type: 'pause' })
    if (snap.pos >= opts.a && snap.pos < opts.b) fit()
    else changeView(fullView())
  }
  async function preview(id: number | null) {
    if (!song || !opts || !snap) return
    listening = id !== null
    await act({ type: 'preview', lane: id })
  }
  async function edit(request: Edit) {
    if (!song || editing) return
    editing = true
    try {
      if (listening) await preview(null)
      await queue
      const changes = await api.edit(request)
      for (const n of changes.notes) song.notes[n.id] = n
      song = { ...song, lanes: changes.lanes }
      if (note) note = song.notes[note.id]
      roll?.replan()
      undo = changes.undo
      accept(changes.snapshot)
      hint(
        changes.notes.some((n) => n.conflict)
          ? t('conflict')
          : request.type === 'undo'
            ? t('undone')
            : t('recalculated'),
        3200
      )
    } catch (error) {
      fail(error)
    } finally {
      editing = false
    }
  }
  function startStage(stage: number, range?: [number, number]) {
    if (!opts || !song) return
    field?.finish(false, true)
    close()
    const [a, b] = range ?? [opts.a, opts.b]
    const practice: Practice = {
      ...opts,
      a,
      b,
      stage,
      preview: null,
      looping: false,
      hand: stage === 2 ? 'right' : stage === 3 ? 'left' : 'auto',
      mode: stage === 1 ? 'show' : stage === 5 ? 'timed' : 'study',
      speed: stage === 4 && opts.stage !== 4 ? 50 : opts.speed,
    }
    if (stage !== 1 && !ports.connected) hint(t('mouse'))
    else if (stage === 4) hint(t('playBoth'))
    else if (stage === 5) hint(t('goal'))
    else if (stage === 2 || stage === 3) hint(stage === 2 ? t('playRight') : t('playLeft'))
    else noticeText = ''
    void act({ type: 'start', practice, pos: a })
  }
  function train() {
    if (!opts) return
    if (opts.stage) {
      void act({ type: 'pause' })
      configure({ stage: 0 })
      noticeText = ''
    } else panel('join')
  }
  function resultAction(action: string) {
    if (!song || !opts || !report) return
    const s = report.summary
    const bars = song.bars
    close()
    const common: Practice = {
      ...opts,
      a: s.start,
      b: s.end,
      hand: s.part,
      looping: false,
      preview: null,
      stage: opts.stage ? 5 : 0,
      mode: 'timed',
      speed: s.speed,
    }
    if (action === 'parts') {
      panel('parts')
      return
    }
    if (action === 'range') {
      panel('bar')
      return
    }
    if (action === 'study') {
      const a = bars[s.hard].start,
        b = bars[Math.min(s.hard + 1, bars.length - 1)].end
      void act({
        type: 'start',
        practice: { ...common, a, b, stage: 4, mode: 'study', hand: 'auto', speed: Math.min(50, s.speed) },
        pos: a,
      })
    } else if (action === 'lead' && s.late) {
      const a = beatBefore(song, s.late[2])
      void act({ type: 'start', practice: { ...common, a, stage: 4, mode: 'study' }, pos: a })
    } else if (action === 'next') {
      const n = barAt(song, s.end - 0.01) + 1
      if (n < bars.length) startStage(1, [bars[n].start, bars[Math.min(bars.length - 1, n + 1)].end])
    } else {
      void act({
        type: 'start',
        bounded: true,
        practice: { ...common, speed: Math.min(150, s.speed + (action === 'faster' ? 5 : 0)) },
        pos: s.start,
      })
    }
  }
  function key(e: KeyboardEvent) {
    if (!e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.code === 'Escape' && !shown && (field?.finish(true) || timeline?.cancelPreview())) {
        e.preventDefault()
        return
      }
      if (e.code === 'F11' || (e.code === 'Escape' && !shown && fullscreen)) {
        e.preventDefault()
        if (!e.repeat) screen()
        return
      }
    }
    if (e.code === 'Tab') document.documentElement.dataset.keyboard = ''
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyO' && !shown) {
      e.preventDefault()
      void open('open')
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !shown && snap && !active(snap) && undo) {
      e.preventDefault()
      void edit({ type: 'undo' })
      return
    }
    if (e.altKey || e.ctrlKey || e.metaKey || !song || !snap || !opts || shown) return
    if (
      e.code === 'Space' &&
      e.target instanceof HTMLButtonElement &&
      document.documentElement.hasAttribute('data-keyboard')
    )
      return
    const bar = song.bars[barAt(song, cursor ?? snap.pos)]
    if (e.repeat && !e.code.startsWith('Arrow')) return
    switch (e.code) {
      case 'Space':
        void toggle()
        break
      case 'ArrowRight':
        if (e.shiftKey) step(1)
        else jump(1)
        break
      case 'ArrowLeft':
        if (e.shiftKey) step(-1)
        else jump(-1)
        break
      case 'KeyA':
        configure({ a: bar.start, b: Math.max(opts.b, bar.end) })
        break
      case 'KeyB':
        configure({ b: bar.end, a: Math.min(opts.a, bar.start) })
        break
      case 'KeyR':
        field?.finish(false, true)
        void act({ type: 'repeat' })
        break
      case 'KeyS':
        toggleSheet()
        break
      case 'KeyN':
        if (opts.stage > 0 && opts.stage < 5) startStage(opts.stage + 1)
        break
      default:
        return
    }
    e.preventDefault()
  }
  onMount(() => {
    async function init() {
      const boot = await api.subscribe(notice)
      void getCurrentWindow()
        .isFullscreen()
        .then((value) => (fullscreen = value))
        .catch(fail)
      prefs = boot.library.prefs
      setLanguage(prefs.language || navigator.language)
      updates.windows = boot.windows
      updates.portable = boot.portable
      updates.development = boot.development
      if (prefs.autoUpdate && !updates.development) void updates.check()
      loadingTone = boot.loadingTone
      last = boot.library.last
      ports = boot.ports
      audio = boot.audio
      if (boot.problem) fail(boot.problem)
      else if (audio.problem || ports.problem) fail(audio.problem || ports.problem)
      await sync.calibrate()
      if (boot.pending) await open('drop')
    }
    void init().catch(fail)
    const recalibrate = () => {
      void sync
        .calibrate(5)
        .then(() => roll?.refresh())
        .catch(fail)
    }
    window.addEventListener('focus', recalibrate)
    const timer = setInterval(recalibrate, 45000)
    return () => {
      roll?.dispose()
      window.removeEventListener('focus', recalibrate)
      clearInterval(timer)
    }
  })
</script>

<svelte:window
  onkeydown={key}
  onpointerdown={() => document.documentElement.removeAttribute('data-keyboard')}
/>
{#if song && snap && opts}
  <section class="lesson">
    <Toolbar
      {song}
      {opts}
      {ports}
      snap={displayed ?? snap}
      {panel}
      {toggle}
      {step}
      {configure}
      {train}
      {screen}
      {fullscreen}
    />
    <Timeline
      {song}
      snap={displayed ?? snap}
      {opts}
      {seek}
      {configure}
      {panel}
      showSheet={!!prefs?.showSheet}
      {toggleSheet}
      {startStage}
      scrub={railScrub}
      scrubbing={cursor !== null}
      bind:this={timeline}
    >
      <LessonStatus
        {song}
        snap={displayed ?? snap}
        {opts}
        {ports}
        {view}
        {lost}
        names={prefs?.noteNames}
        sheet={!!prefs?.showSheet}
        {toggle}
        {panel}
        {recover}
        {undo}
        {report}
        notice={loadingTone ? t('loading') : noticeText}
        dismiss={() => (lost = false)}
        back={() => edit({ type: 'undo' })}
      />
    </Timeline>
    {#if prefs?.showSheet}
      {#await import('./ui/Sheet.svelte') then { default: Staff }}
        <Staff
          bind:this={sheet}
          {song}
          hand={opts.hand}
          preview={opts.preview}
          ended={displayed?.phase === 'ended'}
          light={prefs.lightSheet}
          position={() => cursor ?? sync.position(sync.now(), prefs?.visualOffset)}
          jump={(pos) => seek(pos, active(snap!) || resuming)}
        />
      {:catch}
        <div role="alert" class="problem">
          {t('assetError')}
        </div>
      {/await}
    {/if}
    <div class="field">
      <canvas
        bind:this={canvas}
        {@attach scroll}
        role="button"
        tabindex="0"
        aria-label={t('rollAlt')}
        title={hoverTitle ?? (prefs?.pedalMarks && !active(snap) && cursor === null ? pedalTip : undefined)}
        style:cursor={dragging
          ? 'grabbing'
          : overKey && loadingTone
            ? 'wait'
            : overKey || hoverTitle
              ? 'pointer'
              : overField
                ? 'grab'
                : 'default'}
        onpointerleave={() => {
          hovering = undefined
          pedalTip = undefined
          overField = false
          overKey = false
        }}
        onclick={hit}
        onpointermove={hover}
        onkeydown={(e) => {
          if (e.code === 'Enter') panel('notes')
        }}
      ></canvas>
      <canvas bind:this={hud} aria-hidden="true"></canvas>
      {#if cursor === null && snap.phase === 'count' && snap.count && strike}
        <CountIn bind:this={countIn} {snap} {strike} />
      {/if}
    </div>
  </section>
{:else}
  <Home
    {open}
    {ports}
    {last}
    {pitch}
    busy={busy || !prefs}
    settings={() => panel('settings')}
    updateVersion={updates.state === 'available' ? updates.version : ''}
    showUpdate={() => {
      panel('settings')
      appSettings = true
    }}
    locale={language()}
    setLocale={(language) => volume({ language })}
    keyboard={homeKeyboard}
    {loadingTone}
    pressed={homeKeys}
    {screen}
    {fullscreen}
    names={prefs?.noteNames}
  />
{/if}
{#if menu === 'settings' && prefs}
  <Panel title={t('settings')} width={588} trigger={anchor} {close}>
    <Settings
      {updates}
      {appSettings}
      home={!song && !busy && !loadingTone}
      {prefs}
      {ports}
      {pitch}
      {audio}
      change={volume}
    />
  </Panel>
{:else if menu === 'result' && song && report}
  <Results {report} {song} {history} {close} run={resultAction} />
{:else if menu && song && opts && snap && prefs}
  {#key menu}
    <LessonMenus
      name={menu}
      {anchor}
      {point}
      {song}
      {opts}
      {prefs}
      {snap}
      {history}
      {note}
      {undo}
      {view}
      {minKeys}
      {editing}
      connected={!!ports.connected}
      {close}
      choose={panel}
      {open}
      home={() => act({ type: 'home' })}
      {seek}
      {configure}
      {volume}
      {changeView}
      {fit}
      {edit}
      {preview}
      {selectNote}
      {startStage}
    />
  {/key}
{/if}
{#if problem}<div role="alert" class="problem">
    <span title={problem}>{nativeText(problem)}</span><button onclick={() => (problem = '')}>
      {t('close')}
    </button>
  </div>{/if}

<style>
  .lesson {
    --inset: clamp(12px, 3vw - 15px, 32px);
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  .field {
    flex: 1;
    position: relative;
    min-height: 0;
  }
  canvas {
    touch-action: none;
    width: 100%;
    height: 100%;
    position: absolute;
    inset: 0;
  }
  canvas[aria-hidden] {
    pointer-events: none;
  }
  .problem {
    position: fixed;
    z-index: 12;
    top: 28%;
    width: min(540px, 85vw);
    overflow-wrap: anywhere;
    max-height: 45vh;
    overflow-y: auto;
    left: 50%;
    transform: translateX(-50%);
    background: var(--surface);
    border-radius: 8px;
    padding: 12px 20px;
    color: var(--error);
    box-shadow: 0 12px 48px #10111466;
  }
</style>
