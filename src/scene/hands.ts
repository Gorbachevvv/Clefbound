import { t } from '../i18n.svelte'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import handURL from './hand.glb?url'
import albedoURL from './skin/albedo.jpg'
import normalURL from './skin/normal.png'
import aoURL from './skin/AO.jpg'
import roughnessURL from './skin/roughness.jpg'
import type { HandState } from './plan'
import type { Projection } from './geometry'

import { clamp } from './geometry'
import spec from './hand-spec.json'
import {
  bases,
  Basis,
  curlFor,
  flexRatio,
  minCurl,
  MCPLow,
  MCPHigh,
  maxIn,
  maxOut,
  point,
  UNIT,
} from './physiology'

const PI2 = Math.PI / 2
const tmp = point(),
  axis = new T.Vector3(),
  pole = new T.Vector3(),
  hinge = new T.Vector3(),
  dir = new T.Vector3(),
  up = new T.Vector3()
const rotation = new T.Matrix4(),
  euler = new T.Euler(0, 0, 0, 'YXZ')
const parentQ = new T.Quaternion(),
  frameQ = new T.Quaternion(),
  skinQ = new T.Quaternion()
type Chain = { bones: T.Bone[]; bindInverse: T.Quaternion[] }

// In a long finger, only the base joint can fan sideways. The two
// interphalangeal joints share the *rotated* hinge axis, even at full
// abduction. Keeping the entire frame (including roll) also fixes nail
// orientation. No bone position or scale changes while the player moves.
function solve(chain: Chain, h: HandState, basis: Basis, f: number) {
  const target = h.fingers[f],
    base = bases[f]
  basis.relative(h, target.x, target.y, target.z, tmp)
  axis.set(tmp.x - base[0], tmp.y - base[1], tmp.z - base[2])
  const distance = Math.max(1e-8, axis.length())
  axis.multiplyScalar(1 / distance)
  let q = curlFor(f, distance)
  const offset = curlFor(f, distance, true)
  let spread = 0,
    angle = -offset
  if (f === 0) {
    // Thumb opposition sweeps under the fingers. The thumbnail turns to
    // the outside, the soft ulnar edge contacts the key. Its two folds
    // stay on one side of the plane through the saddle and the target.
    const tuck = clamp((axis.x + 0.52) * 1.13, 0, 1)
    pole.set(-0.9, 0.43 - 0.18 * tuck, 0.11 + 0.25 * tuck)
    pole.addScaledVector(axis, -pole.dot(axis)).normalize()
    hinge.crossVectors(axis, pole).normalize()
  } else {
    spread = clamp(Math.atan2(axis.x, -axis.z), -maxIn[f], maxOut[f])
    const wish = Math.asin(clamp(-axis.y, -1, 1)) - offset
    angle = clamp(wish, MCPLow, MCPHigh)
    if (!target.fixed && wish < MCPLow) {
      // When the palm lowers or rolls for an octave, relax the spare
      // fingers forward instead of driving their tips through the keys.
      const room = q - minCurl[f]
      q -= Math.min(room, (MCPLow - wish) * 1.64)
    }
  }
  parentQ.identity()
  for (let j = 0; j < 3; j++) {
    if (f === 0) {
      dir.copy(axis).multiplyScalar(Math.cos(angle)).addScaledVector(pole, -Math.sin(angle))
      up.crossVectors(hinge, dir)
      rotation.makeBasis(hinge, up, dir.negate())
      frameQ.setFromRotationMatrix(rotation)
    } else {
      frameQ.setFromEuler(euler.set(-angle, -spread, 0, 'YXZ'))
    }
    skinQ.multiplyQuaternions(frameQ, chain.bindInverse[j])
    chain.bones[j].quaternion.copy(parentQ).invert().multiply(skinQ)
    parentQ.copy(skinQ)
    angle += j === 0 ? q : flexRatio[f] * q
  }
}

class Hand {
  readonly wrist: T.Bone
  readonly chains: Chain[] = []
  readonly mesh: T.SkinnedMesh
  readonly forearm?: T.Bone
  private basis = new Basis()
  constructor(
    readonly root: T.Object3D,
    sign: number,
    skin: T.Material
  ) {
    root.scale.set(sign / UNIT, 1 / UNIT, 1 / UNIT)
    this.wrist = root.getObjectByName('Wrist') as T.Bone
    this.forearm = root.getObjectByName('Forearm') as T.Bone | undefined
    this.mesh = root.getObjectByProperty('isSkinnedMesh', true) as T.SkinnedMesh
    this.mesh.material = skin
    this.mesh.frustumCulled = false
    for (let f = 0; f < 5; f++) {
      const bones = Array.from(
        { length: 4 },
        (_, j) => root.getObjectByName('F' + (f + 1) + '_' + j) as T.Bone
      )
      const bindInverse = spec.yaw[f].map((yaw, j) =>
        (f === 0
          ? new T.Quaternion().fromArray(spec.thumbFrame[j])
          : new T.Quaternion().setFromEuler(euler.set(-spec.bend[f][j], -yaw, 0, 'YXZ'))
        ).invert()
      )
      this.chains.push({ bones, bindInverse })
    }
  }
  apply(h: HandState) {
    this.root.visible = h.visible
    if (!h.visible) return
    this.wrist.position.set(h.x * UNIT, h.y * UNIT, h.z * UNIT)
    this.wrist.quaternion.setFromEuler(euler.set(h.pitch, h.yaw, h.roll, 'YXZ'))
    if (this.forearm)
      this.forearm.quaternion.setFromEuler(euler.set(-0.8 * h.pitch, -0.28 * h.yaw, -0.06 * h.roll, 'YXZ'))
    this.basis.set(h)
    for (let f = 0; f < 5; f++) solve(this.chains[f], h, this.basis, f)
  }
}

export class Hands {
  readonly scene = new T.Scene()
  readonly camera = new T.OrthographicCamera(0, 52, 0, -10, 0.1, 80)
  private rt = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: true,
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    samples: 4,
  })
  private skin = new T.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1.11,
    metalness: 0,
    normalScale: new T.Vector2(0.9, 0.9),
    aoMapIntensity: 0.91,
  })
  readonly models: Hand[] = []
  private overlay = new T.Scene()
  private ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private quad: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>
  private disposed = false
  constructor() {
    // The source mesh has five weights at some vertices. GLTFLoader
    // normalises WEIGHTS_0 to one. Restore its original share and blend
    // the fifth joint for positions and normals on the GPU.
    this.skin.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute vec4 joints_1;\nattribute vec4 weights_1;\n' +
        shader.vertexShader
          .replace(
            '#include <skinbase_vertex>',
            `#include <skinbase_vertex>
          mat4 fifth = getBoneMatrix(joints_1.x);
          mat4 exact = (1.-weights_1.x)*(skinWeight.x*boneMatX+skinWeight.y*boneMatY+
            skinWeight.z*boneMatZ+skinWeight.w*boneMatW)+weights_1.x*fifth;
          mat4 posed = bindMatrixInverse*exact*bindMatrix;`
          )
          .replace('#include <skinnormal_vertex>', 'objectNormal=mat3(posed)*objectNormal;')
          .replace('#include <skinning_vertex>', 'transformed=(posed*vec4(transformed,1.)).xyz;')
    }
    const main = new T.DirectionalLight(0xfff2ee, 2.15)
    main.position.set(-6.4, 5.8, -4.8)
    const rim = new T.DirectionalLight(0xf3ebff, 1.43)
    rim.position.set(5, 0.42, -4.1)
    const bounce = new T.DirectionalLight(0xffbb95, 0.52)
    bounce.position.set(-0.3, 0.61, 4.55)
    this.scene.add(new T.HemisphereLight(0xffece9, 0x8c5455, 0.96), main, rim, bounce)
    this.camera.rotation.x = -PI2
    this.quad = new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        transparent: true,
        uniforms: {
          image: { value: this.rt.texture },
          zImage: { value: this.rt.depthTexture },
          texel: { value: new T.Vector2() },
          opacity: { value: 0.65 },
          shadows: { value: 1 },
        },
        vertexShader: `
       varying vec2 coord;
       void main(){coord=uv; gl_Position=vec4(position.xy,0.,1.);}
      `,
        fragmentShader: `
       varying vec2 coord;
       uniform sampler2D image;
       uniform sampler2D zImage;
       uniform vec2 texel;
       uniform float opacity;
       uniform float shadows;
       void main(){
         vec4 hand=texture2D(image,coord);
         float shade=0.;
         float occlusion=0.;
         if(shadows>.5){
           // Orthographic depth in key widths. Sample two concentric
           // footprints to separate the knuckles and the thumb web.
           // Occlusion belongs to the visible surface, not the alpha layer.
           float h=25.9-texture2D(zImage,coord).r*79.9;
           vec2 center=coord+texel*vec2(-.084,.109);
           for(int i=0;i<12;i++){
             float a=float(i)*2.399963;
             vec2 v=vec2(cos(a),sin(a));
             vec2 at=center+v*texel*(.043+.185*float(i)/11.);
             float sampleH=25.9-texture2D(zImage,at).r*79.9;
             shade+=smoothstep(-.4,.15,sampleH)*(.47+.53*(1.-smoothstep(.85,3.8,sampleH)));
             if(hand.a>.01){
               float radius=.086+.392*float(i)/11.;
               float dz=(texture2D(zImage,coord).r-texture2D(zImage,coord+v*texel*radius).r)*79.9;
               occlusion+=smoothstep(.03,.52,dz)*(1.-smoothstep(1.8,3.5,dz));
             }
           }
           hand.rgb*=1.-vec3(.47,.67,.73)*occlusion/12.;
           hand.rgb+=hand.a*vec3(.019,.009,.006)*smoothstep(1.2,3.3,h);
         }
         float alpha=hand.a*opacity;
         float shadow=shade/12.*.40*opacity*(1.-alpha);
         float total=alpha+shadow;
         if(total<.001)discard;
         gl_FragColor=vec4((hand.rgb*opacity+vec3(.023,.013,.008)*shadow)/total,total);
         #include <colorspace_fragment>
       }`,
      })
    )
    this.quad.frustumCulled = false
    this.overlay.add(this.quad)
  }
  async load(bytes?: ArrayBuffer) {
    const loader = new GLTFLoader()
    const images = new T.TextureLoader()
    const [gltf, maps] = await Promise.all([
      bytes ? loader.parseAsync(bytes, '') : loader.loadAsync(handURL),
      bytes
        ? []
        : Promise.all([albedoURL, normalURL, aoURL, roughnessURL].map((url) => images.loadAsync(url))),
    ])
    if (maps.length) {
      if (this.disposed) for (const map of maps) map.dispose()
      else {
        const [map, normalMap, aoMap, roughnessMap] = maps
        map.colorSpace = T.SRGBColorSpace
        Object.assign(this.skin, { map, normalMap, aoMap, roughnessMap })
      }
    }
    const mesh = gltf.scene.getObjectByProperty('isSkinnedMesh', true) as T.SkinnedMesh
    if (!mesh.geometry.getAttribute('weights_1') || !mesh.geometry.getAttribute('joints_1'))
      throw new Error(t('assetError'))
    const base = mesh.material as T.Material
    const mirrored = clone(gltf.scene)
    base.dispose()
    if (this.disposed) {
      mesh.geometry.dispose()
      return
    }
    const left = new Hand(mirrored, -1, this.skin),
      right = new Hand(gltf.scene, 1, this.skin)
    this.models.push(left, right)
    this.scene.add(left.root, right.root)
  }
  resize(p: Projection, dpr: number) {
    this.camera.position.set(p.first, 26, 0)
    this.camera.right = p.count
    this.camera.bottom = -p.depth
    this.camera.updateProjectionMatrix()
    this.rt.setSize(Math.max(1, Math.round(p.width * dpr)), Math.max(1, Math.round(p.board * dpr)))
    this.quad.material.uniforms.texel.value.set(1 / p.count, 1 / p.depth)
  }
  draw(
    renderer: T.WebGLRenderer,
    p: Projection,
    left: HandState,
    right: HandState,
    opacity: number,
    effects: boolean
  ) {
    if (!this.models.length) return
    this.models[0].apply(left)
    this.models[1].apply(right)
    renderer.setRenderTarget(this.rt)
    renderer.setClearColor(0, 0)
    renderer.clear()
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(null)
    renderer.setViewport(0, 0, p.width, p.board)
    this.quad.material.uniforms.opacity.value = opacity
    this.quad.material.uniforms.shadows.value = effects ? 1 : 0
    renderer.render(this.overlay, this.ortho)
    renderer.setViewport(0, 0, p.width, p.height)
  }
  dispose() {
    this.disposed = true
    this.rt.dispose()
    this.models[0]?.mesh.geometry.dispose()
    for (const map of [this.skin.map, this.skin.normalMap, this.skin.aoMap, this.skin.roughnessMap])
      map?.dispose()
    this.skin.dispose()
    this.quad.geometry.dispose()
    this.quad.material.dispose()
  }
}
