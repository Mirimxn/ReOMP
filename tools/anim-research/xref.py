import sys,struct
E="/mnt/user-data/uploads/LEGO Star Wars - The Skywalker Saga/LEGOSTARWARSSKYWALKERSAGA_DX11.exe"
d=open(E,'rb').read()
T0,TV,TL=0x400,0x140001000,0x038d8c96
targets={int(x,16) for x in sys.argv[1:]}
t=d[T0:T0+TL]
import re
# lea r64,[rip+disp32]: REX(48|4c) 8d modrm(00 reg 101)
for m in re.finditer(rb'[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d]',t):
    p=m.start();disp=struct.unpack_from('<i',t,p+3)[0];va=TV+p+7+disp
    if va in targets:print(hex(TV+p),'->',hex(va))
