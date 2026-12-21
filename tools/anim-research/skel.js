const M=require('/home/claude/reomp/tools/minifig-viewer/model.js');const fs=require('fs');
const u8=new Uint8Array(fs.readFileSync(process.argv[2]));const m=M.parseModel(u8.buffer.slice(u8.byteOffset,u8.byteOffset+u8.length));
(m.bones||[]).forEach((b,i)=>console.log(i,b.name,'parent',b.parent,'pos',[...b.world.slice(12,15)].map(v=>v.toFixed(3)).join(',')));
