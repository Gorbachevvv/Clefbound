// Offline conversion of the supplied MAOTESTE model. Never follow embedded paths.
import { TextureLoader, Texture, Vector3 } from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
const folder = process.argv[2] || '.local/hand-reference'
TextureLoader.prototype.load = () => new Texture()
const data = readFileSync(join(folder, 'source', 'MAOTESTE.fbx'))
const scene = new FBXLoader().parse(new Uint8Array(data).buffer, '')
const mesh = scene.getObjectByName('MAO_LP3')
if (!mesh?.isSkinnedMesh || mesh.skeleton.bones.length !== 26) throw Error('Incorrect hand rig')
const attr = Object.fromEntries(
  Object.entries(mesh.geometry.attributes).map(([k, a]) => [k, Array.from(a.array)])
)
// FBXLoader gives the GPU the four strongest influences. Read the original
// Maya clusters instead. This particular ASCII FBX has unique bind points.
const controls = data
  .toString('utf8')
  .match(/Vertices:\s*\*3378\s*\{\s*a:\s*([^}]+)/)[1]
  .split(',')
  .map(Math.fround)
const points = new Map()
for (let i = 0; i < controls.length; i += 3) points.set(controls.slice(i, i + 3).join(), i / 3)
if (points.size !== 1126) throw Error('Missing or ambiguous source control points')
const weights = Array.from(points, () => [])
mesh.geometry.FBX_Deformer.rawBones.forEach((b, j) => {
  b.indices.forEach((id, k) => {
    if (b.weights[k] > 0) weights[id].push([j, b.weights[k]])
  })
})
attr.skinIndex = []
attr.skinWeight = []
for (let i = 0; i < attr.position.length; i += 3) {
  const index = points.get(attr.position.slice(i, i + 3).join())
  const influences = weights[index].toSorted((a, b) => b[1] - a[1])
  if (!influences.length || influences.length > 5) throw Error('Unexpected skin weights')
  for (let k = 0; k < 8; k++) {
    attr.skinIndex.push(influences[k]?.[0] ?? 0)
    attr.skinWeight.push(influences[k]?.[1] ?? 0)
  }
}
console.log(
  'Recovered all influences on',
  weights.filter((a) => a.length === 5).length,
  'five-weight control points'
)
const bones = mesh.skeleton.boneInverses.map((m) =>
  new Vector3().setFromMatrixPosition(m.clone().invert()).toArray()
)
mkdirSync('.local', { recursive: true })
writeFileSync('.local/hand-bind.json', JSON.stringify({ attr, bones }))
mkdirSync('src/scene/skin', { recursive: true })
for (const name of ['albedo.jpg', 'AO.jpg', 'normal.png', 'roughness.jpg'])
  copyFileSync(join(folder, 'textures', 'lambert1_' + name), join('src/scene/skin', name))
