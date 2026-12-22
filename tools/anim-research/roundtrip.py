import sys,glob,math
sys.path.insert(0,'/home/claude/reomp/tools/blender-anim');import io_lswtss_anim as T
files=sorted(glob.glob('mfiles/**/*.an4',recursive=True))+['files/chars/droids/r2d2/animation/basic_r2d2/walk_dx11.an4','files/chars/droids/r2d2/animation/basic_r2d2/celebrate_dx11.an4']
for f in files:
    d=open(f,'rb').read();A=T.Animation(d)
    S=[A.values(k) for k in range(A.keys)]
    S6=[[v[:6] for v in row] for row in S]
    blk=T.encode_block(S6,A);out=T.replace_block(d,blk,A.nodes);B=T.Animation(out)
    et=er=0;worst=None
    rng={}
    for k in range(A.keys):
        a=A.values(k);b=B.values(k)
        for n in range(A.nodes):
            for c in range(6):
                x,y=a[n][c],b[n][c]
                if x is None and y is None:continue
                if (x is None)!=(y is None):et=float('inf');continue
                if c<3:et=max(et,abs(x-y))
                else:
                    dd=abs(x-y)
                    if dd>er:er=dd;worst=(n,c,k,x,y)
    print('%-30s keys %3d  size %6d -> %6d  max err: move %.5f  rotate %.4f rad (%.2f deg)'%(f.split('/')[-1],A.keys,len(d),len(out),et,er,math.degrees(er)),worst if er>0.02 else '')
