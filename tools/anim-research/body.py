import struct,sys
def body(p):
    d=open(p,'rb').read();h=struct.unpack('>I',d[:4])[0]+4;b=d[h:]
    le=b[0]==0x16
    return b,('<' if le else '>')
R='files/chars/droids/r2d2/animation/'
fs=['hover_r2d2/hover_dx11.an4','basic_r2d2/walk_dx11.an4','basic_r2d2/idle_dx11.an4','basic_r2d2/run_dx11.an4','activate_astromechdroid/deactivated_dx11.an4']
B=[body(R+f) for f in fs]
print('off  '+' | '.join(f.split('/')[1][:14].ljust(17) for f in fs))
for o in range(0,0xe8,4):
    print('%03x  '%o+' | '.join(('%08x %7s'%(struct.unpack(e+'I',b[o:o+4])[0], ('%.3f'%struct.unpack(e+'f',b[o:o+4])[0])[:7])) for b,e in B))
