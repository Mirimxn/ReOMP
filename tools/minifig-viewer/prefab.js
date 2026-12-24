// Reader and editor for baked character prefabs (.prefab_baked) and their roster preview scenes (.scene_baked).
// Port of tools/character-maker-prototype/reader (schema.py, objtree.py, dec2.py, deps.py, tints.py, make_ct212p.py).
const PF=(()=>{
const TE=new TextEncoder();
const enc=(s)=>TE.encode(s);
const latin=(u,a,b)=>{let s='';for(let i=a;i<b;i++)s+=String.fromCharCode(u[i]);return s;};
const dv=(d)=>new DataView(d.buffer,d.byteOffset,d.byteLength);
function find(d,pat,start){if(typeof pat=='string')pat=enc(pat);const f=pat[0],n=d.length-pat.length;let i=start||0;
  while(i<=n){i=d.indexOf(f,i);if(i<0||i>n)return -1;let k=1;while(k<pat.length&&d[i+k]===pat[k])k++;if(k===pat.length)return i;i++;}return -1;}
function findAll(d,pat,start,end){const out=[];let o=(start||0)-1;while((o=find(d,pat,o+1))>=0&&(end==null||o<end))out.push(o);return out;}
function cat(parts){let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let q=0;for(const p of parts){o.set(p,q);q+=p.length;}return o;}
const u32le=(v)=>{const b=new Uint8Array(4);dv(b).setUint32(0,v>>>0,true);return b;};
const u32be=(v)=>{const b=new Uint8Array(4);dv(b).setUint32(0,v>>>0,false);return b;};
function rand16(){const b=new Uint8Array(16);crypto.getRandomValues(b);return b;}
const eq=(a,b)=>a.length==b.length&&a.every((v,i)=>v===b[i]);

class R{constructor(d,p){this.d=d;this.v=dv(d);this.p=p||0;}
  u8(){return this.d[this.p++];} u16(){const v=this.v.getUint16(this.p,true);this.p+=2;return v;}
  u32(){const v=this.v.getUint32(this.p,true);this.p+=4;return v;} i32(){const v=this.v.getInt32(this.p,true);this.p+=4;return v;}
  f32(){const v=this.v.getFloat32(this.p,true);this.p+=4;return v;}
  str(){const n=this.u32();let e=this.p+n;const s0=this.p;this.p=e;while(e>s0&&this.d[e-1]===0)e--;return latin(this.d,s0,e);}
  rec(){const o=this.p;const sz=this.u32();const nm=this.str();return [nm,this.p,o+sz];}}
function findRec(d,name,start){const o=find(d,cat([u32le(name.length+1),enc(name+'\0')]),start||0);return o<0?-1:o-4;}

// ---------- schema: TypeList and ClassList
function Schema(d){const S={types:[],classes:[]};
  let o=findRec(d,'TypeList');if(o<0)throw new Error('not a baked prefab (no TypeList)');
  let r=new R(d,o);let [nm,p,e]=r.rec();r.p=p;let count=r.u32();
  for(let i=0;i<count;i++){const [n2,p2,e2]=r.rec();const tn=r.str();const size=r.i32();S.types.push([tn,size]);r.p=e2;}
  o=findRec(d,'ClassList',e);r=new R(d,o);[nm,p,e]=r.rec();r.p=p;count=r.u32();
  for(let i=0;i<count;i++){const [n2,p2,e2]=r.rec();const cname=r.str();const cls={name:cname,fields:[],version:null};
    while(r.p<e2){const [fn,p3,e3]=r.rec();
      if(fn=='Version')cls.version=r.f32();
      else if(fn=='Types'){r.u8();const nf=r.u32();
        for(let k=0;k<nf;k++){const t=r.u32(),n=r.str();const v=[r.i32(),r.i32(),r.i32(),r.i32(),r.i32()];
          cls.fields.push({type:t,name:n,ref:v[0],a:v[1],flags:v[2]>>>0,b:v[3],c:v[4]});}}
      r.p=e3;}
    S.classes.push(cls);r.p=e2;}
  S.end=e;return S;}

// ---------- object table: every MOBJ in pre-order with its owning entity path
function objtable(d,S){const v=dv(d);const ol=find(d,'OLST\0')-8;const olsz=v.getUint32(ol,true);
  const root=find(d,'MOBJ\0',ol)-8;const objs=[[root,-1,v.getUint32(root,true)]];
  const M=enc('\x05\x00\x00\x00MOBJ\x00');let k=ol;const lim=ol+olsz;
  while((k=find(d,M,k+1))>=0&&k<lim){const st=k-9;if(st<ol||d[st]!==1)continue;if(st+5===root)continue;
    objs.push([st+5,v.getUint32(st+1,true),v.getUint32(st+5,true)]);}
  const out=[],stack=[];
  objs.forEach(([o,ci,sz],i)=>{while(stack.length&&!(stack[stack.length-1][0]<o&&o<stack[stack.length-1][1]))stack.pop();
    const cname=ci<0?'ROOT':(S.classes[ci]||{name:'?'}).name;let ename=null;
    if(cname=='apiEntity'){const r=new R(d,o+13);r.u32();r.u8();r.p+=16;r.p+=2;ename=r.str();}
    const path=stack.map(x=>x[2]).filter(Boolean).join('/');
    out.push({i,o,end:o+sz,ci,class:cname,entity:ename,path});stack.push([o,o+sz,ename]);});
  return {O:out,olo:ol,olsz,tail:ol+olsz};}

// ---------- field decoder (dec2.py)
const FIXED={Char:1,UChar:1,Short:2,Int:4,Int64:8,Float:4,Half:2,HalfVec3:6,Vec3:12,Vec4:16,Colour3:12,Colour4:16,Colour32:4,NuQuat:16,NuGuid:16,Mtx:64,Ptr:8,NuTransform:48,NuHSpecial:16};
class Dec{constructor(d,S){this.d=d;this.S=S||Schema(d);this.NT=this.S.types.length;this.bad=0;this.why=null;this.trace=null;this._flat={};this._comp={};this._root={};}
  flat(ci){if(this._flat[ci])return this._flat[ci];let out=[];
    for(const f of this.S.classes[ci].fields){if((f.flags&0xC0000000)>>>0==0xC0000000&&f.ref==0)out=out.concat(this.flat(f.type));else out.push(f);}
    return this._flat[ci]=out;}
  isComp(ci,depth=0){if(!(ci>=0&&ci<this.S.classes.length)||depth>30)return false;if(depth==0&&ci in this._comp)return this._comp[ci];
    const nm=this.S.classes[ci].name;let r=false;
    if(nm=='apiComponent'||nm=='apiEntity')r=true;
    else for(const f of this.S.classes[ci].fields){if((f.flags&0xC0000000)>>>0==0xC0000000&&f.ref==0){r=this.isComp(f.type,depth+1);break;}}
    if(depth==0)this._comp[ci]=r;return r;}
  root(ci,depth=0){if(ci in this._root)return this._root[ci];let r=this.S.classes[ci].name;
    for(const f of this.S.classes[ci].fields){if((f.flags&0xC0000000)>>>0==0xC0000000&&f.ref==0&&depth<30){r=this.root(f.type,depth+1);break;}}
    return this._root[ci]=r;}
  kind(f){const fl=f.flags,t=f.type,C=this.S.classes;
    if(fl&0x80000000){
      if(fl&0x10000000){if(t>=0&&t<C.length&&this.root(t)=='AnimNode')return 'noderef';return 'link';}
      if(!(t>=0&&t<C.length))return 'type';
      if(f.ref==-1||this.isComp(t))return 'link';
      const cn=C[t].name;if((cn.includes('Handle')&&cn.startsWith('nttResource'))||cn.includes('ResourceHandle'))return 'handle';
      return 'struct';}
    if(t<this.NT)return 'type';return 'struct';}
  field(r,f,depth){const k=f._k||(f._k=this.kind(f));
    if(f.c==0){const n=r.u32();if(n>100000)throw new Error('list '+f.name+' count '+n);for(let i=0;i<n;i++)this.one(r,f,k,depth);}
    else this.one(r,f,k,depth);}
  one(r,f,k,depth){if(this.trace)this.trace.push([f.name,k,r.p]);
    if(k=='link')return;
    if(k=='noderef'){r.p+=16;const n=r.u32();r.p+=n;r.p+=8;return;}
    if(k=='handle'){r.u32();const h=r.u8();if(h){r.p+=16;const n=r.u32();r.p+=n;}return;}
    if(k=='struct'){for(const g of this.flat(f.type))this.field(r,g,depth+1);return;}
    const tn=this.S.types[f.type][0];
    if(tn in FIXED){r.p+=FIXED[tn];return;}
    if(tn=='String'||tn=='Data'){const n=r.u32();r.p+=n;return;}
    if(tn=='ClassObject'||tn=='ClassObjectRef'){if(r.u8()==0)return;const ci=r.u32();this.mobj(r,ci,depth+1);return;}
    if(f.type==23){r.u32();const h=r.u8();if(h){r.p+=16;const n=r.u32();r.p+=n;}return;}
    throw new Error('type '+f.type+' '+tn+' in '+f.name);}
  mobj(r,ci,depth=0){const o=r.p;if(this.trace)this.trace.push(['{','mobj',o]);const sz=r.u32();const nm=r.str();if(nm!='MOBJ')throw new Error('expected MOBJ');const end=o+sz;
    try{r.u32();for(const f of this.flat(ci)){this.field(r,f,depth);if(r.p>end)throw new Error('overran in field '+f.name);}
      if(r.p!=end)throw new Error('consumed '+(r.p-o)+' of '+sz);}
    catch(e){this.bad++;if(!this.why)this.why=this.S.classes[ci].name+': '+e.message;}
    r.p=end;if(this.trace)this.trace.push(['}','mobj',o]);}
  traceOf(x){this.trace=[];this.bad=0;this.mobj(new R(this.d,x.o),dv(this.d).getUint32(x.o-4,true));const t=this.trace;this.trace=null;return t;}}

// ---------- header dependency list (deps.py)
function Deps(d){const v=dv(d);const D={};const n=v.getUint16(20,false);D.base=22+n+16;
  [D.one,D.two,D.nfiles,D.nnodes,D.bloblen]=[0,1,2,3,4].map(i=>v.getUint32(D.base+4*i,false));
  D.blob_at=D.base+20;D.blob=d.slice(D.blob_at,D.blob_at+D.bloblen);D.nodes_at=D.blob_at+D.bloblen;D.nodes=[];
  for(let i=0;i<D.nnodes;i++){const q=D.nodes_at+i*12;D.nodes.push([v.getUint16(q,false),v.getUint16(q+2,false),v.getInt32(q+4,false),v.getUint16(q+8,false),v.getUint16(q+10,false)]);}
  const p=D.nodes_at+12*D.nnodes;D.pre=d.slice(p,p+12);D.nrec=v.getUint32(p+8,false);D.rec_at=p+12;D.recs=[];
  for(let i=0;i<D.nrec;i++)D.recs.push(d.slice(D.rec_at+64*i,D.rec_at+64*i+64));
  D.after=D.rec_at+64*D.nrec;D.hdr_end=v.getUint32(0,false)+4;
  D.name=(i)=>{const off=D.nodes[i][2];if(off<0)return '';const e=D.blob.indexOf(0,off);return latin(D.blob,off,e);};
  D.path=(i)=>{const parts=[],seen=new Set();while(i&&!seen.has(i)){seen.add(i);parts.push(D.name(i));i=D.nodes[i][3];}return parts.reverse().join('/');};
  D.recNode=(k)=>dv(D.recs[k]).getUint32(4,false);
  return D;}
// the folder a model's header looks in for its .pc_shaders and .nxg_textures (its dependency tree: chars/items for a
// blaster). The game loads the companions from there whatever folder the model itself is in, so a model must sit there
// the object names of a model file (its string table: default_string, then the meshes and locators)
function gscNodeNames(d){const t=find(d,enc('LBTN'));if(t<0)return [];const n=(d[t+8]<<24|d[t+9]<<16|d[t+10]<<8|d[t+11])>>>0;
  if(n<=0||t+12+n>d.length)return [];return latin(d,t+12,t+12+n).split('\0').filter(x=>x&&x!=='default_string');}
// the object name a render reads after its model handle: 02, u32 0, u32 length, the name
function nodeNameAt(d,h){const e=h+handleLen(d,h);if(e+9>d.length||d[e]!==2||d[e+1]|d[e+2]|d[e+3]|d[e+4])return null;
  const n=(d[e+5]|d[e+6]<<8|d[e+7]<<16|d[e+8]<<24)>>>0;if(!n||n>256||e+9+n>d.length)return null;
  return {pos:e+5,len:4+n,name:latin(d,e+9,e+9+n).replace(/\0+$/,'')};}
// a model's object name shortened in place in its name table (the rest padded with zeros, so the other names keep their place)
function renameNode(d,from,to){if(to.length>from.length)throw new Error('the new name must not be longer');const t=find(d,enc('LBTN'));if(t<0)return d;
  const n=(d[t+8]<<24|d[t+9]<<16|d[t+10]<<8|d[t+11])>>>0;const out=d.slice();const at=find(out,enc('\0'+from+'\0'),t+11);
  if(at<0||at>t+12+n)return d;
  // only the table's last name: the zeros would read as extra empty names, which must not come before other names
  for(let i=at+1+from.length+1;i<t+12+n;i++)if(out[i])throw new Error('its object '+from+' is not the last name of the model, so it can\'t be shortened to fit the scene');
  for(let i=0;i<from.length;i++)out[at+1+i]=i<to.length?to.charCodeAt(i):0;return out;}
function companionDir(d){try{const D=Deps(d);for(let k=0;k<D.nrec;k++){const p=D.path(D.recNode(k));
  if(/\.(nxg_textures|pc_shaders)$/i.test(p)&&p.includes('/'))return p.slice(0,p.lastIndexOf('/')+1).toUpperCase();}}catch(e){}return null;}
function addDependencies(d,entries){const D=Deps(d);let blob=[...D.blob];const nodes=D.nodes.map(n=>n.slice());let nfiles=D.nfiles;const recs=D.recs.slice();
  const nameAt=(off)=>{let e=off;while(blob[e]!==0)e++;return String.fromCharCode(...blob.slice(off,e));};
  const child=(par,name)=>{for(let i=1;i<nodes.length;i++){const n=nodes[i];if(n[3]==par&&n[2]>=0&&nameAt(n[2])==name)return i;}return null;};
  for(const [path,rec] of entries){let par=0;const parts=path.split('/');
    parts.forEach((part,k)=>{let c=child(par,part);
      if(c==null){const isFile=k==parts.length-1;const off=blob.length;blob.push(...enc(part),0,0);
        c=nodes.length;nodes.push([0,nodes[par][0],off,par,isFile?nfiles:0]);nodes[par][0]=c;if(isFile)nfiles++;}
      par=c;});
    const r=rec.slice();dv(r).setUint32(4,par,false);recs.push(r);}
  const head=new Uint8Array(20);const hv=dv(head);[D.one,D.two,nfiles,nodes.length,blob.length].forEach((x,i)=>hv.setUint32(4*i,x,false));
  const nb=new Uint8Array(12*nodes.length);const nv=dv(nb);
  nodes.forEach((n,i)=>{nv.setUint16(i*12,n[0],false);nv.setUint16(i*12+2,n[1],false);nv.setInt32(i*12+4,n[2],false);nv.setUint16(i*12+8,n[3],false);nv.setUint16(i*12+10,n[4],false);});
  const out=cat([d.slice(0,D.base),head,new Uint8Array(blob),nb,D.pre.slice(0,8),u32be(recs.length),...recs,d.slice(D.after,D.hdr_end)]);
  dv(out).setUint32(0,out.length-4,false);
  return cat([out,d.slice(D.hdr_end)]);}
// the in-place load list of a changed scene (see apply): renamed records keep their ids, so the new files and every
// handle naming them take those ids (idMap for the files). Files with no record to take over (a second file for one
// record, a map where the scene had none) get a duplicate record of the list (the scene lists some files twice).
function renameInPlace(d,ip,log){const hx=(b)=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
  const D=Deps(d);let blob=[...D.blob];const nodes=D.nodes.map(n=>n.slice());let nfiles=D.nfiles;const recs=D.recs.map(r=>r.slice());
  const nameAt=(off)=>{let e=off;while(blob[e]!==0)e++;return String.fromCharCode(...blob.slice(off,e));};
  const child=(par,name)=>{for(let i=1;i<nodes.length;i++){const n=nodes[i];if(n[3]==par&&n[2]>=0&&nameAt(n[2]).toLowerCase()==name.toLowerCase())return i;}return null;};
  const folderNode=(parts)=>{let par=0;for(const part of parts){let c=child(par,part);
      if(c==null){const off=blob.length;blob.push(...enc(part),0,0);c=nodes.length;nodes.push([0,nodes[par][0],off,par,0]);nodes[par][0]=c;}par=c;}return par;};
  // the leaf node for a path: renamed in place when only renamed records use it and the folder is the same
  // same size (a patched scene): the old leaf's name is overwritten, padded with zeros; nothing is added
  const sameLeaf=(path,oldNode)=>{const parts=path.split('/');const leaf=parts.pop();const n=nodes[oldNode];
    const oldName=nameAt(n[2]);if(leaf.length>oldName.length)return 'its name is longer than '+oldName;
    let par=n[3];for(let i=parts.length-1;i>=0;i--){if(!par||nameAt(nodes[par][2]).toLowerCase()!==parts[i].toLowerCase())return 'it is in another folder than '+oldName;par=nodes[par][3];}
    const b=enc(leaf);for(let i=0;i<oldName.length;i++)blob[n[2]+i]=i<b.length?b[i]:0;return null;};
  const leafFor=(path,oldNode,only)=>{const parts=path.split('/');const leaf=parts.pop();const par=folderNode(parts);
    const have=child(par,leaf);if(have!=null)return have;
    if(oldNode!=null&&only&&nodes[oldNode][3]==par){const off=blob.length;blob.push(...enc(leaf),0,0);nodes[oldNode][2]=off;return oldNode;}
    const off=blob.length;blob.push(...enc(leaf),0,0);const c=nodes.length;nodes.push([0,nodes[par][0],off,par,nfiles++]);nodes[par][0]=c;return c;};
  const idMap={};const unplaced=[];const swapIds=[];
  const pathOf=(k)=>{const parts=[];let i=dv(recs[k]).getUint32(4,false);const seen=new Set();while(i&&!seen.has(i)){seen.add(i);parts.push(nameAt(nodes[i][2]));i=nodes[i][3];}return parts.reverse().join('/').toLowerCase();};
  const firstOf=new Map();const dups=[];for(let k=0;k<recs.length;k++){const p=pathOf(k);if(firstOf.has(p))dups.push(k);else firstOf.set(p,k);}
  for(const r of ip.renames.values()){const ks=[];for(let k=0;k<recs.length;k++)if(pathOf(k)===r.op.toLowerCase())ks.push(k);
    if(!ks.length){ip.extra.push([r.np,r.nid]);continue;}
    const oldNode=dv(recs[ks[0]]).getUint32(4,false);const users=recs.filter(x=>dv(x).getUint32(4,false)==oldNode).length;
    if(ip.sameSize){const why=sameLeaf(r.np,oldNode);if(why){unplaced.push(r.np);log.push(r.np+': '+why);continue;}
      idMap[hx(r.nid)]=recs[ks[0]].slice(28,44);swapIds.push([r.nid,recs[ks[0]].slice(28,44)]);log.push(r.op+' → '+r.np+' (its record, renamed in place)');continue;}
    const leaf=leafFor(r.np,oldNode,users==ks.length);const oid=recs[ks[0]].slice(28,44);
    for(const k of ks)dv(recs[k]).setUint32(4,leaf,false);
    idMap[hx(r.nid)]=oid;swapIds.push([r.nid,oid]);log.push(r.op+' → '+r.np+' (its record, id kept)');}
  const free=dups.filter(k=>dv(recs[k]).getUint32(0,false)===0x24);   // spare texture records
  const seenNew=new Set();
  for(const [np,nid] of ip.extra){const key=np.toLowerCase();if(seenNew.has(key))continue;seenNew.add(key);
    if(ip.sameSize){if(![...Array(recs.length).keys()].some(k=>pathOf(k)===key)){unplaced.push(np);log.push('no record for '+np);}continue;}
    if([...Array(recs.length).keys()].some(k=>pathOf(k)===key))continue;
    const isTex=/\.texture$/i.test(np);const k=isTex?free.shift():undefined;
    if(k===undefined){unplaced.push(np);log.push('no record left for '+np);continue;}
    dv(recs[k]).setUint32(4,leafFor(np,null,false),false);recs[k].set(nid,28);log.push(np+' takes a spare record');}
  const head=new Uint8Array(20);const hv=dv(head);[D.one,D.two,nfiles,nodes.length,blob.length].forEach((x,i)=>hv.setUint32(4*i,x,false));
  const nb=new Uint8Array(12*nodes.length);const nv=dv(nb);
  nodes.forEach((n,i)=>{nv.setUint16(i*12,n[0],false);nv.setUint16(i*12+2,n[1],false);nv.setInt32(i*12+4,n[2],false);nv.setUint16(i*12+8,n[3],false);nv.setUint16(i*12+10,n[4],false);});
  let out=cat([d.slice(0,D.base),head,new Uint8Array(blob),nb,D.pre.slice(0,8),u32be(recs.length),...recs,d.slice(D.after,D.hdr_end)]);
  dv(out).setUint32(0,out.length-4,false);out=cat([out,d.slice(D.hdr_end)]);
  // the handles of the renamed files take the records' ids
  const body=dv(out).getUint32(0,false)+4;for(const [nid,oid] of swapIds)for(const o of findAll(out,nid,body))out.set(oid,o);
  return {data:out,idMap,unplaced};}
function dropRecords(d,keepFn){const N=Deps(d);const keep=[];for(let k=0;k<N.nrec;k++)if(keepFn(N.path(N.recNode(k))))keep.push(k);
  if(keep.length==N.nrec)return d;
  const out=cat([d.slice(0,N.rec_at-4),u32be(keep.length),...keep.map(k=>N.recs[k]),d.slice(N.after)]);
  dv(out).setUint32(0,dv(d).getUint32(0,false)-64*(N.nrec-keep.length),false);return out;}

// ---------- reading a character
const handleLen=(d,p)=>d[p+4]?5+16+4+dv(d).getUint32(p+21,true):5;
// (a length past the file or over 1 KB is not a path: some graph handles hold other data)
const handlePath=(d,p)=>{if(!d[p+4])return null;const L=dv(d).getUint32(p+21,true);if(L>1024||p+25+L>d.length)return null;return latin(d,p+25,p+25+L-1).replace(/\0+$/,'');};
const handleBytes=(path,id)=>{const b=enc(path+'\0');return cat([new Uint8Array([2,0,0,0,1]),id,u32le(b.length),b]);};
const EMPTY_HANDLE=new Uint8Array([2,0,0,0,0]);
// layer 0 is the mesh, layer 1 the decal (print): diffuse_1 its colour, normal_1 and specular_1 its normal and BRDF maps
const SLOT_FIELDS=['diffuse_0','diffuse_1','normal_0','specular_0','normal_1','specular_1'];
// body material ids of the standard minifig (super_minifig_dx11.ghg)
const BODY_TEX_IDS={head:[1]};   // the head print sits on material 1 only
// material 7 colours both hands (8, like 2 for the head, is a spare slot every character leaves at the default skin tone)
const BODY_LAYERS={head:[1,2],arms:[4,5,6]};
// which of those a character hides now
function hiddenBody(C){const L=(C.body&&C.body.layers)||[];const off=(id)=>{const l=L.find(x=>x.id===id);return l&&l.visible!=null&&C.d[l.visible]===0;};return {head:off(1),arms:off(4)&&off(5)&&off(6)};}
const BODY_IDS={head:[1,2],body_front:[3],body_back:[4],arm_l:[5],arm_r:[6],hand_l:[7,8],hand_r:[7,8],leg_l:[9],leg_r:[10],hips:[11]};
// two-coloured hands: material 7 carries a mask (dualhandcolour_alpha) that gives one hand material 8's colour; Anakin's
// right hand is his dark glove (7 skin, 8 at 0.12). Without the mask both hands are 7 and 8 is an unused slot.
function dualHands(C){const o=C&&C.body&&C.body.overrides.find(x=>x.id==7);return !!(o&&o.slots.diffuse_1&&/dualhand/i.test(o.slots.diffuse_1.path||''));}
function bodyIds(C){return dualHands(C)?{...BODY_IDS,hand_l:[7],hand_r:[8]}:BODY_IDS;}
// (with the mask, the hands take their maps from 8, which has their normal maps and no mask)
function bodyTexIds(C){return dualHands(C)?{...BODY_TEX_IDS,hand_l:[8],hand_r:[8]}:BODY_TEX_IDS;}
function selfPath(d){const n=dv(d).getUint16(20,false);let e=22+n;while(e>22&&d[e-1]===0)e--;return latin(d,22,e);}
function srgb(c){c=Math.max(0,Math.min(1,c));return Math.round(255*(c<=0.0031308?12.92*c:1.055*Math.pow(c,1/2.4)-0.055));}
function lin(v){v/=255;return v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4);}

// root: read the character placed in a scene under that entity (a puzzle's "AI/CloneTrooper_Quest_new"), with
// entity names relative to it like in the character's own prefab; r.full keeps the scene's own path
// a drawn model's settings: its model, special name, and per-material overrides (tint, textures), by field name
function renderOf(d,D,x,extra){const v=dv(d);const T=D.traceOf(x);if(D.bad)return null;
  const r=Object.assign({obj:x,model:null,special:null,overrides:[],layers:[]},extra||{});let cur=null,inOv=false,inLay=false,lay=null;
  for(const [n,k,p] of T){
      // the model's layers, each shown or not (Plo Koon and Yoda hide the minifig head, layers 1 and 2; Fode and Beed
      // also the arms, 4 to 6)
      if(n=='Layer State Overrides'){inLay=true;inOv=false;cur=null;continue;}
      if(inLay){if(n=='ID'){lay={id:v.getUint16(p,true)};r.layers.push(lay);}else if(n=='Visible'&&lay)lay.visible=p;continue;}
      if(n=='Model Resource'&&r.model==null)r.model={pos:p,path:handlePath(d,p)};
      else if(n=='Special Name'&&r.special==null){const L=v.getUint32(p,true);r.special={pos:p,len:4+L,value:latin(d,p+4,p+4+Math.max(0,L-1))};}
      else if(n=='Material State Overrides')inOv=true;
      else if(n=='ID'&&inOv){inOv=false;cur={id:v.getUint16(p,true),slots:{}};r.overrides.push(cur);}
      else if(cur&&n=='colour_tint_enabled_0')cur.tintEn=p;
      else if(cur&&n=='alpha_tint_enabled_0')cur.alphaEn=p;
      else if(cur&&n=='alpha_tint_0')cur.alpha=p;
      else if(cur&&n=='colour_tint_0'){cur.tint=p;cur.colour=[0,1,2].map(i=>v.getFloat32(p+4*i,true));}
      else if(cur&&k=='handle'&&SLOT_FIELDS.includes(n))cur.slots[n]={pos:p,path:handlePath(d,p)};
      else if(n=='Normal Strength')cur=null;}
  return r;}
function readCharacter(d,root){
  const S=Schema(d);const {O,olo}=objtable(d,S);const D=new Dec(d,S);const v=dv(d);const hdrEnd=v.getUint32(0,false)+4;
  const sp=selfPath(d);const file=sp.split('/').pop();const isScene=/\.scene_baked$/i.test(file);
  const baseName=file.replace(/_cheapminifig\.scene_baked$/i,'').replace(/\.(prefab|scene)_baked$/i,'');
  const renders=[];
  // every drawn model of the character: the body, its attachments (nested ones too) and extra models on the root; not items, abilities, damage stages or locators
  for(const x of O){if(x.class!='nttRenderTTExportObject')continue;
    if(root!=null&&x.path!==root&&!x.path.startsWith(root+'/'))continue;
    const rel=root!=null?(x.path===root?'':x.path.slice(root.length+1)):x.path;
    if(/^(Items|Abilities|Locators)|Damage|IngameAnimation/i.test(rel))continue;
    const r=renderOf(d,D,x,{entity:rel,full:x.path,key:rel||'#'+x.i});if(!r)continue;
    if(!r.model||!r.model.path)continue;
    const ent=x.path?entityOf(O,x.path):null;
    r.enabled=ent?d[ent.o+17]===1:true;
    const tr=x.path?O.find(y=>y.path==x.path&&y.class=='apiTransformComponent'):null;
    if(tr){const p=tr.o+17+19;r.transform={local:[8,9,10].map(k=>v.getFloat32(p+4*k,true)),world:[20,21,22].map(k=>v.getFloat32(p+4*k,true)),pos:p};}
    if(renders.some(q=>q.key==r.key))r.key+='#'+x.i;
    renders.push(r);}
  
  // the neck lift some characters carry (an attachment's AttachmentOffsetComponent on the Neck joint raises the head)
  // joint lifts: an attachment's AttachmentOffsetComponent moves a joint of the body (Neck raises the head, SpineBase everything above the hips)
  const offsets=[];
  for(const x of O){if(x.class!='AttachmentOffsetComponent'||/^(Items|Abilities)/.test(x.path))continue;
    if(root!=null&&x.path!==root&&!x.path.startsWith(root+'/'))continue;
    const T=D.traceOf(x);if(D.bad)continue;const j=T.find(t=>t[0]=='Joint'),of=T.find(t=>t[0]=='Offset');if(!j||!of)continue;
    const L=v.getUint32(j[2],true);const joint=latin(d,j[2]+4,j[2]+4+Math.max(0,L-1)).replace(/\0+$/,'');
    offsets.push({entity:x.path,joint,pos:of[2],off:[0,1,2].map(i=>v.getFloat32(of[2]+4*i,true))});}
  // rigid attachments name the locator they sit on (Hat_Locator, Back_Locator…); the character's locators
  const locs=[];for(const x of O){if(x.class!='AttachToLocatorComponent'||!x.path||/^(Items|Abilities|Locators|IngameAnimation)/.test(x.path))continue;
    if(root!=null&&x.path!==root&&!x.path.startsWith(root+'/'))continue;const T=D.traceOf(x);if(D.bad)continue;const f=T.find(t=>t[0]=='Locator');if(!f)continue;
    const L=v.getUint32(f[2],true);locs.push({entity:x.path,pos:f[2],len:4+L,value:latin(d,f[2]+4,f[2]+4+Math.max(0,L-1)).replace(/\0+$/,'')});}
  const locatorNames=O.filter(x=>x.class=='apiEntity'&&x.path==(root!=null?root+'/Locators':'Locators')).map(x=>x.entity);
  // the character's faction (Gameplay/OpponentInfo: Jedi, RebelAlliance, Empire, Seperatist…): who it fights and who
  // fights it, as the factions file of the game says
  let faction=null;{const x=O.find(o=>o.class=='OpponentInfo'&&(root!=null?o.path==root+'/Gameplay':o.path=='Gameplay'));
    if(x){const T=D.traceOf(x);const f=!D.bad&&T.find(t=>t[0]=='Faction');if(f){const L=v.getUint32(f[2],true);faction={pos:f[2],len:4+L,value:latin(d,f[2]+4,f[2]+4+Math.max(0,L-1)).replace(/\0+$/,'')};}}}
  const n0=offsets.find(o=>o.joint=='Neck');const neck=n0?{entity:n0.entity,pos:n0.pos,y:n0.off[1]}:null;
  // roster link: "Characters" + 16-byte id + the row name
  let roster=null;for(const o of findAll(d,'Characters\0',hdrEnd)){if(v.getUint32(o-4,true)!==11)continue;const L=v.getUint32(o+27,true);
    if(L>1&&L<80){roster={pos:o,lenPos:o+27,name:latin(d,o+31,o+31+L-1)};break;}}
  const body=renders.find(r=>r.entity==''&&/super_(minifig|minifig_customiser|small)_dx11/i.test(r.model.path))||null;   // minifig-shaped bodies (standard, customiser, small); others (droids…) are shown as parts
  return {d,S,O,D,olo,selfPath:sp,file,isScene,baseName,root:root??null,renders,roster,hdrEnd,neck,offsets,locs,locatorNames,faction,
    body,attachments:renders.filter(r=>r!==body)};}
// the apiEntity object of a full entity path ("Parent/Child")
function entityOf(O,full){return O.find(y=>y.class=='apiEntity'&&(y.path?y.path+'/':'')+y.entity==full);}

// ---------- texture files
function bc7size(w,h,m){let s=0;for(let i=0;i<m;i++)s+=Math.max(1,Math.ceil(Math.max(1,w>>i)/4))*Math.max(1,Math.ceil(Math.max(1,h>>i)/4))*16;return s;}
function retargetTexture(tex,gamePath,keepId){   // gamePath like Chars/Super_Character_Texture/BODY/BODY_X_DX11.texture; keepId: the resource id of the file it replaces
  const v=dv(tex);const n=v.getUint16(20,false);const hdr=v.getUint32(0,false);const sp=enc(gamePath+'\0');const tid=keepId||rand16();
  const out=cat([tex.slice(0,20),new Uint8Array([sp.length>>8,sp.length&255]),sp,tid,tex.slice(22+n+16)]);
  dv(out).setUint32(0,hdr+sp.length-n,false);
  const c=dv(out).getUint32(0,false)+4;const r=find(out,'RTXT',c);if(r<0)throw new Error('not a game texture (no RTXT block)');
  out.set(rand16(),r+46);return {data:out,id:tid};}
// a resource's own path in its header (u16 length at 20, then the path and its 16-byte id); the header length at 0 follows
function retargetHeader(b,newPath,newId){const v=dv(b);const n=v.getUint16(20,false);const hdr=v.getUint32(0,false);const sp=enc(newPath+'\0');
  const out=cat([b.slice(0,20),new Uint8Array([sp.length>>8,sp.length&255]),sp,newId||b.slice(22+n,22+n+16),b.slice(22+n+16)]);dv(out).setUint32(0,hdr+sp.length-n,false);return out;}
const headerId=(b)=>{const n=dv(b).getUint16(20,false);return b.slice(22+n,22+n+16);};
// the name a model gives its shader and texture-list files ("hat_x.shaders", "hat_x_dx11.nxg_textures" in its header)
// a model's own name, as its header lists its files: "<name>.shaders", else "<name>_dx11.nxg_textures" (an item GSC
// copied under another file name still lists its source's: or_classic's says blaster_classic_dx11.nxg_textures)
function modelStem(b){const h=dv(b).getUint32(0,false)+4;const t=latin(b,0,Math.min(h,b.length));const m=/([a-z0-9_]+)\.shaders\0/i.exec(t);if(m)return m[1];
  const n=/([a-z0-9_]+?)_dx11\.nxg_textures\0/i.exec(t);return n?n[1]:null;}
// swap every spelling of one name for another of the same length inside a header (names only, so sizes stay)
function renameInHeader(b,from,to){if(from.length!==to.length)throw new Error('names must keep their length');const out=b.slice();const h=Math.min(dv(b).getUint32(0,false)+4,b.length);
  for(const [f,t] of [[from.toLowerCase(),to.toLowerCase()],[from.toUpperCase(),to.toUpperCase()]])for(const p of findAll(out.subarray(0,h),enc(f)))out.set(enc(t),p);return out;}
function wrapBC7(template,w,h,mips,pix){   // template: a game BC7 texture header (everything before the pixel data)
  const t=template;const c1=dv(t).getUint32(0,false)+4;const rt=find(t,'RTXT',c1);
  const out=cat([t,pix]);const ov=dv(out);ov.setUint32(rt+8,w,false);ov.setUint32(rt+12,h,false);ov.setUint32(rt+20,mips,false);
  ov.setUint32(c1,out.length-c1-4,false);return out;}
// BC7 mode 6 encoder (one subset, RGBA 7.7.7.7 + p-bit, 4-bit indices): port of bc7enc.py
function encodeBC7Level(px,w,h){const bw=Math.max(1,Math.ceil(w/4)),bh=Math.max(1,Math.ceil(h/4));const out=new Uint8Array(bw*bh*16);const blk=new Float32Array(64);
  const q=(c)=>{let best=null;for(const pb of [0,1]){const vv=[],rr=[];let err=0;for(let k=0;k<4;k++){const cc=Math.max(0,Math.min(255,Math.round(c[k])));const x=Math.max(0,Math.min(127,Math.round((cc-pb)/2)));vv.push(x);rr.push(x*2+pb);err+=(x*2+pb-cc)**2;}
      if(!best||err<best.err)best={v:vv,p:pb,r:rr,err};}return best;};
  for(let by=0;by<bh;by++)for(let bx=0;bx<bw;bx++){
    const lo=[255,255,255,255],hi=[0,0,0,0];
    for(let i=0;i<16;i++){const X=Math.min(w-1,bx*4+(i&3)),Y=Math.min(h-1,by*4+(i>>2));const s=(Y*w+X)*4;
      for(let k=0;k<4;k++){const c=px[s+k];blk[i*4+k]=c;if(c<lo[k])lo[k]=c;if(c>hi[k])hi[k]=c;}}
    let e0=q(lo),e1=q(hi);const dd=[0,1,2,3].map(k=>e1.r[k]-e0.r[k]);let den=dd.reduce((s,x)=>s+x*x,0)||1;
    const idx=[];for(let i=0;i<16;i++){let t=0;for(let k=0;k<4;k++)t+=(blk[i*4+k]-e0.r[k])*dd[k];idx.push(Math.max(0,Math.min(15,Math.round(t/den*15))));}
    if(idx[0]>=8){[e0,e1]=[e1,e0];for(let i=0;i<16;i++)idx[i]=15-idx[i];}
    const bits=[[1<<6,7]];for(let k=0;k<4;k++)bits.push([e0.v[k],7],[e1.v[k],7]);bits.push([e0.p,1],[e1.p,1],[idx[0],3]);for(let i=1;i<16;i++)bits.push([idx[i],4]);
    const o=(by*bw+bx)*16;let pos=0;for(const [val,n] of bits){for(let b=0;b<n;b++){if((val>>b)&1){const P=pos+b;out[o+(P>>3)]|=1<<(P&7);}}pos+=n;}}
  return out;}
// colours behind full transparency are invisible but still steer block compression (they made the stray colours
// along decal edges): give each fully transparent pixel the alpha-weighted mean colour of its 4x4 block (black if
// the block has nothing visible). Returns a copy.
function bleedHidden(px,w,h){const o=new Uint8ClampedArray(px);
  for(let by=0;by<h;by+=4)for(let bx=0;bx<w;bx+=4){let r=0,g=0,b=0,n=0;
    for(let y=by;y<Math.min(h,by+4);y++)for(let x=bx;x<Math.min(w,bx+4);x++){const i=(y*w+x)*4,a=px[i+3];r+=px[i]*a;g+=px[i+1]*a;b+=px[i+2]*a;n+=a;}
    const c=n?[r/n,g/n,b/n]:[0,0,0];
    for(let y=by;y<Math.min(h,by+4);y++)for(let x=bx;x<Math.min(w,bx+4);x++){const i=(y*w+x)*4;if(px[i+3]==0){o[i]=c[0];o[i+1]=c[1];o[i+2]=c[2];}}}
  return o;}
function halve(px,w,h){const W=Math.max(1,w>>1),H=Math.max(1,h>>1);const o=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)for(let k=0;k<4;k++){let s=0,n=0;for(const [dx,dy] of [[0,0],[1,0],[0,1],[1,1]]){const X=Math.min(w-1,2*x+dx),Y=Math.min(h-1,2*y+dy);s+=px[(Y*w+X)*4+k];n++;}o[(y*W+x)*4+k]=Math.round(s/n);}
  return [o,W,H];}
function encodeBC7(px,w,h){const levels=[];let cur=px,cw=w,ch=h,m=0;
  while(true){levels.push(encodeBC7Level(bleedHidden(cur,cw,ch),cw,ch));m++;if(cw==1&&ch==1)break;[cur,cw,ch]=halve(cur,cw,ch);}
  return {mips:m,data:cat(levels)};}


// ---------- copying from another character (a donor): voice and sounds, the body's animation set, the look of carried items
// Only handles inside objects both characters already have are swapped (the game ignores added entities), so behaviour
// (how an item is used, which abilities exist) stays the base's.
const strAt=(d,p)=>{const L=dv(d).getUint32(p,true);return L>0&&L<200?latin(d,p+4,p+4+L-1).replace(/\0+$/,''):null;};
function emitterEntries(C,x){const T=C.D.traceOf(x);if(C.D.bad)return null;const out={};let cur=null;
  for(const [n,k,p] of T){if(n=='ID'&&k=='type')cur=strAt(C.d,p);
    else if(n=='Event'&&k=='handle'&&cur!=null){const path=handlePath(C.d,p);if(path&&!(cur in out))out[cur]={pos:p,path};cur=null;}}
  return out;}
const outsideItems=(x)=>!/^(Items|Abilities)(\/|$)/.test(x.path);
// voice and sound effects: emitters on the same entity path, entry by entry (VO_Agree, Foley_Step…)
function soundPairs(C,U){const out=[];const ue=U.O.filter(y=>y.class=='nttAudio::ComponentEmitter'&&outsideItems(y)).map(y=>[y,emitterEntries(U,y)||{}]);let total=0;
  for(const x of C.O){if(x.class!='nttAudio::ComponentEmitter'||!outsideItems(x))continue;const a=emitterEntries(C,x);if(!a)continue;total+=Object.keys(a).length;
    let best=null,bn=0;for(const [y,b] of ue){if(y.path!==x.path)continue;const n=Object.keys(a).filter(k=>k in b).length;if(n>bn){bn=n;best=b;}}
    if(!best)continue;
    for(const [k,e] of Object.entries(a)){const f=best[k];if(f&&f.path.toLowerCase()!==e.path.toLowerCase())out.push({pos:e.pos,from:f.pos,old:e.path,path:f.path,what:k});}}
  return {pairs:out,total};}
// the body's animation set: the root AnimBlendTreeComponent's *_animation.pod_baked
function animSet(C){   // the component does not decode fully, so look for the handle by its file name inside it
  for(const x of C.O){if(x.class!='AnimBlendTreeComponent'||x.path!=='')continue;const lo=x.o,hi=x.end;
    for(let p=lo;p<hi-30;p++){if(C.d[p]!==2||C.d[p+1]||C.d[p+2]||C.d[p+3]||C.d[p+4]!==1)continue;const L=dv(C.d).getUint32(p+21,true);if(L<8||L>200||p+25+L>hi)continue;
      const path=latin(C.d,p+25,p+25+L-1);if(/^[\x20-\x7e]+_animation\.pod_baked$/i.test(path))return {pos:p,path};}}
  return null;}
// carried items: Items/<name> entities with their drawn models and texture handles
// an entity's world position (its apiTransformComponent: scale, rotation, position) and whether it and its parents are on
function worldAt(C,path){const tr=C.O.find(y=>y.path==path&&y.class=='apiTransformComponent');if(!tr)return null;const v=dv(C.d||C.D.d);const p=tr.o+17+19;return [20,21,22].map(k=>v.getFloat32(p+4*k,true));}
function shownPath(C,path){const d=C.d||C.D.d;const parts=path.split('/');for(let i=2;i<=parts.length;i++){const e=entityOf(C.O,parts.slice(0,i).join('/'));if(e&&d[e.o+17]!==1)return false;}return true;}
function itemsOf(C){const items=[];
  for(const x of C.O){const m=/^Items\/([^/]+)$/.exec(x.path);if(!m||x.class!='apiEntity'||items.some(i=>i.path==x.path))continue;
    const renders=[];
    for(const y of C.O){if(y.class!='nttRenderTTExportObject'||!(y.path==x.path||y.path.startsWith(x.path+'/')))continue;const T=C.D.traceOf(y);if(C.D.bad)continue;
      const hs=[];const seen={};for(const [n,k,p] of T){if(k!='handle')continue;const path=handlePath(C.d,p);const i=seen[n]=(seen[n]||0)+1;hs.push({field:n,n:i,pos:p,path});}
      const model=hs.find(h=>h.field=='Model Resource'&&h.path);if(model){const ro=renderOf(C.D.d,C.D,y);renders.push({path:y.path,handles:hs,model:model.path,at:worldAt(C,y.path),shown:shownPath(C,y.path),overrides:ro?ro.overrides:[]});}}
    if(renders.length){const root=worldAt(C,x.path)||[0,0,0];for(const r of renders)r.at=r.at?r.at.map((c,i)=>c-root[i]):[0,0,0];
      // the item's main model: the render on the item itself (DC15: the rifle body, not its barrel end), else the
      // first that isn't a locator
      const main=renders.find(r=>r.path==x.path)||renders.find(r=>!/(^|\/)loc(ator)?_[^/]*$/i.test(r.path))||renders[0];
      items.push({name:m[1],path:x.path,renders,model:main.model});}}
  return items;}
// every file handle of an item and its components, by field name: its model ("Model Resource"), its shot ("Projectile
// Graph", in RangedAttack and the projectile launcher), sounds, effects
// a lightsaber's colour: the blade's VFX shader colours ("Colour.Value @ Slot …" on the glow, "Color.Value @ Slot …" on the
// core) and its light's Base Color, each three floats. Luke Starkiller: glow 1,0.91,0, core 1,0.945,0.361, light 0.533,0.506,0.094.
function saberColours(d,C,item){const v=dv(d);const out={glow:[],core:[],light:[],trail:[],colour:null};
  const objs=C.O.filter(y=>y.path&&(y.path==item.path||y.path.startsWith(item.path+'/')));
  const pat=[67,111,108,111];   // "Colo"
  for(const y of objs){
    if(y.class=='nttRenderLight'){const T=C.D.traceOf(y);if(!C.D.bad)for(const [n,k,p] of T)if(n=='Base Color')out.light.push(p);continue;}
    // the swing streak: a VfxColour4Property named TrailColour, its four floats right after the name
    if(y.class=='VfxColour4Property'){const at=find(d,enc('TrailColour\0'),y.o);if(at>=0&&at+28<=y.end)out.trail.push(at+12);continue;}
    if(y.class!='ApiRenderModel')continue;
    for(let i=y.o;i<y.end-24;i++){if(d[i]!=67||d[i+1]!=111||d[i+2]!=108||d[i+3]!=111)continue;
      let e=i;while(e<y.end&&d[e]!=0)e++;const str=latin(d,i,e);const m=/^Colou?r\.Value @ Slot \d+ : (.*)$/.exec(str);if(!m){i=e;continue;}
      (/glow/i.test(m[1])?out.glow:out.core).push(e+8);i=e;}}
  const first=out.glow[0]??out.core[0];if(first!=null)out.colour=[0,1,2].map(k=>v.getFloat32(first+4*k,true));
  return out;}
// the float writes that give a saber another colour (the core is lighter, the light dimmer, as in the game's own sabers)
function saberWrites(sc,rgb){const out=[];const core=rgb.map(c=>1-(1-c)*0.64),light=rgb.map(c=>0.08+0.45*c);
  for(const p of sc.glow)out.push({pos:p,values:rgb});for(const p of sc.core)out.push({pos:p,values:core});for(const p of sc.light)out.push({pos:p,values:light});
  // the game's green streak is (0.26, 1, 0.26): the colour lifted the same way
  const trail=rgb.map(c=>0.263+0.737*c);for(const p of sc.trail||[])out.push({pos:p,values:trail});
  return out;}
function itemHandles(C,item){const out=[];
  for(const y of C.O){if(!(y.path==item.path||y.path.startsWith(item.path+'/')))continue;const T=C.D.traceOf(y);if(C.D.bad)continue;
    for(const [n,k,p] of T){if(k!='handle')continue;out.push({field:n,pos:p,path:handlePath(C.d,p),cls:y.class,obj:y.path});}}
  return out;}
// the handles that make a base item look like a donor item: renders paired in order, fields by name and occurrence
// an item's meshes paired with a donor item's: the main mesh (the render on the item itself, the DC15's rifle body)
// with the main mesh, then the other meshes in order, locators (loc_shoot…) by name. Pairing in plain order made a
// one-mesh pistol take the DC15's barrel end, listed first. Returns the pairs and what is left on either side.
const isLocRender=(r)=>/(^|\/)loc(ator)?_[^/]*$/i.test(r.path);
function itemRenderPairs(item,uitem){const pairs=[];const used=new Set();
  const mainOf=(it)=>it.renders.find(r=>r.path==it.path)||it.renders.find(r=>!isLocRender(r)&&r.model==it.model)||it.renders.find(r=>!isLocRender(r));
  const rm=mainOf(item),um=mainOf(uitem);if(rm&&um){pairs.push([rm,um]);used.add(um);}
  const restU=uitem.renders.filter(u=>u!==um&&!isLocRender(u));let k=0;
  for(const r of item.renders){if(r===rm)continue;
    if(isLocRender(r)){const nm=r.path.split('/').pop().toLowerCase();const u=uitem.renders.find(u=>isLocRender(u)&&!used.has(u)&&u.path.split('/').pop().toLowerCase()==nm);if(u){pairs.push([r,u]);used.add(u);}continue;}
    const u=restU[k++];if(u){pairs.push([r,u]);used.add(u);}}
  return {pairs,extraBase:item.renders.filter(r=>!isLocRender(r)&&!pairs.some(q=>q[0]===r)),extraDonor:uitem.renders.filter(u=>!isLocRender(u)&&!used.has(u))};}
// what a whole-weapon copy adds and switches off: the donor's unpaired meshes that sit in child entities of its item are
// grafted into the base item (by their child entity), the base's unpaired meshes are switched off
function itemExtras(item,uitem){const {extraBase,extraDonor}=itemRenderPairs(item,uitem);
  const graft=[...new Set(extraDonor.filter(u=>u.path!==uitem.path).map(u=>u.path.slice(uitem.path.length+1).split('/')[0]))];
  return {graft,hide:extraBase.map(r=>r.path),stay:extraDonor.filter(u=>u.path===uitem.path).length};}
function itemPairs(C,item,U,uitem){const out=[];
  itemRenderPairs(item,uitem).pairs.forEach(([r,u])=>{
    for(const h of r.handles){const g=u.handles.find(q=>q.field==h.field&&q.n==h.n);if(!g)continue;
      if((g.path||'').toLowerCase()===(h.path||'').toLowerCase())continue;if(!g.path&&!h.path)continue;
      out.push({pos:h.pos,from:g.pos,old:h.path,path:g.path,what:item.name+' '+h.field});}});
  return out;}
const handleAt=(d,p)=>d.slice(p,p+handleLen(d,p));

// ---------- a character's look: regular, Force ghost or hologram
// read from the game's own ghosts and holograms (Anakin_JediKnight_Ghost against Anakin_JediKnight, the Hologram character):
// a ghost's drawn models get a material remap in their mtl_gsc handle (super_face uses its own) and Opacity 0.8; its body
// is also drawn in the alpha stage with a pale blue Albedo Tint. A hologram's models have Render as hologram switched on,
// with the shader's own hologram settings. Items keep their look as a ghost (Anakin's saber does); a hologram's are holograms too.
const REMAP_DIR='chars/super_character/material_remap/';
const hexb=(h)=>Uint8Array.from(h.match(/../g).map(x=>parseInt(x,16)));
// load-list records of the remap files, as in the ghost's prefab
const REMAP_RECS={
  'material_remap_ghost_dx11.gsc':'0000000100000168000000004fffffff0000000000000000ffffffff4a32b67515534fe48b779bd93c74f2470000000200000000000000000000000000000000',
  'material_remap_ghost_nxg.gsc':'0000000100000169000000008fffffff0000000000000000ffffffff6f848ee0a8ec4ab28110a6fa9daaf07b0000000200000000000000000000000000000000',
  'material_remap_superface_dx11.gsc':'000000010000016a000000004fffffff0000000000000000ffffffff22d4937b0be14bb1b58d6d5d597dac310000000200000000000000000000000000000000',
  'material_remap_superface_nxg.gsc':'000000010000016b000000008fffffff0000000000000000ffffffff6865dc6111284bb9b941705b9a8931550000000200000000000000000000000000000000'};
const GHOST_TINT=[0.698,0.925,0.925];
// the remap holds one ghost material per kind of part, found by the name in each material override's mtl_name
// (material_remap_ghost: the body's parts, Hair_MAT, SkinnedHair_MAT, Cape_MAT and Yoda's; superface: Lip_MAT, Lash_L_MAT).
// An override left unnamed keeps its own material, so the part isn't a ghost. The body's names follow the override ids
// of super_minifig, as in Anakin_JediKnight_Ghost; other models take the material of their kind
const GHOST_BODY=[null,'HEAD_FRONT_DX11','HEAD_BACK_DX11','BODY_FRONT_DX11','BODY_BACK_DX11','LEFT_ARM_DX11','RIGHT_ARM_DX11','LEFT_HAND_DX11','RIGHT_HAND_DX11','LEFT_LEG_DX11','RIGHT_LEG_DX11','HIPS_DX11'];
function ghostMatName(model,id){const m=(model||'').toLowerCase();
  if(/super_minifig/.test(m))return GHOST_BODY[id]||null;
  if(/super_face/.test(m))return id==15?'Lip_MAT':null;
  if(/facetex/.test(m))return null;   // a printed head keeps its own material, so its face stays (Hair_MAT has no print)
  if(/\.gsc$/.test(m))return 'Hair_MAT';   // rigid parts: hair, hats, helmets
  if(/cape|skirt|cloth|robe|tabard/.test(m))return 'Cape_MAT';
  return 'SkinnedHair_MAT';}
function lookFields(C){const out=[];
  for(const x of C.O){if(x.class!='nttRenderTTExportObject')continue;const T=C.D.traceOf(x);if(C.D.bad)continue;const f={obj:x,item:/^Items(\/|$)/.test(x.path||'')};
    f.ovs=[];let inOv=false,cur=null;
    for(const [n,k,p] of T){if(n=='Material State Overrides')inOv=true;else if(n=='ID'&&inOv){inOv=false;cur={id:dv(C.d).getUint16(p,true),used:false};f.ovs.push(cur);}
      else if(cur&&n=='mtl_name'&&cur.name==null){const L=dv(C.d).getUint32(p,true);cur.name={pos:p,len:4+L,value:latin(C.d,p+4,p+4+Math.max(0,L-1))};}
      else if(cur&&k=='handle'&&C.d[p+4])cur.used=true;else if(cur&&n=='colour_tint_enabled_0'&&C.d[p]==1)cur.used=true;
      if(n=='mtl_gsc'&&f.mtl==null)f.mtl=p;else if(n=='Model Resource'&&f.model==null)f.model=handlePath(C.d,p);
      else if(f.opacity==null&&n=='Opacity')f.opacity=p;else if(f.force==null&&n=='Force Into Alpha Stage')f.force=p;
      else if(f.holo==null&&n=='Render as hologram')f.holo=p;else if(f.albedo==null&&n=='Albedo Tint')f.albedo=p;else if(f.draw==null&&n=='Draw Mesh')f.draw=p;}
    if(f.mtl!=null&&f.holo!=null)out.push(f);}
  return out;}
function lookOf(C){const F=lookFields(C);
  if(F.some(f=>!f.item&&/material_remap_ghost/i.test(handlePath(C.d,f.mtl)||'')))return 'ghost';
  if(F.some(f=>!f.item&&C.d[f.holo]==1)||/hologram_character/i.test(latin(C.d,0,Math.min(C.d.length,C.hdrEnd||0))))return 'hologram';
  return 'regular';}
// the writes that give the character a look, as an apply plan's handleSwaps, floats and flags, and the load-list records
// (ctx.textures entries with their own record) the remap files need
function lookWrites(C,look){const v=dv(C.d);const w={handleSwaps:[],floats:[],flags:[],textures:[],strings:[]};
  const name=(o,val)=>{if(o.name&&o.name.value!==val)w.strings.push({pos:o.name.pos,len:o.name.len,value:val});};const used=new Set();
  const isRemap=(p)=>!!p&&p.toLowerCase().startsWith(REMAP_DIR);
  for(const f of lookFields(C)){if(f.draw!=null&&!C.d[f.draw])continue;const cur=handlePath(C.d,f.mtl);
    const ghost=look=='ghost'&&!f.item,holo=look=='hologram';
    if(ghost){if(cur&&!isRemap(cur))continue;   // a model with a material file of its own keeps it
      const file=/super_face/i.test(f.model||'')?'material_remap_superface_dx11.gsc':'material_remap_ghost_dx11.gsc';
      if((cur||'').toLowerCase()!==REMAP_DIR+file){const rec=hexb(REMAP_RECS[file]);w.handleSwaps.push({pos:f.mtl,path:REMAP_DIR+file,id:rec.slice(28,44)});}
      used.add(file);used.add(file.replace('_dx11.','_nxg.'));
      if(f.opacity!=null)w.floats.push({pos:f.opacity,values:[0.8]});
      for(const o of f.ovs){if(o.id<1||!o.used)continue;const nm=ghostMatName(f.model,o.id);if(nm)name(o,nm);}
      if(/super_minifig/i.test(f.model||'')){if(f.force!=null)w.flags.push({pos:f.force,value:1});if(f.albedo!=null)w.floats.push({pos:f.albedo,values:GHOST_TINT});}}
    else if(isRemap(cur)){w.handleSwaps.push({pos:f.mtl,path:null,id:null});   // back from a ghost
      for(const o of f.ovs)if(o.name&&o.name.value)name(o,'');
      if(f.opacity!=null&&Math.abs(v.getFloat32(f.opacity,true)-0.8)<0.01)w.floats.push({pos:f.opacity,values:[1]});
      if(f.albedo!=null&&Math.abs(v.getFloat32(f.albedo,true)-GHOST_TINT[0])<0.01){w.floats.push({pos:f.albedo,values:[1,1,1]});if(f.force!=null)w.flags.push({pos:f.force,value:0});}}
    if(C.d[f.holo]!=(holo?1:0))w.flags.push({pos:f.holo,value:holo?1:0});}
  for(const file of used)w.textures.push({path:REMAP_DIR+file,id:hexb(REMAP_RECS[file]).slice(28,44),rec:hexb(REMAP_RECS[file])});
  return w;}

// ---------- applying edits to a prefab or scene
function apply(d0,plan,ctx){
  const C=readCharacter(d0,ctx&&ctx.root);const d=d0.slice();const v=dv(d);const edits=[];const log=[];
  const same=[];   // same-size writes
  const swaps=[];   // [old path, old id, new path, new id] of each handle that now names another file
  const fresh=[];   // handles that named no file before and now name one: [path, id]
  const noteSwap=(p,path,id)=>{if(path!=null&&id&&d0[p+4]){const L=dv(d0).getUint32(p+21,true);swaps.push([latin(d0,p+25,p+25+L-1).split('\0')[0],d0.slice(p+5,p+21),path,id]);}
    else if(path!=null&&id)fresh.push([path,id]);};
  const putHandle=(p,path,id)=>{noteSwap(p,path,id);edits.push([p,handleLen(d,p),path==null?EMPTY_HANDLE:handleBytes(path,id)]);};
  const setTint=(ov,rgb)=>{if(ov.tintEn==null)return;d[ov.tintEn]=1;rgb.forEach((c,i)=>v.setFloat32(ov.tint+4*i,c,true));};
  // body
  if(C.body&&plan.body){const BI=bodyIds(C),BT=bodyTexIds(C);for(const [slot,ch] of Object.entries(plan.body)){
    for(const ov of C.body.overrides.filter(o=>(BI[slot]||[]).includes(o.id))){
      if(ch.tint)setTint(ov,ch.tint);
      if(BT[slot]&&!BT[slot].includes(ov.id))continue;
      for(const [field,tex] of Object.entries(ch.tex||{})){const s=ov.slots[field];if(!s)continue;putHandle(s.pos,tex&&tex.path,tex&&tex.id);}}}}
  // body parts hidden in game, as the game's own characters do: the body model's layers switched off (Plo Koon and
  // Yoda: layers 1 and 2, the minifig head; Fode and Beed: also 4 to 6, the arms and hands)
  if(C.body&&plan.hideBody&&plan.hideBody.length){const want=new Set();for(const h of plan.hideBody)for(const id of (BODY_LAYERS[h]||[]))want.add(id);let n=0;
    for(const l of C.body.layers||[])if(want.has(l.id)&&l.visible!=null){d[l.visible]=0;n++;}
    log.push('hidden in game: '+plan.hideBody.join(', ')+' ('+n+' layers)');}
  // and shown again (a Plo Koon given a minifig head): layer 2 stays as the game's minifigs have it, off
  if(C.body&&plan.showBody&&plan.showBody.length){for(const h of plan.showBody)for(const l of C.body.layers||[])if((BODY_LAYERS[h]||[]).includes(l.id)&&l.id!==2&&l.visible!=null)d[l.visible]=1;}
  // attachments
  const modelSwaps=[];
  for(const pc of plan.parts||[]){const r=C.renders.find(a=>a.key==pc.entity);if(!r){log.push('no '+pc.entity+' in '+C.file);continue;}
    const full=r.full??r.entity;const ent=r.entity?entityOf(C.O,full):null;
    // in the roster preview scene a switched-off entity keeps the preview loading for ever: keep it, but make it see-through and move it out of view
    if(pc.enabled===false&&C.isScene){for(const ov of r.overrides)if(ov.alphaEn!=null){d[ov.alphaEn]=1;v.setFloat32(ov.alpha,0,true);}
      if(r.transform){const p=r.transform.pos;v.setFloat32(p+4*9,r.transform.local[1]-50,true);v.setFloat32(p+4*21,r.transform.world[1]-50,true);}
      log.push(r.key+' hidden in the preview');continue;}
    if(pc.enabled===false&&!ent){if(d[r.obj.o+17]<=1)d[r.obj.o+17]=0;continue;}
    if(pc.enabled===false){for(const x of C.O){const inside=x===ent||x.path==full||x.path.startsWith(full+'/');
        if(inside&&(x.class=='apiEntity'||C.D.isComp(x.ci))&&(d[x.o+17]===0||d[x.o+17]===1))d[x.o+17]=0;}continue;}
    if(pc.model){const old=r.model.path;const rg=ent||r.obj;
      for(const p of findAll(d0,enc(old+'\0'),rg.o,rg.end)){const st=p-4-16-1-4;if(d0[st]==2&&d0[st+1]==0&&d0[st+4]==1&&v.getUint32(p-4,true)>=old.length+1)
        {const nid=pc.model.id||d0.slice(st+5,st+21);noteSwap(st,pc.model.path,nid);edits.push([st,handleLen(d0,st),handleBytes(pc.model.path,nid)]);}}
      modelSwaps.push([old,pc.model.path,pc.model.id]);}
    if(pc.special!=null&&r.special){const b=enc(pc.special+'\0');edits.push([r.special.pos,r.special.len,cat([u32le(b.length),b])]);}
    // material 0 is the model's unused default when the model has more: write the real materials
    const real=r.overrides.filter(o=>o.id>=1);
    for(const e of pc.mats||[]){const ov=r.overrides.find(o=>o.id===e.id);if(!ov)continue;if(e.tint)setTint(ov,e.tint);
      for(const [field,tex] of Object.entries(e.tex||{})){const sl=ov.slots[field];if(!sl||(!tex&&!sl.path))continue;putHandle(sl.pos,tex&&tex.path,tex&&tex.id);}}
    if(!pc.mats)for(const ov of (real.length?real:r.overrides)){if(pc.tint)setTint(ov,pc.tint);
      for(const [field,tex] of Object.entries(pc.tex||{})){const s=ov.slots[field];if(!s)continue;
        if(!tex&&!s.path)continue;putHandle(s.pos,tex&&tex.path,tex&&tex.id);}}
    if(pc.place&&r.transform){const p=r.transform.pos;pc.place.forEach((c,i)=>{const dl=c-r.transform.local[i];v.setFloat32(p+4*(8+i),c,true);v.setFloat32(p+4*(20+i),r.transform.world[i]+dl,true);});}}
  // joint lifts (AttachmentOffsetComponent: the joint and its offset) and the locator of rigid attachments
  for(const pc of plan.parts||[]){if(pc.enabled===false)continue;
    for(const l of pc.lifts||[]){const o=C.offsets.find(x=>x.entity==pc.entity&&x.pos==l.pos)||C.offsets.filter(x=>x.entity==pc.entity)[l.index||0];if(!o)continue;
      v.setFloat32(o.pos+4,l.y,true);
      if(l.joint&&l.joint!==o.joint){const jT=C.D.traceOf(C.O.find(x=>x.class=='AttachmentOffsetComponent'&&x.path==pc.entity&&x.o<o.pos&&o.pos<x.end));const j=jT&&jT.find(t=>t[0]=='Joint');
        if(j){const L=v.getUint32(j[2],true);const b=enc(l.joint+'\0');edits.push([j[2],4+L,cat([u32le(b.length),b])]);}}}
    if(pc.locator){const lc=C.locs.find(x=>x.entity==pc.entity);if(lc&&lc.value!==pc.locator){const b=enc(pc.locator+'\0');edits.push([lc.pos,lc.len,cat([u32le(b.length),b])]);}}}
  if(plan.neckLift!=null&&C.neck)v.setFloat32(C.neck.pos+4,plan.neckLift,true);
  // plain float writes (a saber's colours), at their place in the original file
  for(const f of plan.floats||[])f.values.forEach((x,i)=>v.setFloat32(f.pos+4*i,x,true));
  for(const f of plan.flags||[])d[f.pos]=f.value;
  for(const t of plan.strings||[]){const b=enc(t.value+'\0');edits.push([t.pos,t.len,cat([u32le(b.length),b])]);}   // string fields (a ghost's material names)   // byte switches (an item override's colour_tint_enabled)
  // single handles pointed at another game file (an item's model or shot): the old file's load-list record is copied for it
  // swaps by path, for a file whose handle places aren't known (an item's model in the preview scene): every handle to
  // the old path in the file points at the new one
  // matched without regard to case: a prefab may spell the path as Chars/Vehicles/TradeFederation_AAT/TRADEFEDERATION_AAT_dx11.ghg
  let lowered=null;
  for(const sw of plan.pathSwaps||[]){const want=sw.from.toLowerCase();
    if(!lowered){lowered=new Uint8Array(d0.length);for(let i=0;i<d0.length;i++){const c=d0[i];lowered[i]=c>=65&&c<=90?c+32:c;}}
    for(const p of findAll(lowered,enc(want))){const h=p-25;if(h<0)continue;
      if(d0[h]!==2||d0[h+1]!==0||d0[h+2]!==0||d0[h+3]!==0||d0[h+4]!==1)continue;
      const hp=handlePath(d0,h);if(!hp||hp.toLowerCase()!==want||edits.some(e=>e[0]==h))continue;putHandle(h,sw.path,sw.id);
      if(!modelSwaps.some(m=>m[0]==hp&&m[1]==sw.path))modelSwaps.push([hp,sw.path,sw.id]);}}   // and the new file joins the load list
  for(const h of plan.handleSwaps||[]){if(edits.some(e=>e[0]==h.pos))continue;const old=handlePath(d0,h.pos);putHandle(h.pos,h.path,h.id);
    if(old&&h.path&&!modelSwaps.some(m=>m[0]==old&&m[1]==h.path))modelSwaps.push([old,h.path,h.id]);}
  // donors: swap handles for the donor's (same resource ids), and remember their load-list records
  const donorPaths=[];
  for(const dn of plan.donors||[]){const U=dn.C;let prs=[];
    if(dn.sounds)prs=prs.concat(soundPairs(C,U).pairs);
    if(dn.anim){const a=animSet(C),b=animSet(U);if(a&&b&&a.path.toLowerCase()!==b.path.toLowerCase())prs.push({pos:a.pos,from:b.pos,old:a.path,path:b.path,what:'animations'});}
    for(const [ip,up] of dn.items||[]){const it=itemsOf(C).find(i=>i.path==ip),ut=itemsOf(U).find(i=>i.path==up);if(it&&ut)prs=prs.concat(itemPairs(C,it,U,ut));}
    for(const p of prs){if(edits.some(e=>e[0]==p.pos))continue;edits.push([p.pos,handleLen(d0,p.pos),p.path?handleAt(U.d,p.from):EMPTY_HANDLE]);if(p.path)donorPaths.push([p.path,U]);}
    log.push(dn.label+': '+prs.length+' handles from '+U.baseName);}
  // own name and roster link (names keep the base's length, so the header name tree is untouched)
  const B=C.baseName.toLowerCase(),N=plan.internalName.toLowerCase();if(N.length!=B.length)throw new Error('internal name must have '+B.length+' letters');
  const lower=d.map(c=>c>=65&&c<=90?c+32:c);
  for(const suf of ['.prefab\0','_character.prefab\0','_cheapminifig.scene\0']){const pat=enc('/'+B+suf);
    for(const o of findAll(lower,pat))d.set(enc('/'+N),o);}
  const srcName=enc('/'+N+(C.isScene?'_cheapminifig.scene\0':'.prefab\0'));const so=find(d,srcName);
  if(so>0&&!plan.keepId){const oid=d.slice(so+srcName.length,so+srcName.length+16);const rid=rand16();for(const o of findAll(d,oid))d.set(rid,o);}
  // the character's own collectable reference: "Characters", the entry's GUID, its name. The party matches the
  // characters it spawned to its member list by that GUID, so it must be the one v1 gives the custom row
  // (rosterGuid: UUID v5 of the entry name); a zero GUID never matches and the party prunes the character.
  if(C.roster&&plan.rosterRow){const b=enc(plan.rosterRow+'\0');if(plan.rosterGuid&&plan.rosterGuid.length==16)d.set(plan.rosterGuid,C.roster.pos+11);else d.fill(0,C.roster.pos+11,C.roster.pos+27);edits.push([C.roster.lenPos,4+v.getUint32(C.roster.lenPos,true),cat([u32le(b.length),b])]);}
  // a scene changed in place (a puzzle character): the game only loads the files of the scene's own load list, and a
  // longer list is not loaded. So the list keeps its records: a replaced file's record is renamed to the new file
  // (keeping its id), and every handle in the scene that named the old file names the new one, like a hand edit of the
  // scene would. Characters of the scene that share that file change with it.
  const inPlace=ctx&&ctx.inPlace?{renames:new Map(),extra:[],shared:new Set(),tooLong:new Set(),dropped:new Set(),sameSize:!!ctx.sameSize}:null;
  if(inPlace){const L=(x)=>x.toLowerCase();
    for(const [op,oid,np,nid] of swaps){if(L(op)===L(np))continue;const r=inPlace.renames.get(L(op));
      if(!r)inPlace.renames.set(L(op),{op,oid,np,nid});else if(L(r.np)!==L(np))inPlace.extra.push([np,nid]);}
    for(const [np,nid] of fresh)inPlace.extra.push([np,nid]);
    const body=dv(d0).getUint32(0,false)+4;
    for(const r of inPlace.renames.values()){const b=enc(r.op+'\0');
      for(const p of findAll(d0,b,body)){const st=p-4-16-1-4;if(st<body||!(d0[st]==2&&d0[st+1]==0&&d0[st+4]==1&&dv(d0).getUint32(p-4,true)>=b.length))continue;
        if(edits.some(e=>e[0]==st))continue;edits.push([st,handleLen(d0,st),handleBytes(r.np,r.nid)]);inPlace.shared.add(r.op);}}}
  // a render names the object it draws from its model right after the model handle (BlasterMedium_Black,
  // CaptainRex_Blaster): with another model that object doesn't exist and nothing is drawn. So a swapped model
  // gets the name of an object its own file has (the render's name when the new file has it too, a locator name
  // kept as it is, otherwise the new file's first mesh object)
  if(plan.nodeNames)for(const [p0,,nb] of edits.slice()){if(nb.length<26||nb[0]!==2||nb[4]!==1)continue;
    const ln=nb[21]|nb[22]<<8|nb[23]<<16|nb[24]<<24;const np=latin(nb,25,25+ln).replace(/\0+$/,'').toLowerCase();
    const names=plan.nodeNames[np];if(!names||!/\.gsc$/.test(np))continue;const at=nodeNameAt(d0,p0);if(!at)continue;
    if(names.includes(at.name)||/^loc_/i.test(at.name))continue;
    // (a scene that keeps its size: a name that fits in the old one's place, if the model has one)
    const fits=(n)=>!(ctx&&ctx.sameSize)||n.length+1<=at.len-4;
    let want=names.find(n=>!/^loc_/i.test(n)&&fits(n));
    // none fits: a shortened name, which the packed model's own name table takes too (plan.nodeRenames, see renameNode)
    if(!want){const full=names.find(n=>!/^loc_/i.test(n));if(!full)continue;
      if(ctx&&ctx.sameSize&&at.len-5>=3){let short=full.slice(0,at.len-5);let k=0;while(names.some(n=>n!==full&&n===short)&&k<36)short=full.slice(0,at.len-6)+(k++).toString(36);
        (ctx.nodeRenames=ctx.nodeRenames||[]).push({model:np,from:full,to:short});want=short;}else want=full;}
    const b=enc(want+'\0');edits.push([at.pos,at.len,cat([u32le(b.length),b])]);log.push(np.split('/').pop()+': draws '+want+' (was '+at.name+')');}
  // an item's other meshes, hidden when its main model is swapped (the DC15's barrel end would stay on the new
  // gun): their renders name an object their model doesn't have, so nothing is drawn
  const done=new Set(edits.map(e=>e[0]));
  if(plan.hideNodes&&plan.hideNodes.length){const low=latin(d0,0,d0.length).toLowerCase();
    for(const hn of plan.hideNodes){let i=-1;const np=hn.path.toLowerCase();
      while((i=low.indexOf(np+'\0',i+1))>=0){const h=i-25;if(h<0||d0[h]!==2||d0[h+4]!==1)continue;
        const at=nodeNameAt(d0,h);if(!at||done.has(at.pos)||/^loc_/i.test(at.name)||(hn.name&&at.name.toLowerCase()!==hn.name.toLowerCase()))continue;   // no name: every object drawn from that modeldone.add(at.pos);
        const b=enc('omp_hidden\0');edits.push([at.pos,at.len,cat([u32le(b.length),b])]);log.push(np.split('/').pop()+': '+at.name+' hidden');}}}
  // models already in place (a mod made before this fix, reopened): their renders get a name their file has too
  if(plan.nodeNames){const low=latin(d0,0,d0.length).toLowerCase();
    for(const [np,names] of Object.entries(plan.nodeNames)){let i=-1;
      while((i=low.indexOf(np+'\0',i+1))>=0){const h=i-25;if(h<0||d0[h]!==2||d0[h+4]!==1||done.has(h))continue;
        const at=nodeNameAt(d0,h);if(!at||done.has(at.pos)||names.includes(at.name)||/^loc_/i.test(at.name))continue;
        const want=names.find(n=>!/^loc_/i.test(n));if(!want)continue;done.add(at.pos);
        const b=enc(want+'\0');edits.push([at.pos,at.len,cat([u32le(b.length),b])]);log.push(np.split('/').pop()+': draws '+want+' (was '+at.name+')');}}}
  // a scene patched while the game unpacks it (sameSize): it must keep its size, so a handle that names another
  // file keeps its length, the new path padded with zeros (as a hand edit of the scene does); a longer path can't
  if(inPlace&&ctx.sameSize){
    // a texture for a slot the scene leaves empty, or a slot cleared, would change the size: left as the scene has it
    for(let i=edits.length-1;i>=0;i--){const [pos,oldLen,nb]=edits[i];if(d0[pos]!==2||nb[0]!==2||nb.length===oldLen)continue;
      if(!d0[pos+4]&&nb[4]){const nl=nb[21]|nb[22]<<8|nb[23]<<16|nb[24]<<24;inPlace.dropped.add('empty slot: '+latin(nb,25,25+nl-1).split('/').pop());edits.splice(i,1);}
      else if(d0[pos+4]&&!nb[4]){inPlace.dropped.add('cleared slot kept: '+(handlePath(d0,pos)||'').split('/').pop());edits.splice(i,1);}}
    for(const e of edits){const [pos,oldLen,nb]=e;
      if(nb.length<26||nb[0]!==2||nb[4]!==1||d0[pos]!==2||d0[pos+4]!==1||nb.length===oldLen)continue;
      const L=dv(d0).getUint32(pos+21,true);const nl=nb[21]|nb[22]<<8|nb[23]<<16|nb[24]<<24;
      if(nl>L){const np=latin(nb,25,25+nl-1);inPlace.tooLong.add(np);continue;}
      const b=new Uint8Array(oldLen);b.set(nb.subarray(0,21));dv(b).setUint32(21,L,true);b.set(nb.subarray(25,25+nl),25);e[2]=b;}
    // text fields (u32 length, text): a shorter text keeps the old length, padded with zeros; a longer one can't
    for(const e of edits){const [pos,oldLen,nb]=e;if(nb.length===oldLen||nb.length<5||oldLen<5)continue;
      if(dv(d0).getUint32(pos,true)!==oldLen-4||(nb[0]|nb[1]<<8|nb[2]<<16|nb[3]<<24)!==nb.length-4)continue;
      if(nb.length>oldLen){inPlace.tooLong.add(latin(nb,4,nb.length).replace(/\0+$/,''));continue;}
      const b=new Uint8Array(oldLen);dv(b).setUint32(0,oldLen-4,true);b.set(nb.subarray(4),4);e[2]=b;}}
  // size-changing edits, highest position first, growing every enclosing object and the object list
  // the same field edited twice (two parts of one entity both carrying its lift or locator): the last edit wins
  {const byPos=new Map();for(const e of edits)byPos.set(e[0],e);edits.length=0;edits.push(...byPos.values());}
  edits.sort((a,b)=>b[0]-a[0]);
  for(let i=1;i<edits.length;i++)if(edits[i][0]+edits[i][1]>edits[i-1][0]){const o=C.O.find(x=>x.o<=edits[i][0]&&edits[i][0]<x.end&&x.class!='apiEntity');
    throw new Error('overlapping edits at '+edits[i][0]+' and '+edits[i-1][0]+(o?' ('+(o.path||'')+' '+o.class+')':''));}
  let out=d;
  const sizes=new Map();let olsz=v.getUint32(C.olo,true);
  for(const [pos,oldLen,nb] of edits){const delta=nb.length-oldLen;
    if(delta){for(const x of C.O)if(x.o<pos&&pos<x.end)sizes.set(x.o,(sizes.has(x.o)?sizes.get(x.o):v.getUint32(x.o,true))+delta);olsz+=delta;}}
  const chunks=[];let at=d.length;
  for(const [pos,oldLen,nb] of edits){chunks.push(d.slice(pos+oldLen,at),nb);at=pos;}
  chunks.push(d.slice(0,at));out=cat(chunks.reverse());
  // an object's size field moves by the growth of the edits before it
  const shift=(o)=>{let s=0;for(const [pos,oldLen,nb] of edits)if(pos<o)s+=nb.length-oldLen;return s;};
  const ov=dv(out);for(const [o,s] of sizes)ov.setUint32(o+shift(o),s,true);ov.setUint32(C.olo,olsz,true);
  // self path and id
  {const n=ov.getUint16(20,false);const sp=C.selfPath;const nsp=sp.slice(0,sp.length-C.file.length)+C.file.replace(new RegExp('^'+C.baseName,'i'),plan.internalName);
    const b=enc(nsp+'\0');const hdr=ov.getUint32(0,false);
    out=cat([out.slice(0,20),new Uint8Array([b.length>>8,b.length&255]),b,plan.keepId?out.slice(22+n,22+n+16):rand16(),out.slice(22+n+16)]);dv(out).setUint32(0,hdr+b.length-n,false);
    C.newSelfPath=nsp;
  // source path (BE u16 length incl. NUL + path, then the resource id the roster links to): OMP looks for
  // "<self path without _baked>" here. Some game prefabs were built from another character's
  // (CLONETROOPER's says captaintypho.prefab), so the rename above can miss it: write it outright.
    if(!plan.keepId){const sv=dv(out);const hend=4+sv.getUint32(0,false);const want=nsp.toLowerCase().replace(/_baked$/,'');
      const mark=enc(C.isScene?'.scene\0':'.prefab\0');let at=-1;
      for(let i=find(out,mark,24);i>0&&i<hend&&at<0;i=find(out,mark,i+1)){const end=i+mark.length;
        for(let s=i;s>=2;s--){if(sv.getUint16(s-2,false)==end-s&&out[s]>=0x20){at=s-2;break;}if(out[s-1]<0x20)break;}}
      if(at<0)throw new Error('source path not found in the '+C.file+' header');
      const oldLen=sv.getUint16(at,false);const cur=latin(out,at+2,at+2+oldLen-1);
      if(cur.toLowerCase()!==want){const b=enc(want+'\0');const hdr2=sv.getUint32(0,false);
        out=cat([out.slice(0,at),new Uint8Array([b.length>>8,b.length&255]),b,out.slice(at+2+oldLen)]);dv(out).setUint32(0,hdr2+b.length-oldLen,false);
        log.push('source path '+cur+' → '+want);}
      // its resource id: new, so the character doesn't share the base's roster id (the rename above already did this when it found it)
      if(!(so>0)){const ip=at+2+want.length+1;const oid=out.slice(ip,ip+16);const rid=rand16();for(const o of findAll(out,oid))out.set(rid,o);}}}
  if(inPlace){const r=renameInPlace(out,inPlace,log);return {data:r.data,selfPath:C.newSelfPath,log,idMap:r.idMap,unplaced:r.unplaced,shared:[...inPlace.shared],tooLong:[...inPlace.tooLong],dropped:[...inPlace.dropped],renames:[...inPlace.renames.values()],nodeRenames:ctx.nodeRenames||[]};}
  // header load list: new textures, swapped models
  const H=Deps(out);const paths=[];for(let k=0;k<H.nrec;k++)paths.push(H.path(H.recNode(k)));
  const entries=[];
  for(const t of ctx.textures){if(!paths.includes(t.path)){if(t.rec){entries.push([t.path,t.rec.slice()]);continue;}const r=new Uint8Array(64);const rv=dv(r);[36,0,0,0xffffffff,0,0,0xffffffff].forEach((x,i)=>rv.setUint32(4*i,x,false));r.set(t.id,28);rv.setUint32(44,2,false);entries.push([t.path,r]);}}
  const dropOld=new Set();
  // load-list paths are lower case; a handle may spell its path in mixed case
  let outLower=null;
  for(const [oldp0,newp,nid] of modelSwaps){const oldp=oldp0.toLowerCase();for(const [a,b] of [[oldp,newp],[oldp.replace(/_dx11\./,'_nxg.'),newp.replace(/_dx11\./,'_nxg.')]]){
      const k=paths.indexOf(a);if(k<0||paths.includes(b)||entries.some(e=>e[0]===b))continue;let rec=H.recs[k];if(nid&&b===newp){rec=rec.slice();rec.set(nid,28);}entries.push([b,rec]);
      if(!outLower){outLower=new Uint8Array(out.length);for(let i=0;i<out.length;i++){const c=out[i];outLower[i]=c>=65&&c<=90?c+32:c;}}
      if(find(outLower,enc(oldp+'\0'),ov.getUint32(0,false)+4)<0)dropOld.add(a);}}
  {const known=new Set(paths.map(p=>p.toLowerCase()).concat(entries.map(e=>e[0].toLowerCase())));const cache=new Map();
    for(const [p,U] of donorPaths){if(!cache.has(U)){const DU=Deps(U.d);const m=new Map();for(let k=0;k<DU.nrec;k++){const q=DU.path(DU.recNode(k)).toLowerCase();if(!m.has(q))m.set(q,[]);m.get(q).push(DU.recs[k]);}cache.set(U,m);}
      const m=cache.get(U);for(const q of [p.toLowerCase(),p.toLowerCase().replace(/_dx11\./,'_nxg.')]){if(known.has(q))continue;known.add(q);for(const r of m.get(q)||[])entries.push([q,r]);}}}
  if(entries.length)out=addDependencies(out,entries);
  if(dropOld.size)out=dropRecords(out,(p)=>!dropOld.has(p));
  // population characters: the game finds their files by the resource ids of the base's load list, so a new file takes
  // over the id of the one it replaces (that file's record goes); exported files carrying a new id get the old one (idMap)
  const idMap={};
  if(/^chars\/population\//i.test(C.selfPath||'')){const hx=(b)=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
    const byNew=new Map();for(const s of swaps){const k=hx(s[3]);if(!byNew.has(k))byNew.set(k,[]);byNew.get(k).push(s);}
    const gone=new Set();
    for(const [k,g] of byNew){const [op,oid,np,nid]=g[0];if(g.some(x=>x[0]!==op)||op.toLowerCase()===np.toLowerCase()||hx(oid)===k)continue;
      const body=dv(out).getUint32(0,false)+4;if(find(out,enc(op+'\0'),body)>=0)continue;   // the old file is still used elsewhere
      const N=Deps(out);let has=false;for(let i=0;i<N.nrec;i++)if(N.path(N.recNode(i)).toLowerCase()===op.toLowerCase()&&hx(N.recs[i].slice(28,44))===hx(oid))has=true;
      if(!has||findAll(out,oid,body).length)continue;   // its id must be free in the body once its record goes
      gone.add(op.toLowerCase());for(const o of findAll(out,nid))out.set(oid,o);idMap[k]=oid;log.push(np+' takes the id of '+op);}
    if(gone.size)out=dropRecords(out,(p)=>!gone.has(p.toLowerCase()));}
  return {data:out,selfPath:C.newSelfPath,log,idMap};}

// ---------- grafting: copy a whole top-level attachment entity (with its components) from a donor into the base as a new slot
// the block is copied byte for byte; only its class numbers (each file numbers its own classes), its GUIDs and the counts and sizes around it change
// a class's layout as a short string: its name, version and fields, nested classes by their own (hashed) layout, so deep
// graphs (a lightsaber's FlowLogic) stay small; a class met again while it is being worked out stands as its name
function classSig(S,ci,memo){S._sig=S._sig||new Map();if(S._sig.has(ci))return S._sig.get(ci);memo=memo||new Set();const c=S.classes[ci];if(!c)return '?';
  if(memo.has(ci))return c.name;memo.add(ci);
  const s=c.name+'@'+c.version+'{'+c.fields.map(f=>{const cls=(f.flags&0x80000000)||f.type>=S.types.length;
    return f.name+':'+(cls?classSig(S,f.type,memo):S.types[f.type][0])+':'+(f.flags>>>0).toString(16)+':'+f.ref+':'+f.c;}).join(',')+'}';
  memo.delete(ci);let h=2166136261;for(let k=0;k<s.length;k++){h^=s.charCodeAt(k);h=Math.imul(h,16777619);}
  const r=c.name+'#'+(h>>>0).toString(16)+'/'+s.length;S._sig.set(ci,r);return r;}
// ---------- class merging: a donor part can use component classes the base character's file never lists (its ClassList
// only names the classes it uses). The missing classes are copied from the donor's ClassList, appended after the base's own
// (existing class numbers stay), with class-typed fields renumbered; the 26 basic types are the same list in every file.
function classRecords(d){const o=findRec(d,'ClassList');const r=new R(d,o);const [nm,p,e]=r.rec();r.p=p;const cntPos=r.p;const count=r.u32();const ranges=[];
  for(let i=0;i<count;i++){const s=r.p;const [n2,p2,e2]=r.rec();ranges.push([s,e2]);r.p=e2;}return {o,e,cntPos,count,ranges};}
function mergeClasses(d,ud,names){const S=Schema(d),U=Schema(ud);
  if(JSON.stringify(S.types)!==JSON.stringify(U.types))throw new Error('the two files have different basic types');
  const isCls=(S0,f)=>(f.flags&0x80000000)||f.type>=S0.types.length;
  // a class the base lists in the same layout is reused; one it lacks, or lists with other fields (files keep only the fields
  // their objects use: Luke Starkiller's InventoryItem has no Link Data, Rex's has), is added as a further entry of that name
  const map=new Map();const add=[];
  const want=(ui)=>{if(map.has(ui))return;const name=U.classes[ui].name;const sig=classSig(U,ui);
    const bi=S.classes.findIndex((c,i)=>c.name==name&&classSig(S,i)===sig);if(bi>=0){map.set(ui,bi);return;}
    map.set(ui,S.classes.length+add.length);add.push(ui);for(const f of U.classes[ui].fields)if(isCls(U,f)&&U.classes[f.type])want(f.type);};
  for(const n of names){const ui=typeof n=='number'?n:U.classes.findIndex(c=>c.name==n);if(ui<0)throw new Error('no class '+n+' in the donor');want(ui);}
  if(!add.length)return {data:d,added:[]};
  const UR=classRecords(ud);const blocks=[];
  for(const ui of add){const [s,e]=UR.ranges[ui];const blk=ud.slice(s,e);const bv=dv(blk);const r=new R(blk,0);const [rn,p0,e0]=r.rec();r.p=p0;const cn=r.str();
    while(r.p<blk.length){const at=r.p;const [fn,p3,e3]=r.rec();if(e3<=at)throw new Error('bad class record '+cn);
      if(fn=='Types'){r.p=p3;r.u8();const nf=r.u32();
        for(let k=0;k<nf;k++){const tp=r.p;const t=r.u32();r.str();r.i32();r.i32();const flags=r.u32();r.i32();r.i32();
          if((flags&0x80000000)||t>=U.types.length){if(!map.has(t))throw new Error('class '+cn+' needs class #'+t);bv.setUint32(tp,map.get(t),true);}}}
      r.p=e3;}
    blocks.push(blk);}
  const BR=classRecords(d);const ins=cat(blocks);const out=cat([d.slice(0,BR.e),ins,d.slice(BR.e)]);const ov=dv(out),v=dv(d);
  ov.setUint32(BR.o,v.getUint32(BR.o,true)+ins.length,true);ov.setUint32(BR.cntPos,BR.count+add.length,true);
  return {data:out,added:add.map(ui=>U.classes[ui].name)};}
// ---------- links: a field linking to another object is not stored in the object. After the object list comes one
// table of object numbers (u32, -1 for none), one entry per link field, in the order the fields appear in the file.
// Copying objects in therefore means copying their entries into the table at the matching place, and renumbering
// every entry that points at an object after the insertion (a grafted kama left Rex's links one table step and 26
// objects off: he slid around without animations).
function linkTable(d,tail){const v=dv(d);const vals=[];for(let q=tail;q+4<=d.length;q+=4)vals.push(v.getInt32(q,true));return vals;}
// link fields per object: each traced link belongs to the innermost object holding its place
function linkCounts(C,objs){const counts=new Map();let bad=false;
  // the decoder marks where each object's fields begin and end: a link belongs to the object being read
  for(const x of objs){const T=C.D.traceOf(x);if(C.D.bad)bad=true;let depth=0,n=0;
    for(const [nm,k] of T){if(k=='mobj'){depth+=nm=='{'?1:-1;continue;}if(k=='link'&&depth==1)n++;}counts.set(x,n);}
  return {counts,bad};}
// where an entity's links start in the table: its transform links to itself first (Rex's HAT transform, #12, has 12)
function selfAnchor(C,vals,e){const t=C.O.find(x=>x.class=='apiTransformComponent'&&x.o>e.o&&x.end<=e.end&&x.path==(e.path?e.path+'/':'')+e.entity);
  if(!t)return null;const hits=[];vals.forEach((v,q)=>{if(v===t.i)hits.push(q);});return hits.length?{t,hits}:null;}
// the table place of object k's first link, from the nearest transform before or after it that links to itself, counting
// the links of the objects in between (which must all be readable); null when there is none
function streamPos(C,vals,k){const isT=(x)=>x.class=='apiTransformComponent';const hitsOf=(i)=>{const h=[];vals.forEach((v,q)=>{if(v===i)h.push(q);});return h;};
  // after it first (an entity's own transform comes right after it), then before it
  for(let j=k;j<Math.min(C.O.length,k+400);j++){const T=C.O[j];if(!isT(T))continue;const hits=hitsOf(T.i);if(!hits.length)continue;
    const mid=C.O.slice(k,j);const {counts,bad}=linkCounts(C,mid);if(bad)break;const n=mid.reduce((a,x)=>a+counts.get(x),0);const q=hits.find(h=>h-n>=0);if(q!=null)return q-n;break;}
  for(let j=k-1;j>=Math.max(1,k-400);j--){const T=C.O[j];if(!isT(T))continue;const hits=hitsOf(T.i);if(!hits.length)continue;
    const mid=C.O.slice(j,k);const {counts,bad}=linkCounts(C,mid);if(bad)return null;const n=mid.reduce((a,x)=>a+counts.get(x),0);return hits[0]+n;}
  return null;}
// the donor part's run of table entries: {start, vals (donor numbers)}
function donorLinks(U,e,sub){const {tail}=objtable(U.d,U.S);const vals=linkTable(U.d,tail);
  const {counts,bad}=linkCounts(U,sub);if(bad)throw new Error("its components can't all be read, so their links can't be copied");
  const len=sub.reduce((a,x)=>a+counts.get(x),0);const own=counts.get(e)||0;
  // its run starts with its transform's own number (Rex's HAT: 12, CaribDiss' kama: 17) when it has one
  const ownT=U.O.find(x=>x.class=='apiTransformComponent'&&x.o>e.o&&x.end<=e.end&&x.path==(e.path?e.path+'/':'')+e.entity);
  let st=ownT?vals.indexOf(ownT.i):-1;if(st<0)st=streamPos(U,vals,e.i);
  if(st==null||st<0||st+len>vals.length)throw new Error('its links could not be found');
  // where the next part's links start, when it has a transform of its own, is surer than the counted length
  let n=len;const next=U.O[e.i+sub.length];
  if(next&&next.class=='apiEntity'){const t=U.O.find(x=>x.class=='apiTransformComponent'&&x.o>next.o&&x.end<=next.end&&x.path==(next.path?next.path+'/':'')+next.entity);
    if(t){const q=vals.indexOf(t.i,st+1);if(q>st&&q<st+len*2+8)n=q-st;}}
  return {start:st,vals:vals.slice(st,st+n),len:n};}
// a donor object number in the base: inside the copied part by its place, outside by path, entity and class
function linkMapper(C,U,e,sub,newFirst){const key=(x)=>x.path+'|'+x.entity+'|'+x.class;const occ=(O,x)=>{let n=0;for(const y of O){if(y===x)return n;if(key(y)===key(x))n++;}return n;};
  const base=new Map();for(const x of C.O){const k=key(x);if(!base.has(k))base.set(k,[]);base.get(k).push(x);}
  const missing=new Set();
  return {map:(v)=>{if(v<0)return v;if(v>=e.i&&v<e.i+sub.length)return newFirst+(v-e.i);const x=U.O[v];if(!x)return -1;
    const l=base.get(key(x));const b=l&&l[Math.min(occ(U.O,x),l.length-1)];if(!b){missing.add(x.class);return -1;}return b.i;},missing};}

// parent: where the part sits in the donor ('Items', or a nested 'Items/DC15' for an item's own visual entity)
function graftable(C,U,key,parent){const e=U.O.find(x=>x.class=='apiEntity'&&x.entity==key&&(parent?x.path==parent:!x.path));if(!e)return {why:'no '+(parent?parent+'/':'top-level entity ')+key+' in '+U.baseName};
  const sub=U.O.filter(x=>x.o>=e.o&&x.end<=e.end);const map=new Map();const missing=[],differ=[];
  // a class is matched by name and layout: a file may list a class twice in different layouts (see mergeClasses)
  for(const x of sub){if(map.has(x.ci))continue;const nm=U.S.classes[x.ci].name;const sig=classSig(U.S,x.ci);
    const same=[];C.S.classes.forEach((c,i)=>{if(c.name==nm)same.push(i);});
    if(!same.length){missing.push(nm);continue;}const ci=same.find(i=>classSig(C.S,i)===sig);
    if(ci==null){differ.push(nm);map.set(x.ci,same[0]);continue;}map.set(x.ci,ci);}
  if(JSON.stringify(C.S.types)!==JSON.stringify(U.S.types))differ.push('TypeList');
  return {e,sub,map,missing,differ,why:missing.length?C.baseName+' has no '+missing.join(', '):differ.length?'different layout of '+differ.join(', '):null};}
// opt.parent: graft under a top-level entity instead of the root (an item under "Items": Rex's left pistol into a one-pistol
// character); the parent's child count sits 9 bytes before its first child, as the root's does
// opt.from: the donor's parent when it differs from opt.parent (a weapon's visual entity from another character's item)
function graft(d0,ud,key,opt){opt=opt||{};let C=readCharacter(d0);const U=readCharacter(ud);const from=opt.from||opt.parent;let g=graftable(C,U,key,from);
  // classes the base lacks are brought over from the donor first (opt.merge), then the part is copied as usual
  let merged=[];if(g.why&&g.sub&&opt.merge){const m=mergeClasses(d0,ud,[...new Set(g.sub.map(x=>x.ci))]);d0=m.data;merged=m.added;C=readCharacter(d0);g=graftable(C,U,key,from);}
  if(g.why)throw new Error(g.why);
  const done=(r)=>{if(merged.length)r.log.unshift('added '+merged.length+' component classes from '+U.baseName+': '+merged.join(', '));return r;};
  if(opt.rename&&opt.rename.length!==key.length)throw new Error('a new name must be as long as '+key);
  if(C.O.some(x=>x.class=='apiEntity'&&x.entity==(opt.rename||key)&&(opt.parent?x.path==opt.parent:!x.path))&&!opt.allowSameName)throw new Error(C.baseName+' already has '+(opt.rename||key));
  if(opt.parent)return done(graftUnder(C,U,d0,ud,key,g,opt.parent));
  const {e,sub,map}=g;const v=dv(d0);
  // the block: class prefix + object, with class numbers remapped and fresh GUIDs on the entity and its components
  const s0=e.o-5;const blk=ud.slice(s0,e.end);const bv=dv(blk);
  for(const x of sub){bv.setUint32(x.o-4-s0,map.get(x.ci),true);if(U.D.isComp(x.ci)||(opt.rename&&x.class=='apiEntity'))blk.set(rand16(),x.o+18-s0);}
  // a copy of a part the character already has (an attachment added from a model) takes a new name of the same length
  if(opt.rename){const want=cat([u32le(key.length+1),enc(key+'\0')]);let at=-1;
    for(let i=0;i+want.length<=Math.min(blk.length,(sub[1]?sub[1].o:e.end)-s0);i++){let ok=true;for(let j=0;j<want.length;j++)if(blk[i+j]!==want[j]){ok=false;break;}if(ok){at=i;break;}}
    if(at<0)throw new Error('the name of '+key+' could not be found');blk.set(enc(opt.rename),at+4);}
  // where: the root's last child, so every object keeps its number and every link entry its place; the part's link
  // entries go at the end of the table, renumbered
  const root=C.O[0];const kids=C.O.filter(x=>x.i>0&&!C.O.some(y=>y.i>0&&y!==x&&y.o<x.o&&x.end<=y.end));
  const cntPos=kids[0].o-9;if(v.getUint32(cntPos,true)!==kids.length)throw new Error('unexpected root layout in '+C.file);
  const last=kids[kids.length-1];const pos=last.end;if(pos!==root.end)throw new Error('unexpected root layout in '+C.file+' (data after its last child)');
  const L=donorLinks({...U,d:ud},e,sub);const M=linkMapper(C,U,e,sub,C.O.length);const run=L.vals.map(M.map);
  const {tail}=objtable(d0,C.S);if(tail!==root.end)throw new Error('unexpected layout after the objects in '+C.file);
  const n=blk.length;const tb=new Uint8Array(run.length*4);const tv=dv(tb);run.forEach((x,k)=>tv.setInt32(4*k,x,true));
  const d=cat([d0.slice(0,pos),blk,d0.slice(pos),tb]);const ov=dv(d);
  ov.setUint32(cntPos,kids.length+1,true);
  ov.setUint32(root.o,v.getUint32(root.o,true)+n,true);
  ov.setUint32(C.olo,v.getUint32(C.olo,true)+n,true);
  // the slot's resources: load-list records from the donor for every path the base doesn't list yet
  const paths=new Set();for(const x of sub){const T=U.D.traceOf(x);for(const [nm,k,p] of T)if(k=='handle'){const hp=handlePath(ud,p);if(hp)paths.add(hp.toLowerCase());}}
  const H=Deps(d);const known=new Set();for(let k=0;k<H.nrec;k++)known.add(H.path(H.recNode(k)).toLowerCase());
  const DU=Deps(ud);const recs=new Map();for(let k=0;k<DU.nrec;k++){const q=DU.path(DU.recNode(k)).toLowerCase();if(!recs.has(q))recs.set(q,[]);recs.get(q).push(DU.recs[k]);}
  const entries=[];const unlisted=[];
  for(const p of paths)for(const q of [p,p.replace(/_dx11\./,'_nxg.')]){if(known.has(q))continue;known.add(q);const r=recs.get(q);if(r)r.forEach(x=>entries.push([q,x]));else if(q==p)unlisted.push(p);}
  const out=entries.length?addDependencies(d,entries):d;
  return done({data:out,log:['grafted '+key+(opt.rename?' as '+opt.rename:'')+' from '+U.baseName+' ('+sub.length+' objects, '+n+' bytes, '+run.length+' links) into '+C.baseName+(entries.length?', '+entries.length+' load-list records':'')+(M.missing.size?' (links to '+[...M.missing].join(', ')+' left empty: '+C.baseName+' has none)':'')],paths:[...paths],unlisted});}

function graftUnder(C,U,d0,ud,key,g,parent){const {e,sub,map}=g;const v=dv(d0);
  const pp=parent.split('/'),pe=pp.pop(),ppath=pp.join('/');   // a nested parent is found by its own path
  const P=C.O.find(x=>x.class=='apiEntity'&&x.entity==pe&&x.path==ppath);if(!P)throw new Error(C.baseName+' has no '+parent);
  const inside=C.O.filter(x=>x.o>P.o&&x.end<=P.end);const kids=inside.filter(x=>!inside.some(y=>y!==x&&y.o<x.o&&x.end<=y.end));
  if(!kids.length)throw new Error(C.baseName+"'s "+parent+' is empty');
  const cntPos=kids[0].o-9;if(v.getUint32(cntPos,true)!==kids.length)throw new Error('unexpected layout of '+parent+' in '+C.file);
  const s0=e.o-5;const blk=ud.slice(s0,e.end);const bv=dv(blk);
  for(const x of sub){bv.setUint32(x.o-4-s0,map.get(x.ci),true);if(U.D.isComp(x.ci))blk.set(rand16(),x.o+18-s0);}
  const pos=kids[kids.length-1].end;const n=blk.length;
  // links: the objects after the insertion move up by the part's objects, and the part's entries go where its objects
  // sit in the table: just before the links of the first object after it, found by the next entity's transform
  const I=C.O.filter(x=>x.o<pos).length;const {tail}=objtable(d0,C.S);const vals=linkTable(d0,tail);
  const L=donorLinks({...U,d:ud},e,sub);const M=linkMapper(C,U,e,sub,I);
  const shiftV=(x)=>x>=I?x+sub.length:x;const run=L.vals.map(M.map);   // numbers of base objects are the ones before the move: shifted with the rest below
  let at=null;
  if(I>=C.O.length)at=vals.length;
  else{at=streamPos(C,vals,I);if(at==null)throw new Error('no place for its links in '+C.file);}
  const runF=L.vals.map((v0,k)=>{const x=run[k];return v0>=e.i&&v0<e.i+sub.length?x:shiftV(x);});
  const nv=vals.map(shiftV);const all=[...nv.slice(0,at),...runF,...nv.slice(at)];
  const tb=new Uint8Array(all.length*4);const tv=dv(tb);all.forEach((x,k)=>tv.setInt32(4*k,x,true));
  const d=cat([d0.slice(0,pos),blk,d0.slice(pos,tail),tb]);const ov=dv(d);
  ov.setUint32(cntPos,kids.length+1,true);
  const last=kids[kids.length-1];for(const x of C.O)if(x.o<last.o&&x.end>=last.end)ov.setUint32(x.o,v.getUint32(x.o,true)+n,true);   // the parent and the root, which hold the new item
  ov.setUint32(C.olo,v.getUint32(C.olo,true)+n,true);
  const paths=new Set();for(const x of sub){const T=U.D.traceOf(x);for(const [nm,k,p] of T)if(k=='handle'){const hp=handlePath(ud,p);if(hp)paths.add(hp.toLowerCase());}}
  const H=Deps(d);const known=new Set();for(let k=0;k<H.nrec;k++)known.add(H.path(H.recNode(k)).toLowerCase());
  const DU=Deps(ud);const recs=new Map();for(let k=0;k<DU.nrec;k++){const q=DU.path(DU.recNode(k)).toLowerCase();if(!recs.has(q))recs.set(q,[]);recs.get(q).push(DU.recs[k]);}
  const entries=[];const unlisted=[];
  for(const p of paths)for(const q of [p,p.replace(/_dx11\./,'_nxg.')]){if(known.has(q))continue;known.add(q);const r=recs.get(q);if(r)r.forEach(x=>entries.push([q,x]));else if(q==p)unlisted.push(p);}
  const out=entries.length?addDependencies(d,entries):d;
  return {data:out,log:['grafted '+parent+'/'+key+' from '+U.baseName+' ('+sub.length+' objects, '+n+' bytes, '+run.length+' links) into '+C.baseName+(entries.length?', '+entries.length+' load-list records':'')],paths:[...paths],unlisted};}

// ---------- check: every top-level object decodes to its exact size
function verify(d){const C=readCharacter(d);const D=new Dec(d,C.S);let bad=0;
  for(const x of C.O){if(x.i==0||x.class=='ROOT')continue;if(x.path.includes('/'))continue;D.traceOf(x);if(D.bad)bad++;}
  return {objects:C.O.length,bad,renders:C.renders.length};}

// ---------- ZIP (stored)
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(b){let c=0xffffffff;for(let i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(files){const local=[],central=[];let off=0;
  for(const [name,data] of files){const nb=enc(name);const crc=crc32(data);
    const h=new Uint8Array(30);const hv=dv(h);hv.setUint32(0,0x04034b50,true);hv.setUint16(4,20,true);hv.setUint16(6,0x800,true);hv.setUint32(14,crc,true);hv.setUint32(18,data.length,true);hv.setUint32(22,data.length,true);hv.setUint16(26,nb.length,true);
    local.push(h,nb,data);
    const c=new Uint8Array(46);const cv=dv(c);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint32(16,crc,true);cv.setUint32(20,data.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,nb.length,true);cv.setUint32(42,off,true);
    central.push(c,nb);off+=30+nb.length+data.length;}
  const cd=cat(central);const e=new Uint8Array(22);const ev=dv(e);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,cd.length,true);ev.setUint32(16,off,true);
  return cat([...local,cd,e]);}

// part names a model offers ("$Name" entries), for the render object's Special Name
function specialNames(m){const out=[];for(let i=0;i<m.length-2;i++){if(m[i]===36&&(i==0||m[i-1]===0)){let e=i+1;while(e<m.length&&e-i<64&&((m[e]>=48&&m[e]<=57)||(m[e]>=65&&m[e]<=90)||(m[e]>=97&&m[e]<=122)||m[e]===95))e++;
  if(m[e]===0&&e-i>3){const s=latin(m,i+1,e);if(!out.includes(s))out.push(s);}}}
  return out.length?out:objectNames(m);}
// a .gsc without "$Name" entries names its objects as length-prefixed strings (Hat_CloneTrooperEpisodeIII); background
// characters draw nothing for "[All Specials]", so the render object needs one of these. Most-used first, materials (_Mat) left out.
function objectNames(m){const seen=new Map();const isId=(c)=>(c>=48&&c<=57)||(c>=65&&c<=90)||(c>=97&&c<=122)||c===95;
  for(let i=1;i<m.length-4;i++){const c=m[i];if(!((c>=65&&c<=90)||(c>=97&&c<=122))||isId(m[i-1]))continue;let e=i;while(e<m.length&&e-i<64&&isId(m[e]))e++;
    if(m[e]!==0||e-i<4)continue;const s=latin(m,i,e);if(/_mat$|shader|string|texture|shadow|impostor/i.test(s)||s===s.toLowerCase()){i=e;continue;}
    const prefixed=m[i-1]===e-i+1;const k=seen.get(s)||{n:0,prefixed:false,at:i};k.n++;k.prefixed=k.prefixed||prefixed;seen.set(s,k);i=e;}
  return [...seen].filter(([,k])=>k.prefixed).sort((a,b)=>b[1].n-a[1].n||a[1].at-b[1].at).map(([s])=>s);}

const unhex=(h)=>{const c=h.replace(/\s+/g,'');const o=new Uint8Array(c.length>>1);for(let i=0;i<o.length;i++)o[i]=parseInt(c.substr(2*i,2),16);return o;};
return {renameNode,hiddenBody,lookOf,lookWrites,lookFields,itemRenderPairs,itemExtras,gscNodeNames,nodeNameAt,companionDir,bodyIds,bodyTexIds,dualHands,unhex,latin,graft,graftable,Schema,objtable,Dec,Deps,readCharacter,apply,retargetHeader,headerId,modelStem,renameInHeader,soundPairs,animSet,itemsOf,itemHandles,mergeClasses,saberColours,saberWrites,itemPairs,verify,retargetTexture,wrapBC7,encodeBC7,bleedHidden,bc7size,zip,crc32,selfPath,srgb,lin,BODY_IDS,BODY_TEX_IDS,specialNames,enc,find,cat,rand16};
})();
if(typeof module!='undefined')module.exports=PF;
