#!/bin/bash
# fn.sh <va-inside-function> <outfile> : disassemble the whole function (bounds from .pdata) with string names
E="/mnt/user-data/uploads/LEGO Star Wars - The Skywalker Saga/LEGOSTARWARSSKYWALKERSAGA_DX11.exe"
read B EN < <(python3 - "$1" <<'PY'
import sys,struct
E="/mnt/user-data/uploads/LEGO Star Wars - The Skywalker Saga/LEGOSTARWARSSKYWALKERSAGA_DX11.exe"
d=open(E,'rb').read();po=0x059f8400;n=0x00264234//12;va=int(sys.argv[1],16)-0x140000000
lo,hi=0,n-1
while lo<=hi:
    m=(lo+hi)//2;b,e,u=struct.unpack_from('<III',d,po+12*m)
    if va<b:hi=m-1
    elif va>=e:lo=m+1
    else:print(hex(b+0x140000000),hex(e+0x140000000));break
PY
)
objdump -d -M intel --no-show-raw-insn --start-address=$B --stop-address=$EN "$E" | tail -n +7 > $2
python3 - $2 <<'PY'
import sys,re
E="/mnt/user-data/uploads/LEGO Star Wars - The Skywalker Saga/LEGOSTARWARSSKYWALKERSAGA_DX11.exe"
d=open(E,'rb').read()
def s_at(va):
    if 0x1438da000<=va<0x1438da000+0x01943914: o=va-0x1438da000+0x38d9200
    else: return None
    e=d.find(b'\0',o);s=d[o:e]
    return s.decode('latin1') if 0<len(s)<80 and all(32<=c<127 for c in s) else None
L=open(sys.argv[1]).read().split('\n');out=[]
for l in L:
    m=re.search(r'# 0x([0-9a-f]+)',l)
    if m:
        s=s_at(int(m.group(1),16))
        if s:l+='   "'+s+'"'
    out.append(l)
open(sys.argv[1],'w').write('\n'.join(out))
PY
echo "$B-$EN $(wc -l < $2) lines"
