# ANI-E (.an4) decoder and sampler for LEGO Star Wars: The Skywalker Saga.
# Based on the ANI-D layout and sampler documented by TTGames-Workshop (Loomirr and contributors):
# https://github.com/Loomirr/TTGames-Workshop
import struct,math,sys
def load(p):
    d=open(p,'rb').read();h=struct.unpack('>I',d[:4])[0]+4;b=d[h:]
    e='<' if b[0]==0x16 else '>';return b[0xe0:],e
class A:
    def __init__(s,p,mode='u8'):
        a,e=load(p);s.a,s.e,s.mode=a,e,mode
        g=lambda f,o:struct.unpack_from(e+f,a,o)
        s.nodes,s.keys,s.stride,_,s.curves,_=g('6H',4);s.flags=a[19];s.frames=g('H',22)[0]
        s.minimum,s.scale=g('2f',28);s.offs=g('9I',36);s.ratio,s.first=g('2f',72)
        s.types=g('%dH'%(s.nodes*s.curves),s.offs[2]);s.nf=a[s.offs[4]:s.offs[4]+s.nodes]
        sc=s.offs[0];kc=0;s.desc=[]
        for n in range(s.nodes):
            for c in range(s.curves):
                t=s.types[n*s.curves+c];k=t&0x7fff;act=bool(s.nf[n]&(2 if c<3 else 1))
                d=dict(kind=k,step=bool(t&0x8000),act=act)
                if act and k in(6,7):
                    d['ko']=kc;d['scale'],d['min']=g('2f',sc);kc+=4 if k==6 else 8;sc+=8
                s.desc.append(d)
        assert kc==s.stride,(kc,s.stride)
    def w(s,at):return struct.unpack_from(s.e+'I',s.a,at)[0]
    def sample(s,key):
        whole=int(key);q,grp=whole%4,whole//4;out=[]
        for d in s.desc:
            k=d['kind']
            if not d['act'] or k==14:v=0.0
            elif k==15:v=1.0
            elif k>=16:v=k*s.scale+s.minimum
            else:
                cur=s.offs[3]+grp*s.stride+d['ko'];w0=s.w(cur);w1=s.w(cur+s.stride)
                if s.mode=='u8':
                    v0,v1=w0&255,w1&255;t=[((w0>>(8+i*6))&63)/63 for i in range(4)]
                else:
                    v0,v1=w0&0xffff,w1&0xffff;t=[((w0>>(16+i*4))&15)/15 for i in range(4)]
                v=(v0+(v1-v0)*t[q])*d['scale']+d['min']
            out.append(v)
        return out
if __name__=='__main__':
    p=sys.argv[1];mode=sys.argv[2]
    s=A(p,mode);print('keys',s.keys,'frames',s.frames,'ratio',s.ratio,'first',s.first,'flags',hex(s.flags))
    names='Character Body LegR FootR LegPegR LegR_Extend LegL FootL LegPegL LegL_Extend LegC FootC Panel Neck Head Attached'.split()
    S=[s.sample(k) for k in range(s.keys)]
    for i,d in enumerate(s.desc):
        if d['act'] and d['kind'] in(6,7):
            vals=[S[k][i] for k in range(s.keys)]
            jumps=max(abs(vals[k+1]-vals[k]) for k in range(len(vals)-1));rng=max(vals)-min(vals)
            print('%-12s c%d'%(names[i//6],i%6),' '.join('%6.3f'%v for v in vals[::3]),'| range %.3f maxjump %.3f'%(rng,jumps))
