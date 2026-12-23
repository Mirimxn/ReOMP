# Writes a TT .DAT archive (version -13 index, as the game's CP_*.DAT) with raw (unpacked) entries.
import struct,hashlib,sys
def fnv64(p):
    h=0xcbf29ce484222325
    for c in p.upper().encode(): h=((h^c)*0x100000001b3)&0xffffffffffffffff
    return h
def build(files, root=''):
    # files: [(game path with '/', bytes)]
    norm=[(p.replace('/','\\').lower(),b) for p,b in files]
    order=sorted(norm,key=lambda x:fnv64(x[0]))        # entries in hash order
    idx={p:i for i,(p,_) in enumerate(order)}
    # data: 8-byte locator header, then each entry aligned to 16
    # each entry stored as the game's archives store files: 32 KB chunks with a DFLT header; a chunk whose packed
    # and plain sizes are equal is kept as it is (no compression)
    def chunked(b):
        out=bytearray()
        for i in range(0,len(b),32768):
            c=b[i:i+32768]; out+=b'DFLT'+struct.pack('<ii',len(c),len(c))+c
        return bytes(out)
    stored=[chunked(b) for _,b in order]
    data=bytearray(b'\0'*16); offs=[]
    for st in stored:
        while len(data)%16: data.append(0)
        offs.append(len(data)); data+=st
    # name tree
    names=bytearray(); nodes=[(0xffffffff,0,0,0,0)]; folder={'':0}
    def nameoff(s):
        o=len(names); names.extend(s.encode()+b'\0\0'); return o
    for p,_ in norm:
        parts=p.split('\\'); par=0; acc=''
        for k,part in enumerate(parts):
            acc=(acc+'\\'+part) if acc else part
            if k<len(parts)-1:
                if acc not in folder:
                    folder[acc]=len(nodes); nodes.append((nameoff(part),par,0,0,0))
                par=folder[acc]
            else:
                i=len(nodes); nodes.append((nameoff(part),par,idx[p],0,i))
    while len(names)%4: names.append(0)
    h=bytearray()
    h+=b'.CC40TAD'+struct.pack('>i',-13)+struct.pack('>I',2)+struct.pack('>I',len(order))+struct.pack('>I',len(nodes))+struct.pack('>I',len(names))
    h+=names+struct.pack('>I',0x10000)
    for n in nodes: h+=struct.pack('>IHHHH',*n)
    h+=struct.pack('>i',-13)+struct.pack('>I',len(order))
    for (p,b),o,st in zip(order,offs,stored): h+=struct.pack('>IIII',0x03000000|((o>>32)&0xffffff),o&0xffffffff,len(st),len(b))
    for p,_ in order: h+=struct.pack('>Q',fnv64(p))
    # trailer, as in CP_*.DAT: zeros, root path, then count-prefixed blocks
    h+=b'\0'*8+root.encode()+b'\0'+b'\0'*20
    plain=[hashlib.md5(b).digest() for _,b in order]; packed=[hashlib.md5(st).digest() for st in stored]
    for blk in (b''.join(plain), b''.join(packed), b'\3'*len(order), b''.join(struct.pack('>I',len(st)) for st in stored)):
        h+=struct.pack('>I',len(order))+blk+(b'\0'*4)
    h=h[:-4]
    index=struct.pack('>I',len(h))+h        # first u32: index length (BE), like 0x790 in CP_1STPARTYPURCHASE
    while len(data)%256: data.append(0)
    io=len(data); data+=index
    loc=((io//256)-1)^0xffffffff if io>=256 else io
    struct.pack_into('<II',data,0,loc,len(index))
    return bytes(data)
if __name__=='__main__':
    out=sys.argv[1]; pairs=sys.argv[2:]
    files=[(pairs[i],open(pairs[i+1],'rb').read()) for i in range(0,len(pairs),2)]
    open(out,'wb').write(build(files))
