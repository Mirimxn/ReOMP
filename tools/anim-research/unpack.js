// unpack raw (still packed) DAT entries copied by extract-anims.ps1, using copied.tsv for sizes
global.self=global;global.atob=(s)=>Buffer.from(s,'base64').toString('latin1');eval(require('fs').readFileSync('/home/claude/reomp/tools/minifig-viewer/ooz_wasm.js','utf8').replace('const OOZ_WASM','global.OOZ_WASM'));const fs=require('fs'),path=require('path');
const V='/home/claude/reomp/tools/minifig-viewer/';const DAT=require(V+'gamedat.js');
const root='/mnt/user-data/uploads/legomodding/anim-tool/anim-research/';
const man=new Map(fs.readFileSync(root+'copied.tsv','utf8').trim().split('\n').map(l=>l.split('\t')).map(a=>[a[1],{size:+a[2],zsize:+a[3],packed:+a[4]}]));
(async()=>{for(const f of require('child_process').execSync('find '+root+'raw -name "*.raw"').toString().trim().split('\n')){
  const rel=f.slice((root+'raw/').length,-4);const m=man.get(rel);const raw=new Uint8Array(fs.readFileSync(f));
  const fake={slice:(a,b)=>({arrayBuffer:async()=>raw.slice(a,b).buffer})};
  try{const out=await DAT.read(fake,{offset:0,size:m.size,zsize:m.zsize,packed:m.packed});const o='/home/claude/anim/files/'+rel;fs.mkdirSync(path.dirname(o),{recursive:true});fs.writeFileSync(o,out);console.log('ok',rel,out.length);}
  catch(e){console.log('FAIL',rel,e.message);}}})();
