import json,sys,numpy as np,matplotlib
matplotlib.use('Agg');import matplotlib.pyplot as plt
from pose import bones,pose
from anie_sample import A
B=bones('skel/chars/super_character/super_astromech/super_astromech_dx11.ghg');N=[b['n'] for b in B]
BW=[np.array(b['w']).reshape(4,4) for b in B]
P=json.load(open('r2mesh.json'))
def bone_of(p):
    v=np.array(p['pos']).reshape(-1,3);cx=v[:,0].mean();m=p['mesh']
    if m.startswith('Leg_'):return 'LegR' if cx<0 else 'LegL'
    if m.startswith('Foot_'):return 'FootR' if cx<0 else 'FootL'
    return {'Hatch_Mesh':'Panel','MiddleLeg_Mesh':'LegC','Top_B_Mesh':'Head','Body_Mesh':'Body'}.get(m)
pieces=[(N.index(bone_of(p)),np.array(p['pos']).reshape(-1,3),np.array(p['idx']).reshape(-1,3)) for p in P if bone_of(p)]
def draw(ax,W,view,title):
    for bi,v,tri in pieces:
        M=np.linalg.inv(BW[bi])@W[bi]
        vv=np.c_[v,np.ones(len(v))]@M
        X,Y=(vv[:,2],vv[:,1]) if view=='side' else (vv[:,0],vv[:,1])
        ax.triplot(X,Y,tri,lw=0.15,color='C%d'%(bi%10))
    ax.set_aspect('equal');ax.set_xlim(-0.3,0.3);ax.set_ylim(-0.05,0.45);ax.set_title(title,fontsize=8);ax.axis('off')
anims=sys.argv[1:]
fig,axs=plt.subplots(len(anims),5,figsize=(15,3.2*len(anims)))
axs=np.atleast_2d(axs)
for r,an in enumerate(anims):
    s=A('files/chars/droids/r2d2/animation/'+an,'u8')
    ks=np.linspace(0,s.keys-1,4).astype(int)
    draw(axs[r,0],BW,'side','%s rest (side)'%an.split('/')[-1])
    for c,k in enumerate(ks):
        draw(axs[r,c+1],pose(B,s.sample(k)),'side','key %d/%d'%(k,s.keys-1))
plt.tight_layout();plt.savefig('r2_test.png',dpi=90)
