"""Retarget the user's MAOTESTE FBX to a piano-specific GLB.
Run node scripts/hand-source.mjs <extracted-folder> first.
Source materials remain separate so Vite can deduplicate and preload them.
"""
from pathlib import Path
import numpy as np
import struct
import json

ROOT=Path(__file__).resolve().parents[1]
from scipy.spatial.transform import Rotation
UNIT=.0235
data=json.loads((ROOT/'.local/hand-bind.json').read_text())
a=data['attr']
# The ONLY transform of the surface is this one similarity transform:
# turn the hand palm down, set a common scale and put the origin in the wrist.
R=Rotation.from_euler('x',-.105).as_matrix()@np.array([[-1,0,0],[0,0,-1],[0,-1,0]])
scale=.338
offset=np.array([0.,-.48,.84])
def convert(x):
    return np.array(x).reshape(-1,3)@R.T*scale+offset

verts=convert(a['position'])
N=np.array(a['normal']).reshape(-1,3)@R.T
N/=np.linalg.norm(N,axis=1,keepdims=True)
uv=np.array(a['uv']).reshape(-1,2)
joints=np.array(a['skinIndex']).reshape(-1,8)+1
weights=np.array(a['skinWeight']).reshape(-1,8)
weights/=weights.sum(axis=1,keepdims=True)
joints[weights<1.e-10]=0
faces=np.arange(len(verts)).reshape(-1,3)
# Retain the carpus and the four metacarpals. The extra virtual root
# and five non-deforming pad markers provide targets for the IK solver.
names=['Wrist','Forearm','Carpus']+['']*24
parents=[-1,0,0]+[0]*24
positions=[np.zeros(3),*convert(data['bones'])]
spec={'unit':UNIT,'base':[],'length':[],'yaw':[],'bend':[],'radii':[],
      'thumbFrame':[]}
def normalized(v):
    return v/np.linalg.norm(v)
for f,first in enumerate([23,19,14,9,4]):
    if f:
        names[first-1]='Meta'+str(f+1)
        parents[first-1]=2
    for j in range(4):
        names[first+j]='F'+str(f+1)+'_'+str(j) if j<3 else 'End'+str(f+1)
        parents[first+j]=2 if j==0 and f==0 else first+j-1
    # The provided end marker is close to the tip surface. A separate
    # contact centre accounts for pad thickness without moving that marker.
    radius=[.343,.283,.292,.277,.239][f]
    end=positions[first+3]
    distal=normalized(end-positions[first+2])
    pad=end-distal*(radius-.45*scale)
    positions.append(pad)
    parents.append(first+2)
    names.append('F'+str(f+1)+'_3')
    points=positions[first:first+3]+[pad]
    v=np.diff(points,axis=0)
    lengths=np.linalg.norm(v,axis=1)
    spec['base'].append(points[0].tolist())
    spec['length'].append(lengths.tolist())
    spec['yaw'].append(np.arctan2(v[:,0],-v[:,2]).tolist())
    spec['bend'].append((-np.arcsin(v[:,1]/lengths)).tolist())
    spec['radii'].append([radius])
    if not f:
        for delta in v:
            u=normalized(delta)
            lateral=normalized(np.cross(u,R@np.array([.61,-.75,-.24])))
            basis=np.column_stack([lateral,np.cross(lateral,u),-u])
            spec['thumbFrame'].append(Rotation.from_matrix(basis).as_quat().tolist())
positions=np.array(positions)
(ROOT/'src/scene/hand-spec.json').write_text(json.dumps(spec,indent=2)+'\n')
print(np.array(spec['base']).round(2),np.array(spec['length']).round(2))
# glTF 2.0, single skinned primitive. Blend the base of the palm with a
# separate forearm joint, not with the phalanges of the thumb.
doc={'asset':{'version':'2.0','generator':'Clefbound · scripts/hand.py'},'scene':0,'scenes':[{'nodes':[0,len(names)]}],'nodes':[],'accessors':[],'bufferViews':[]}
buf=bytearray()
def add(data,ty,component=5126,bounds=False):
    dtype={5126:'<f4',5123:'<u2',5125:'<u4',5121:'u1'}[component]
    data=np.ascontiguousarray(data,dtype=dtype)
    buf.extend(b'\x00'*(-len(buf)%4))
    view={'buffer':0,'byteOffset':len(buf),'byteLength':data.nbytes}
    if ty!='MAT4': view['target']=34963 if ty=='SCALAR' else 34962
    buf.extend(data.tobytes())
    doc['bufferViews'].append(view)
    a={'bufferView':len(doc['bufferViews'])-1,'componentType':component,'count':len(data),'type':ty}
    if bounds:a.update(min=data.min(axis=0).tolist(),max=data.max(axis=0).tolist())
    doc['accessors'].append(a)
    return len(doc['accessors'])-1
for i,name in enumerate(names):
    node={'name':name,'translation':((positions[i]-positions[max(parents[i],0)])*UNIT).tolist()}
    children=[j for j,k in enumerate(parents) if k==i]
    if children:node['children']=children
    doc['nodes'].append(node)
doc['nodes'].append({'name':'HandSkin','mesh':0,'skin':0})
ibm=np.tile(np.eye(4),(len(names),1,1))
ibm[:,3,0:3]=-positions*UNIT
doc['skins']=[{'joints':list(range(len(names))),'skeleton':0,'inverseBindMatrices':add(ibm,'MAT4')}]
attrib={'POSITION':add(verts*UNIT,'VEC3',bounds=True),'NORMAL':add(N,'VEC3'),'TEXCOORD_0':add(uv,'VEC2')}
for i in range(2):
    attrib[f'JOINTS_{i}']=add(joints[:,4*i:4*i+4],'VEC4',5121)
    attrib[f'WEIGHTS_{i}']=add(weights[:,4*i:4*i+4],'VEC4')
doc['meshes']=[{'name':'PianoHand','primitives':[{'attributes':attrib,'indices':add(faces.ravel(),'SCALAR',5125)}]}]
doc['buffers']=[{'byteLength':len(buf)}]
def chunk(kind,b,fill):
    b=b+fill*(-len(b)%4)
    return struct.pack('<I4s',len(b),kind)+b
body=chunk(b'JSON',json.dumps(doc,separators=(',',':')).encode(),b' ')+chunk(b'BIN\x00',buf,b'\x00')
path=ROOT/'src/scene/hand.glb'
path.write_bytes(struct.pack('<4sII',b'glTF',2,len(body)+12)+body)
print(path,len(verts),'vertices',len(faces),'triangles',len(names),'joints')
