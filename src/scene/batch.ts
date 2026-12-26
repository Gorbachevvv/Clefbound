import * as T from 'three'

export type RGB = readonly [number, number, number]
export function rgb(hex: string): RGB {
  const c = new T.Color(hex).convertLinearToSRGB()
  return [c.r, c.g, c.b]
}
export class Batch {
  private capacity = 2048
  private geometry = new T.InstancedBufferGeometry()
  private screen = new T.Vector2()
  private material = new T.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: T.BackSide,
    uniforms: { screen: { value: this.screen } },
    vertexShader: `
    uniform vec2 screen;
    attribute vec4 bounds;
    attribute vec4 fill;
    attribute vec4 effect;
    varying vec2 local;
    varying vec2 halfExtent;
    varying vec4 color;
    varying vec4 params;
    void main(){
      halfExtent=bounds.zw*.5;
      local=position.xy*(bounds.zw+2.);
      vec2 xy=bounds.xy+halfExtent+local;
      color=fill;params=effect;
      gl_Position=vec4((xy/screen*2.-1.)*vec2(1.,-1.),0.,1.);
    }`,
    fragmentShader: `
    varying vec2 local;
    varying vec2 halfExtent;
    varying vec4 color;
    varying vec4 params;
    void main(){
      float r=min(params.x,min(halfExtent.x,halfExtent.y));
      vec2 q=abs(local)-halfExtent+r;
      float sd=length(max(q,0.))+min(max(q.x,q.y),0.)-r;
      float aa=max(.28,fwidth(sd)*.54);
      float alpha=1.-smoothstep(-aa,aa,sd);
      float line=params.y;
      if(line>0.)alpha*=smoothstep(-aa-line,aa-line,sd);
      if(alpha<.001)discard;
      vec3 tint=color.rgb;
      float y=.5+.5*local.y/halfExtent.y;
      if(params.z==1.){ // ivory key surface
        tint*=.984+.028*y-.065*exp(-y*26.);
        tint+=.019*exp(-abs(sd+1.6));
      }else if(params.z==2.){ // ebony bevel
        float side=pow(abs(local.x/halfExtent.x),5.);
        tint+=.067*(1.-side)+.049*(1.-y);
        tint-=.075*smoothstep(.945,.965,y);
        tint+=.078*exp(-abs(local.y-halfExtent.y+halfExtent.y*.11));
      }else if(params.z==3.){ // matte note edge
        tint+=.035*exp(-abs(sd+1.1));
        tint*=1.-.048*(1.-y);
      }
      gl_FragColor=vec4(tint,alpha*color.a);
    }`,
  })
  private mesh = new T.Mesh(this.geometry, this.material)
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera()
  private attrs: T.InstancedBufferAttribute[] = []
  private count = 0
  constructor() {
    const quad = new T.PlaneGeometry(1, 1)
    this.geometry.index = quad.index
    this.geometry.setAttribute('position', quad.getAttribute('position'))
    this.allocate()
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }
  private allocate() {
    const names = ['bounds', 'fill', 'effect']
    if (this.attrs.length) this.geometry.dispose()
    this.attrs = names.map((name, i) => {
      const data = new Float32Array(this.capacity * 4)
      if (this.attrs[i]) data.set(this.attrs[i].array)
      const att = new T.InstancedBufferAttribute(data, 4).setUsage(T.DynamicDrawUsage)
      this.geometry.setAttribute(name, att)
      return att
    })
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, r = 0, opacity = 1, stroke = 0, style = 0) {
    if (w <= 0 || h <= 0 || opacity <= 0) return
    if (this.count === this.capacity) {
      this.capacity *= 2
      this.allocate()
    }
    const i = this.count++
    this.attrs[0].setXYZW(i, x, y, w, h)
    this.attrs[1].setXYZW(i, c[0], c[1], c[2], opacity)
    this.attrs[2].setXYZW(i, r, stroke, style, 0)
  }
  draw(renderer: T.WebGLRenderer, w: number, h: number) {
    this.screen.set(w, h)
    for (const a of this.attrs) {
      a.clearUpdateRanges()
      a.addUpdateRange(0, this.count * 4)
      a.needsUpdate = true
    }
    this.geometry.instanceCount = this.count
    renderer.render(this.scene, this.camera)
    this.count = 0
  }
  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
