// Measure the rendered GLB skeleton, independently of the IK solver.
// No browser or user profile is needed. The dev server has no listening socket.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import * as T from 'three'
import { performance } from 'node:perf_hooks'

const chosen = process.argv.slice(2).filter((x) => !x.startsWith('--'))
const names = chosen.length ? chosen : ['demo', 'poses', 'dense', 'mixed', 'transfer']
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
})
const { HandPlan, coordinateHands, padRadius, BLACK_HEIGHT, BLACK_DEPTH, WHITE_DEPTH } =
  await server.ssrLoadModule('/src/scene/plan.ts')
const { keys, travel } = await server.ssrLoadModule('/src/scene/geometry.ts')
const { Hands } = await server.ssrLoadModule('/src/scene/hands.ts')
const hands = new Hands()
await hands.load(new Uint8Array(readFileSync('src/scene/hand.glb')).buffer)
const V = () => new T.Vector3()
const deg = 180 / Math.PI
const hz = 85
const vec = (a, b) => a.clone().sub(b).normalize()
const percent = (values, p) => values[Math.max(0, Math.ceil(values.length * p) - 1)] ?? 0
const tiny = (v) => Math.round(v * 100000) / 100000
const limits = [0, 32, 24, 24, 37]
function probe(name, song) {
  const verbose = process.argv.includes('--details') && name !== 'private'
  const time = performance.now()
  const plans = ['left', 'right'].map((s) => new HandPlan(song, s))
  const planMs = performance.now() - time
  const down = new Float32Array(128),
    pending = new Uint8Array(128)
  const stats = {
    notes: song.notes.length,
    conflict: song.notes.filter((n) => n.conflict).length,
    planMs: tiny(planMs),
    frames: 0,
    measurements: 0,
    contacts: 0,
    attacks: 0,
    missed: 0,
    off: 0,
    shortened: 0,
    early: 0,
    excessiveSpread: 0,
    extendedMCP: 0,
    twisted: 0,
    reversed: 0,
    folded: 0,
    straight: 0,
    near: 0,
    across: 0,
    unstable: 0,
    jolts: 0,
    fastWrist: 0,
    snap: 0,
    buried: 0,
  }
  const bad = {},
    details = {},
    metrics = {}
  const causes = {},
    conditions = {}
  const detached = new Set()
  const add = (code, value) => {
    ;(metrics[code] ??= []).push(value)
  }
  const fail = (code, side, t, f, value = 0) => {
    stats[code]++
    if (verbose) {
      const bin = Math.floor(t / 250)
      const grouped = (causes[code] ??= {})
      grouped[bin] = (grouped[bin] ?? 0) + 1
    }
    if (verbose && (!bad[code] || bad[code].length < 8)) {
      ;(bad[code] ??= []).push([side, Math.round(t), f + 1, tiny(value)])
    }
  }
  const span = song.duration
  const edges = new Set(song.notes.flatMap((n) => [n.start, n.end]))
  for (const plan of plans)
    for (const part of plan.parts)
      for (const t of part) {
        assert(t.end > t.start && t.end <= t.note.end, 'Invalid release')
      }
  const p1 = [[], []],
    p2 = [[], []],
    prevLocal = [[], []],
    prevPalm = []
  const inverse = new T.Quaternion(),
    temp = V(),
    lateral = V()
  const world = plans.map(() => Array.from({ length: 5 }, () => Array.from({ length: 4 }, V)))
  let active = [],
    ii = 0
  function state(t, edge = false) {
    while (ii < song.notes.length && song.notes[ii].start <= t) active.push(song.notes[ii++])
    active = active.filter((n) => n.end + 70 >= t)
    down.fill(0)
    for (const n of active)
      down[n.pitch] = Math.max(
        down[n.pitch],
        travel(n.start, plans[n.part === 'left' ? 0 : 1].releases[n.id] || n.end, t)
      )
    coordinateHands(plans[0].sample(t, down, pending), plans[1].sample(t, down, pending))
    if (!edge) stats.frames++
    for (let i = 0; i < 2; i++) {
      const p = plans[i],
        m = hands.models[i],
        h = p.state
      m.apply(h)
      if (!h.visible) continue
      m.root.updateMatrixWorld(true)
      inverse.copy(m.wrist.quaternion).invert()
      for (let f = 0; f < 5; f++) {
        const row = world[i][f]
        for (let j = 0; j < 4; j++) {
          row[j].setFromMatrixPosition(m.chains[f].bones[j].matrixWorld)
          row[j].x *= p.sign
        }
      }
      if (edge) {
        for (const n of active) {
          if (n.part !== p.side || n.conflict || Math.abs(n.start - t) > 0.00011 || n.start > t) continue
          stats.attacks++
          const f = n.finger - 1,
            tip = world[i][f][3],
            key = keys[n.pitch]
          const y = padRadius[f] + (key.black ? BLACK_HEIGHT : 0) - down[n.pitch] * (key.black ? 0.21 : 0.28)
          const finger = h.fingers[f]
          if (
            !finger.fixed ||
            finger.note?.id !== n.id ||
            Math.hypot(tip.x * p.sign - key.x, tip.y - y, tip.z - finger.z) > 0.06 ||
            tip.z < 0 ||
            tip.z > (key.black ? BLACK_DEPTH : WHITE_DEPTH)
          )
            fail('missed', p.side, t, f)
        }
        continue
      }
      const wrist = new T.Vector3(h.x, h.y, h.z)
      const yaw = h.yaw * deg
      if (prevPalm[i]) {
        const v = wrist.distanceTo(prevPalm[i].wrist)
        add('wristStep', v)
        add('yawStep', Math.abs(yaw - prevPalm[i].yaw))
        if (v > 1) fail('fastWrist', p.side, t, -1, v)
      }
      prevPalm[i] = { wrist, yaw }
      const joint = world[i]
      for (let f = 0; f < 5; f++) {
        const [b, j, k, tip] = joint[f],
          finger = h.fingers[f],
          n = finger.note
        const local = tip.clone().sub(wrist).applyQuaternion(inverse)
        if (p1[i][f]) {
          const v = tip.distanceTo(p1[i][f])
          const relative = local.distanceTo(prevLocal[i][f])
          add('step', v)
          add('relativeStep', relative)
          if (relative > 0.72) fail('unstable', p.side, t, f, relative)
          if (p2[i][f]) {
            const a = temp.copy(tip).sub(p1[i][f]).sub(p1[i][f]).add(p2[i][f]).length()
            add('accel', a)
            if (a > 0.45) fail('jolts', p.side, t, f, a)
          }
        }
        p2[i][f] = p1[i][f]
        p1[i][f] = tip.clone()
        prevLocal[i][f] = local
        for (let g = f + 1; g < 5; g++) {
          const other = joint[g]
          const d = tip.distanceTo(other[3]) - padRadius[f] - padRadius[g]
          if (d < -0.04 || j.distanceTo(other[1]) < 0.49 || k.distanceTo(other[2]) < 0.48)
            fail('near', p.side, t, f, d)
        }
        if (!finger.fixed && tip.y < padRadius[f] - 0.06) {
          let on = false
          for (const held of active) {
            if (Math.abs(keys[held.pitch].x - tip.x * p.sign) <= 0.5 && down[held.pitch] > 0) on = true
          }
          if (!on) fail('buried', p.side, t, f, tip.y)
        }
        const u = vec(j, b).applyQuaternion(inverse),
          v = vec(k, j).applyQuaternion(inverse),
          w = vec(tip, k).applyQuaternion(inverse)
        const spread = Math.atan2(u.x, -u.z),
          mcp = -Math.asin(u.y) * deg
        const pip = u.angleTo(v) * deg,
          dip = v.angleTo(w) * deg
        if (!f) {
          add('thumbYaw', spread * deg)
          add('thumbMcp', pip)
          add('thumbIp', dip)
          continue
        }
        stats.measurements++
        lateral.set(Math.cos(spread), 0, Math.sin(spread))
        const skew = Math.max(Math.abs(v.dot(lateral)), Math.abs(w.dot(lateral)))
        const twist = Math.asin(Math.min(1, skew)) * deg
        add('spread', Math.abs(spread * deg))
        add('mcp', mcp)
        add('pip', pip)
        add('dip', dip)
        add('lateralBend', twist)
        if (Math.abs(spread * deg) > limits[f] + 0.1) fail('excessiveSpread', p.side, t, f, spread * deg)
        if (mcp < -11 || mcp > 81) fail('extendedMCP', p.side, t, f, mcp)
        if (twist > 7) fail('twisted', p.side, t, f, twist)
        if (pip > 95 || dip > 64) fail('folded', p.side, t, f, pip)
        if (temp.crossVectors(u, v).dot(lateral) > 0.0001 || temp.crossVectors(v, w).dot(lateral) > 0.0001)
          fail('reversed', p.side, t, f)
        if (pip < 7) fail('straight', p.side, t, f, pip)
      }
      for (const n of active) {
        if (n.part !== p.side || n.conflict || t >= n.end) continue
        const f = n.finger - 1,
          tip = joint[f][3],
          key = keys[n.pitch]
        if (!h.fingers[f].fixed || h.fingers[f].note?.id !== n.id) {
          detached.add(n.id)
          fail('early', p.side, t, f, n.end - t)
          add('earlyBy', n.end - t)
          continue
        }
        stats.contacts++
        const y = padRadius[f] + (key.black ? BLACK_HEIGHT : 0) - down[n.pitch] * (key.black ? 0.21 : 0.28)
        const error = Math.hypot(tip.x * p.sign - key.x, tip.y - y, tip.z - h.fingers[f].z)
        add('contactError', error)
        if (error > 0.06 || tip.z < 0 || tip.z > (key.black ? BLACK_DEPTH : WHITE_DEPTH))
          fail('off', p.side, t, f, error)
      }
    }
    if (!edge && plans.every((p) => p.state.visible)) {
      for (let a = 0; a < 5; a++)
        for (let b = 0; b < 5; b++) {
          const l = world[0][a][3],
            r = world[1][b][3]
          const d = Math.hypot(l.x + r.x, l.y - r.y, l.z - r.z) - padRadius[a] - padRadius[b]
          if (d < -0.04) {
            const which = plans.map((p) => (p.state.fingers.some((f) => f.active) ? 'on' : 'free')).join('/')
            const lh = plans[0].state,
              rh = plans[1].state,
              lf = lh.fingers[a],
              rf = rh.fingers[b]
            const cause = String(+lf.fixed) + String(+rf.fixed) + '/' + which
            add('palmGap', lh.x + rh.x)
            add('nearDepth', d)
            add('nearWeight', Math.min(lf.amount, rf.amount))
            add('facing', l.x + r.x)
            add('aim', Math.hypot(lf.x + rf.x, lf.z - rf.z, lf.y - rf.y))
            add(
              'poseError',
              Math.max(
                Math.hypot(lf.x - l.x, lf.y - l.y, lf.z - l.z),
                Math.hypot(rf.x - r.x, rf.y - r.y, rf.z - r.z)
              )
            )
            conditions[cause] = (conditions[cause] ?? 0) + 1
            fail('across', 'L' + (a + 1), t, b, d)
          }
        }
    }
  }
  for (let t = 0; t < span; t += 1000 / hz) state(t)
  ii = 0
  active = []
  for (const t of Array.from(edges).sort((a, b) => a - b)) {
    state(t - 0.0001, true)
    const saved = world.flat(2).map((p) => p.clone())
    state(t + 0.0001, true)
    const gap = Math.max(...world.flat(2).map((p, i) => p.distanceTo(saved[i])))
    add('boundary', gap)
    if (gap > 0.005) fail('snap', 'both', t, -1, gap)
  }
  for (const [key, values] of Object.entries(metrics)) {
    values.sort((a, b) => a - b)
    details[key] = [values[0], ...[0.05, 0.5, 0.95, 0.99, 1].map((p) => percent(values, p))].map(tiny)
  }
  stats.shortened = detached.size
  console.log(
    name,
    JSON.stringify(stats),
    JSON.stringify({
      error: details.contactError?.at(-1),
      jump: details.boundary?.at(-1),
      relative: details.relativeStep?.at(-1),
    })
  )
  if (verbose) console.log(JSON.stringify(bad))
  return { stats, details, bad, causes, conditions }
}
try {
  const result = {}
  for (const name of names) {
    if (!/^[a-z]+$/.test(name)) throw Error('Use a fixture name')
    const data = JSON.parse(readFileSync('.local/' + name + '.json'))
    const report = probe(name, data.song)
    if (name !== 'private') result[name] = report
    else writeFileSync('.local/private-stats.json', JSON.stringify(report, null, 2))
  }
  if (Object.keys(result).length) writeFileSync('.local/anatomy.json', JSON.stringify(result, null, 2))
  for (const [name, { stats: s, details: d }] of Object.entries(result)) {
    assert.equal(s.attacks, s.notes - s.conflict, name + ' missing attack')
    assert(s.contacts > 0 && s.attacks > 0)
    for (const k of [
      'missed',
      'off',
      'excessiveSpread',
      'extendedMCP',
      'twisted',
      'reversed',
      'folded',
      'straight',
      'near',
      'across',
      'unstable',
      'fastWrist',
      'snap',
      'buried',
    ])
      assert.equal(s[k], 0, name + ' ' + k)
    assert((d.earlyBy?.at(-1) ?? 0) <= 170, name + ' premature release')
    assert(s.early / (s.early + s.contacts) < 0.14, name + ' short contact time')
    assert(d.step.at(-1) < 1, name + ' excessive speed')
  }
} finally {
  hands.dispose()
  await server.close()
}
