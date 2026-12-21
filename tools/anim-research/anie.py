import struct,sys
def load(p):
    d=open(p,'rb').read();h=struct.unpack('>I',d[:4])[0]+4;b=d[h:]
    e='<' if b[0]==0x16 else '>'
    a=b[0xe0:]
    return b,a,e
R='files/chars/droids/r2d2/animation/'
for f in sys.argv[1:]:
    b,a,e=load(R+f)
    u16=lambda o:struct.unpack(e+'H',a[o:o+2])[0];u32=lambda o:struct.unpack(e+'I',a[o:o+4])[0];f32=lambda o:struct.unpack(e+'f',a[o:o+4])[0]
    offs=[u32(o) for o in range(0x24,0x50,4)]
    print(f, 'len',len(a),'u16@4',u16(4),u16(6),'u32@8',u32(8),'@c',u16(0xc),hex(u16(0xe)),'@10',a[0x10:0x14].hex(),'@14',a[0x14:0x18].hex(),'@18',u32(0x18),'f',round(f32(0x1c),4),f32(0x20),'offs',[hex(x) for x in offs])
