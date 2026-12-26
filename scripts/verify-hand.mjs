// Check the converted asset against the supplied Take 001. FBX poses
// are used only here. They are never substituted for MIDI-driven motion.
import * as T from 'three'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { join } from 'node:path'
T.TextureLoader.prototype.load = () => new T.Texture()
const folder = process.argv[2] || '.local/hand-reference'
const bytes = readFileSync(join(folder, 'source', 'MAOTESTE.fbx'))
const scene = new FBXLoader().parse(new Uint8Array(bytes).buffer, '')
const mesh = scene.getObjectByName('MAO_LP3')
const source = JSON.parse(readFileSync('.local/hand-bind.json')).attr
// FBX cluster weights are relative. glTF requires each row to sum to 1.
for (let i = 0; i < source.skinWeight.length; i += 8) {
  const sum = source.skinWeight.slice(i, i + 8).reduce((a, b) => a + b)
  for (let k = 0; k < 8; k++) source.skinWeight[i + k] /= sum
}
const loader = new T.AnimationMixer(scene)
const clip = scene.animations[0]
loader.clipAction(clip).setLoop(T.LoopOnce, 1).play()
const buf = readFileSync('src/scene/hand.glb')
const len = buf.readUInt32LE(12)
const doc = JSON.parse(buf.subarray(20, 20 + len))
function attr(key) {
  const a = doc.accessors[doc.meshes[0].primitives[0].attributes[key]],
    view = doc.bufferViews[a.bufferView]
  const ArrayType = a.componentType === 5121 ? Uint8Array : Float32Array
  return new ArrayType(
    buf.buffer,
    buf.byteOffset + 28 + len + view.byteOffset,
    view.byteLength / ArrayType.BYTES_PER_ELEMENT
  )
}
const P = attr('POSITION'),
  U = attr('TEXCOORD_0')
const W = [attr('WEIGHTS_0'), attr('WEIGHTS_1')],
  J = [attr('JOINTS_0'), attr('JOINTS_1')]
const xform = new T.Matrix4()
  .makeRotationX(-0.105)
  .multiply(new T.Matrix4().set(-1, 0, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 0, 1))
xform.scale(new T.Vector3().setScalar(0.338)).setPosition(0, -0.48, 0.84)
const inv = xform.clone().invert(),
  unit = 0.0235
const vs = () => new T.Vector3(),
  v = vs(),
  p = vs(),
  q = vs(),
  a = vs(),
  b = vs()
let maxPositionMm = 0,
  maxWeightError = 0,
  maxAnimationMm = 0,
  maxUVError = 0
for (let i = 0; i < P.length / 3; i++) {
  p.fromArray(source.position, 3 * i).applyMatrix4(xform)
  q.fromArray(P, 3 * i).multiplyScalar(1 / unit)
  maxPositionMm = Math.max(maxPositionMm, p.distanceTo(q) * 23.5)
  for (let k = 0; k < 8; k++) {
    const index = 4 * i + (k % 4)
    const weight = W[k >> 2][index]
    if (weight) assert.equal(J[k >> 2][index], source.skinIndex[i * 8 + k] + 1)
    maxWeightError = Math.max(maxWeightError, Math.abs(weight - source.skinWeight[i * 8 + k]))
  }
}
for (let i = 0; i < U.length; i++) maxUVError = Math.max(maxUVError, Math.abs(U[i] - source.uv[i]))
const previews = []
for (let frame = 0; frame < 111; frame++) {
  loader.setTime(frame / 24)
  scene.updateMatrixWorld(true)
  const src = mesh.skeleton.bones.map((bone, i) =>
    new T.Matrix4()
      .makeScale(0.1, 0.1, 0.1)
      .multiply(bone.matrixWorld)
      .multiply(mesh.skeleton.boneInverses[i])
  )
  const dst = src.map((m) => xform.clone().multiply(m).multiply(inv))
  if (frame % 6 === 0) previews.push(dst.map((m) => m.toArray()))
  for (let i = 0; i < P.length / 3; i++) {
    a.setScalar(0)
    b.setScalar(0)
    p.fromArray(source.position, 3 * i)
    q.fromArray(P, 3 * i).multiplyScalar(1 / unit)
    for (let k = 0; k < 5; k++) {
      const index = 4 * i + (k % 4),
        w = W[k >> 2][index]
      if (!w) continue
      a.addScaledVector(
        v.copy(p).applyMatrix4(src[source.skinIndex[8 * i + k]]),
        source.skinWeight[8 * i + k]
      )
      b.addScaledVector(v.copy(q).applyMatrix4(dst[J[k >> 2][index] - 1]), w)
    }
    maxAnimationMm = Math.max(maxAnimationMm, a.applyMatrix4(xform).distanceTo(b) * 23.5)
  }
}
const textureBytesIdentical = ['albedo.jpg', 'normal.png', 'AO.jpg', 'roughness.jpg'].every((n) =>
  readFileSync('src/scene/skin/' + n).equals(readFileSync(join(folder, 'textures', 'lambert1_' + n)))
)
const report = {
  triangles: P.length / 9,
  bones: mesh.skeleton.bones.length,
  frameCount: 111,
  maxPositionMm,
  maxWeightError,
  maxUVError,
  maxAnimationMm,
  textureBytesIdentical,
}
console.log(report)
assert(
  maxPositionMm < 0.0001 &&
    maxAnimationMm < 0.001 &&
    maxWeightError < 0.000001 &&
    maxUVError === 0 &&
    textureBytesIdentical
)
writeFileSync('.local/hand-verified.json', JSON.stringify(report, null, 2))
writeFileSync('.local/take.json', JSON.stringify(previews))
