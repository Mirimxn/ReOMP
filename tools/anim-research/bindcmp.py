import json,subprocess,math,sys
import numpy as np
from anie_sample import A
js=subprocess.run(['node','-e','''
const M=require("/home/claude/reomp/tools/minifig-viewer/model.js");const fs=require("fs");
const u8=new Uint8Array(fs.readFileSync(process.argv[1]));const m=M.parseModel(u8.buffer.slice(u8.byteOffset,u8.byteOffset+u8.length));
console.log(JSON.stringify(m.bones.map(b=>({n:b.name,p:b.parent,w:[...b.world]}))));''',sys.argv[1]],capture_output=True,text=True).stdout
B=json.loads(js)
W=[np.array(b['w']).reshape(4,4) for b in B]
def local(i):
    p=B[i]['p'];return W[i] if p<0 else W[i]@np.linalg.inv(W[p])
def euler(R,order):
    # R is row-vector rotation (v' = v R); use column form Rc=R.T
    from scipy.spatial.transform import Rotation as Rot
    return Rot.from_matrix(R.T).as_euler(order)
s=A(sys.argv[2],'u8');P=s.sample(0)
names=[b['n'] for b in B]
for i in range(len(B)):
    L=local(i);t=L[3,:3];R=L[:3,:3]
    dec=P[i*6:i*6+6]
    ang={o:euler(R,o) for o in ['xyz','XYZ','zyx','ZYX']}
    print('%-17s bind t %s | dec t %s | dec r %s | bind xyz %s ZYX %s'%(names[i],np.round(t,3),np.round(dec[:3],3),np.round(dec[3:],3),np.round(ang['xyz'],3),np.round(ang['ZYX'][::-1],3)))
