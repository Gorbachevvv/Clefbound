import '../src/style.css'
import * as T from 'three'
import { Roll } from '../src/scene/roll'
import { Sync } from '../src/bridge'
import { keys, fitView, travel } from '../src/scene/geometry'
import {
  coordinateHands,
  HandPlan,
  padRadius,
  BLACK_HEIGHT,
  BLACK_DEPTH,
  WHITE_DEPTH,
} from '../src/scene/plan'
import type { Snapshot, Song, Practice, Prefs } from '../src/types'
for (const canvas of document.querySelectorAll('canvas'))
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
const clock = new Sync()
const error = (msg: string) => {
  throw new Error(msg)
}
let roll: Roll,
  stamp = 0,
  song: Song,
  prefs: Prefs,
  opts: Practice
const here = (pos: number): Snapshot => ({
  phase: 'paused',
  pos,
  wall: 0,
  rate: 0,
  count: 0,
  countTotal: 0,
  beatMs: 0,
  pass: ++stamp,
  until: pos,
  origin: pos,
  epoch: 0,
  expected: [],
  done: [],
  group: null,
  held: [],
  pedal: false,
  feedback: null,
})
async function load(data: { song: Song; prefs: Prefs; opts: Practice }) {
  if (roll) roll.dispose()
  song = data.song
  prefs = data.prefs
  opts = data.opts
  const frame = here(0)
  clock.accept(frame)
  roll = new Roll(
    document.querySelector('#scene')!,
    document.querySelector('#labels')!,
    song,
    prefs,
    opts,
    frame,
    clock,
    error
  )
  await document.fonts.ready
  await new Promise<void>((ok, fail) => {
    const start = performance.now()
    const poll = () => {
      if (roll.hands.models.length === 2) ok()
      else if (performance.now() - start > 6000) fail(new Error('GLB timeout'))
      else requestAnimationFrame(poll)
    }
    poll()
  })
  const [l, r] = roll.hands.models
  return {
    lights: roll.hands.scene.children.filter((c) => c.type.endsWith('Light')).map((c) => c.type),
    joints: l.mesh.skeleton.bones.length,
    independent: l.mesh.skeleton !== r.mesh.skeleton && l.wrist !== r.wrist,
    vertices: r.mesh.geometry.attributes.position.count,
  }
}
function pose(pos: number, view = false, opacity = 0.65, digits = false) {
  const s = here(pos)
  clock.accept(s)
  if (view) roll.setView(fitView(49, 75))
  roll.update(s, { ...prefs, opacity, digits }, opts)
  roll.draw(0)
  const errors = []
  const collisions = []
  const hands = roll.hands.models
  for (let i = 0; i < 2; i++) {
    const side = i ? 'right' : 'left'
    const model = hands[i]
    const tips = model.chains.map((c) => c.bones[3].getWorldPosition(new T.Vector3()))
    const knuckles = model.chains.map((c) => c.bones[1].getWorldPosition(new T.Vector3()))
    for (let f = 0; f < 5; f++) {
      for (let j = f + 1; j < 5; j++) {
        const d = tips[f].distanceTo(tips[j])
        const dp = knuckles[f].distanceTo(knuckles[j])
        if (d < padRadius[f] + padRadius[j] - 0.04 || dp < 0.51)
          collisions.push({ side, f: f + 1, j: j + 1, d, dp, pos })
      }
    }
    for (const n of song.notes)
      if (n.part === side && n.start <= pos && n.end > pos && !n.conflict) {
        const end = (i ? roll['right'] : roll['left']).releases[n.id]
        if (pos !== n.start && pos >= end) continue
        const f = n.finger - 1,
          key = keys[n.pitch]
        const tip = tips[f]
        const targetY = (key.black ? BLACK_HEIGHT - 0.21 : -0.28) + padRadius[f]
        const dx = Math.abs(tip.x - key.x),
          dy = Math.abs(tip.y - targetY)
        const inside = dx < key.w * 0.5 && tip.z > 0 && tip.z < (key.black ? BLACK_DEPTH : WHITE_DEPTH)
        errors.push({ id: n.id, key: n.pitch, f: f + 1, part: side, pos, dx, dy, z: tip.z, inside })
      }
  }
  return { errors, collisions }
}
function motion(playback = false) {
  const plans = [new HandPlan(song, 'left'), new HandPlan(song, 'right')]
  const collisions: unknown[] = [],
    outside: unknown[] = [],
    jerks: unknown[] = [],
    cross: unknown[] = []
  let measured = 0,
    transferring = 0,
    steps = 0,
    maxMove = 0
  let last: T.Vector3[][] = []
  const notes = song.notes.slice(0, 200)
  for (let pos = 0; pos < Math.min(song.duration, song.notes.length > 200 ? 3000 : 30000); pos += 1000 / 85) {
    steps++
    const press = new Float32Array(128)
    for (const n of notes)
      if (n.start <= pos && pos < n.end + 68) {
        const end = plans[n.part === 'left' ? 0 : 1].releases[n.id] || n.end
        const value = playback ? travel(n.start, end, pos) : Number(pos < end)
        press[n.pitch] = Math.max(press[n.pitch], value)
      }
    const both = []
    const states = plans.map((p) => p.sample(pos, press, new Uint8Array(128)))
    coordinateHands(states[0], states[1])
    for (let h = 0; h < 2; h++) {
      const m = roll.hands.models[h],
        p = plans[h],
        current = states[h]
      m.apply(current)
      const joints = m.chains.map((c) => c.bones.map((b) => b.getWorldPosition(new T.Vector3())))
      const tips = joints.map((j) => j[3])
      both.push(tips)
      for (let f = 0; f < 5; f++) {
        if (last[h]) {
          const shift = tips[f].distanceTo(last[h][f])
          if (shift > 1) jerks.push([pos, p.side, f + 1, shift])
          maxMove = Math.max(maxMove, shift)
        }
        for (let j = f + 1; j < 5; j++) {
          const d = tips[f].distanceTo(tips[j]),
            dp = joints[f][1].distanceTo(joints[j][1]),
            dd = joints[f][2].distanceTo(joints[j][2])
          if (d < padRadius[f] + padRadius[j] - 0.04 || dp < 0.49 || dd < 0.48)
            collisions.push([pos, p.side, f + 1, j + 1, d, dp, dd])
        }
      }
      for (const n of notes)
        if (n.part === p.side && n.start <= pos && pos < n.end && !n.conflict) {
          if (pos >= p.releases[n.id]) {
            transferring++
            continue
          }
          const f = n.finger - 1,
            target = current.fingers[f],
            key = keys[n.pitch],
            height =
              padRadius[f] + (key.black ? BLACK_HEIGHT - 0.21 * press[n.pitch] : -0.28 * press[n.pitch]),
            d = tips[f].distanceTo(new T.Vector3(key.x, height, target.z))
          if (
            !target.fixed ||
            target.note?.id !== n.id ||
            tips[f].z < 0 ||
            tips[f].z > (key.black ? BLACK_DEPTH : WHITE_DEPTH)
          )
            outside.push([pos, p.side, f + 1, 'missing contact'])
          measured++
          if (d > 0.06) outside.push([pos, p.side, f + 1, d, n.pitch])
        }
    }
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 5; j++) {
        const d = both[0][i].distanceTo(both[1][j])
        if (d < padRadius[i] + padRadius[j] - 0.04) cross.push([pos, i + 1, j + 1, d])
      }
    last = both
  }
  return {
    stats: {
      measured,
      transferring,
      steps,
      outside: outside.length,
      collisions: collisions.length,
      jerks: jerks.length,
      cross: cross.length,
      maxMove,
    },
    outside,
    collisions,
    jerks,
    cross,
  }
}
// Additional cameras for rig inspection only. The lesson keeps its one
// fixed orthographic view. Draw the same skeleton at the same score time.
function profile(pos: number, index: number, side: number) {
  pose(pos, true, 1, false)
  const renderer = roll['renderer'],
    scene = roll.hands.scene
  const model = roll.hands.models[index]
  const wrist = model.wrist.getWorldPosition(new T.Vector3())
  const center = new T.Vector3(wrist.x, 1.3, wrist.z - 2.6)
  const camera = new T.OrthographicCamera(-6, 6, 3, -3, 0.01, 100)
  camera.position.copy(center).add(new T.Vector3(14 * side, side ? 4.7 : 23, side ? 6 : 0.001))
  camera.lookAt(center)
  const board = new T.Group()
  const geometry = new T.BoxGeometry(1, 1, 1)
  const dark = new T.MeshStandardMaterial({ color: 0x252326 })
  const light = new T.MeshStandardMaterial({ color: 0xe9e5d9 })
  for (const key of keys.slice(21, 109)) {
    const obj = new T.Mesh(geometry, key.black ? dark : light)
    const z = key.black ? BLACK_DEPTH : WHITE_DEPTH
    const depth = key.black ? 0.21 : 0.28
    const down = song.notes.some((n) => n.pitch === key.pitch && n.start <= pos && pos < n.end)
    obj.position.set(key.x, (key.black ? BLACK_HEIGHT : 0) - 0.5 - (down ? depth : 0), z * 0.5)
    obj.scale.set(key.w - 0.035, 1, z)
    board.add(obj)
  }
  scene.add(board)
  const other = roll.hands.models[1 - index]
  const show = other.root.visible
  other.root.visible = false
  renderer.setRenderTarget(null)
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight)
  renderer.setClearColor(0x2a292c, 1)
  renderer.clear()
  renderer.render(scene, camera)
  const out = renderer.domElement.toDataURL()
  other.root.visible = show
  scene.remove(board)
  geometry.dispose()
  light.dispose()
  dark.dispose()
  return out
}
// QA only. Apply captured FBX skin matrices to the shipped GLB with the
// lesson shader, without modifying, or distributing, the supplied clip.
function original(transforms: number[][], side: number) {
  const renderer = roll['renderer'],
    scene = roll.hands.scene
  const [l, r] = roll.hands.models
  l.root.visible = false
  r.root.visible = true
  r.root.updateMatrixWorld(true)
  const skeleton = r.mesh.skeleton
  const unit = 0.0235
  const invScale = new T.Matrix4().makeScale(1 / unit, 1 / unit, 1 / unit)
  for (let i = 0; i < transforms.length; i++) {
    const bone = skeleton.bones[i + 1]
    bone.matrixWorldAutoUpdate = false
    bone.matrixWorld
      .fromArray(transforms[i])
      .multiply(invScale)
      .multiply(skeleton.boneInverses[i + 1].clone().invert())
  }
  const cam = new T.OrthographicCamera(-4.75, 4.75, 4.75, -4.75, 0.01, 100)
  const center = new T.Vector3(-0.26, -0.46, -3.15)
  cam.position.copy(center).add(new T.Vector3(side < 0 ? -14 : -6, side < 0 ? -8 : 15, side < 0 ? 4 : -3))
  cam.up.set(0, 0, -1)
  cam.lookAt(center)
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight)
  renderer.setClearColor(0x261d1b, 1)
  renderer.clear()
  renderer.render(scene, cam)
  const out = renderer.domElement.toDataURL()
  for (const bone of skeleton.bones) bone.matrixWorldAutoUpdate = true
  return out
}
Object.assign(window, { load, pose, motion, profile, original })
