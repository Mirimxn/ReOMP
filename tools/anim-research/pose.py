import json,subprocess,sys,numpy as np
from scipy.spatial.transform import Rotation as Rot
from anie_sample import A
def bones(ghg):
    js=subprocess.run(['node','-e','''const M=require("/home/claude/reomp/tools/minifig-viewer/model.js");const fs=require("fs");
const u8=new Uint8Array(fs.readFileSync(process.argv[1]));const m=M.parseModel(u8.buffer.slice(u8.byteOffset,u8.byteOffset+u8.length));
console.log(JSON.stringify(m.bones.map(b=>({n:b.name,p:b.parent,w:[...b.world]}))));''',ghg],capture_output=True,text=True).stdout
    return json.loads(js)
def pose(B,vals,order='XYZ',zflip=False):
    """world positions of bones for one frame; vals = per-bone [tx,ty,tz,rx,ry,rz]"""
    W=[None]*len(B)
    for i,b in enumerate(B):
        t=np.array(vals[i*6:i*6+3]);r=np.array(vals[i*6+3:i*6+6])
        if zflip: t[2]=-t[2]
        L=np.eye(4);L[:3,:3]=Rot.from_euler(order,r).as_matrix().T;L[3,:3]=t   # row-vector convention
        W[i]=L if b['p']<0 else L@W[b['p']]
    return W
