<script>
const SLOT_INFO=[
  ['head','Head','#e3b48a',/HEAD|FACE/],['body_front','Torso front','#f2f2f0',/BODY.*FRONT|TORSO.*FRONT|FRONT/],['body_back','Torso back','#f2f2f0',/BODY.*BACK|TORSO.*BACK|BACK/],
  ['arm_l','Left arm','#f2f2f0',/ARM.*LEFT|LEFT.*ARM/],['arm_r','Right arm','#f2f2f0',/ARM.*RIGH?T|RIGH?T.*ARM/],
  ['hand_r','Right hand','#1b1b1b',/HAND.*RIGH?T|RIGH?T.*HAND/],['hand_l','Left hand','#1b1b1b',/HAND/],['hips','Hips','#f2f2f0',/HIP/],['leg_l','Left leg','#f2f2f0',/LEG.*LEFT|LEFT.*LEG/],
  ['leg_r','Right leg','#f2f2f0',/LEG.*RIGH?T|RIGH?T.*LEG/]];
const HIDDEN_SLOTS={waist:'hips',neck:'head'};   // small studs take the colour of their neighbour
// texture kinds a material can hold, and how a file name says which one it is
const MAPS=[['color','Colour',null],['normal','Normal',/(_|\b)(NRM|NORM|NORMAL|NML)(_|\.|\b|$)/i],['brdf','BRDF',/(_|\b)(BRDF|BDRF|ROUGH|SPEC)(_|\.|\b|$)/i],['emission','Emission',/(_|\b)(EMI|EMIS|EMISSIVE|EMISSION|GLOW)(_|\.|\b|$)/i],
  // the decal (print) layer's own maps, used where the print covers the part (hats, helmets)
  ['dnormal','Decal normal',/DECAL.*(NRM|NORM|NORMAL|NML)|(NRM|NORM|NORMAL|NML).*DECAL/i],['dbrdf','Decal BRDF',/DECAL.*(BRDF|BDRF|ROUGH|SPEC)|(BRDF|BDRF|ROUGH|SPEC).*DECAL/i]];
// prefab material fields of each map; the colour's field depends on the base (diffuse_0 or diffuse_1)
const MAP_FIELD={normal:'normal_0',brdf:'specular_0',dnormal:'normal_1',dbrdf:'specular_1'};
const EXPORT_MAPS=['color','normal','brdf','dnormal','dbrdf'];
const fieldOf=(k,ref)=>k=='color'?(ref?ref.field:'diffuse_1'):MAP_FIELD[k];
const WEATHER=/(_|\b)(SAND|SNOW|MUD|WET)(_|\.|\b|$)/i;
const $=(id)=>document.getElementById(id);
const statusEl=$('status');let statusTimer=0;
function say(msg,err){statusEl.textContent=msg;statusEl.hidden=false;statusEl.classList.toggle('err',!!err);clearTimeout(statusTimer);statusTimer=setTimeout(()=>statusEl.hidden=true,err?9000:4500);}

// ---------- renderer: plain WebGL; per material a colour map (base colour + print), normal, BRDF and emission maps, each on either UV set
const canvas=$('view');const gl=canvas.getContext('webgl',{antialias:true,alpha:true});
const VS=`attribute vec3 p;attribute vec3 n;attribute vec2 t0;attribute vec2 t1;attribute vec4 g0;attribute vec4 g1;attribute vec4 vc;
uniform mat4 mvp;uniform mat4 model;varying vec4 vvc;varying vec3 vn;varying vec2 vt0;varying vec2 vt1;varying vec4 vg0;varying vec4 vg1;varying vec3 vw;
void main(){vec4 w=model*vec4(p,1.);vw=w.xyz;vn=mat3(model)*n;vg0=vec4(mat3(model)*g0.xyz,g0.w);vg1=vec4(mat3(model)*g1.xyz,g1.w);vt0=t0;vt1=t1;vvc=vc;gl_Position=mvp*vec4(p,1.);}`;
const FS=`precision mediump float;varying vec4 vvc;varying vec3 vn;varying vec2 vt0;varying vec2 vt1;varying vec4 vg0;varying vec4 vg1;varying vec3 vw;
uniform sampler2D mC,mN,mB,mE,mDN,mDB,mP;uniform vec4 use;uniform vec4 uvs;uniform vec4 flp;uniform vec3 eye;uniform float flatc;uniform vec4 tint;uniform float dxn;uniform float unlit;uniform float cut;
uniform vec3 useD;uniform vec2 uvsD;uniform vec2 flpD;uniform float paint;uniform float fx;uniform float tm;
vec2 pick(float s,float f){vec2 u=s>0.5?vt1:vt0;return f>0.5?vec2(u.x,1.-u.y):u;}
void main(){
  vec4 c=flatc>0.5?tint:texture2D(mC,pick(uvs.x,flp.x));if(flatc<0.5)c.rgb=paint>0.5?vvc.rgb:c.rgb;vec3 base=pow(c.rgb,vec3(2.2));   // a vertex-painted model (classic blasters) shows its own colours, not the item's tint, as in Forge
  // a face's layers (eyes, brows, lips…) are see-through where their picture is: the head shows through
  float alpha=flatc>0.5?tint.a:(cut>0.5?c.a:1.);if(cut>0.5&&alpha<0.02)discard;
  if(unlit>0.5){gl_FragColor=vec4(c.rgb,alpha);return;}
  vec3 N=normalize(vn);float side=gl_FrontFacing?1.:-1.;N*=side;
  if(use.y>0.5){vec4 g=uvs.y>0.5?vg1:vg0;vec3 T=normalize(g.xyz-N*dot(N,g.xyz));vec3 B=cross(N,T)*(g.w<0.?-1.:1.);
    vec3 tn=texture2D(mN,pick(uvs.y,flp.y)).xyz*2.-1.;if(dxn>0.5)tn.y=-tn.y;N=normalize(T*tn.x+B*tn.y+N*max(tn.z,.05));}
  // decal layer: where the print covers the part (its alpha), its own normal and BRDF maps take over
  float dm=useD.z>0.5?texture2D(mP,pick(uvs.x,flp.x)).a:0.;
  if(useD.x>0.5&&dm>0.){vec3 N0=normalize(vn)*side;vec4 g=uvsD.x>0.5?vg1:vg0;vec3 T=normalize(g.xyz-N0*dot(N0,g.xyz));vec3 B=cross(N0,T)*(g.w<0.?-1.:1.);
    vec3 tn=texture2D(mDN,pick(uvsD.x,flpD.x)).xyz*2.-1.;if(dxn>0.5)tn.y=-tn.y;N=normalize(mix(N,normalize(T*tn.x+B*tn.y+N0*max(tn.z,.05)),dm));}
  float rough=.32,spec=1.;
  if(use.z>0.5){vec4 b=texture2D(mB,pick(uvs.z,flp.z));rough=clamp(b.g,.04,1.);spec=b.r;}
  if(useD.y>0.5&&dm>0.){vec4 b=texture2D(mDB,pick(uvsD.y,flpD.y));rough=mix(rough,clamp(b.g,.04,1.),dm);spec=mix(spec,b.r,dm);}
  vec3 V=normalize(eye-vw);vec3 L1=normalize(vec3(-.55,.8,-.9)),L2=normalize(vec3(.7,.5,.8));float hemi=.5+.5*N.y;
  vec3 col=base*(mix(vec3(.28,.30,.34),vec3(.58),hemi)+.95*max(dot(N,L1),0.)+.40*max(dot(N,L2),0.));
  float shin=clamp(2./(rough*rough*rough*rough+1e-3)-2.,2.,512.);vec3 H=normalize(L1+V);
  float fres=.04+.96*pow(1.-max(dot(N,V),0.),5.);
  col+=vec3(.9*spec)*pow(max(dot(N,H),0.),shin)*(shin+8.)/(8.*3.14159)*.25*max(dot(N,L1),0.);col+=vec3(.10*spec)*fres*(1.-rough);
  if(use.w>0.5)col+=pow(texture2D(mE,pick(uvs.w,flp.w)).rgb,vec3(2.2));
  vec3 o=pow(col,vec3(1./2.2));
  // the game's two looks for spirits and projections: a Force ghost (its materials remapped to a pale glowing blue,
  // see-through) and a hologram (blue, rim-lit, horizontal scan lines and grain); approximations of the game's shaders
  if(fx>0.5){float lum=dot(o,vec3(.3,.59,.11));float rim=pow(1.-abs(dot(normalize(vn)*side,V)),2.5);
    if(fx<1.5){o=mix(vec3(.45,.68,1.)*(.55+.6*lum),vec3(.85,.95,1.),rim*.8);alpha*=.55+.35*rim;}
    else{float ln=.72+.28*step(.5,fract(vw.y*160.-tm*1.5));float gr=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233))+tm)*43758.5);
      o=(vec3(.25,.62,1.)*(.35+.9*lum)+vec3(.5,.85,1.)*rim)*ln*(.9+.2*gr);alpha*=(.45+.45*rim)*ln;}}
  gl_FragColor=vec4(o,alpha);}`;
let prog,loc,uni,whiteTex,flatNormalTex;
function initGL(){
  const sh=(type,src)=>{const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
  prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,VS));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(prog);
  if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(prog));gl.useProgram(prog);
  loc={};for(const a of ['p','n','t0','t1','g0','g1','vc'])loc[a]=gl.getAttribLocation(prog,a);
  uni={};for(const u of ['mvp','model','eye','flatc','unlit','cut','tint','mC','mN','mB','mE','mDN','mDB','mP','use','uvs','flp','dxn','useD','uvsD','flpD','paint','fx','tm'])uni[u]=gl.getUniformLocation(prog,u);
  gl.uniform1i(uni.mC,0);gl.uniform1i(uni.mN,1);gl.uniform1i(uni.mB,2);gl.uniform1i(uni.mE,3);gl.uniform1i(uni.mDN,4);gl.uniform1i(uni.mDB,5);gl.uniform1i(uni.mP,6);
  const one=(rgba)=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(rgba));return t;};
  whiteTex=one([255,255,255,255]);flatNormalTex=one([128,128,255,255]);
  gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.frontFace(gl.CW);   // the mirrored view turns the winding round
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);}
try{if(gl)initGL();else say('This browser cannot show 3D: WebGL is turned off or unavailable.',true);}catch(e){say('3D setup failed: '+e.message,true);}
// vertex normals from the faces; corners split for their UVs (a mesh unwrapped face by face, as Blender's smart UV
// project leaves it) are smoothed across by position, within 60 degrees, as the normals stored in the model are
function normals(pos,idx){const nv=pos.length/3,n=new Float32Array(pos.length),nf=idx.length/3,fn=new Float32Array(nf*3);
  for(let f=0;f<nf;f++){const a=idx[f*3]*3,b=idx[f*3+1]*3,c=idx[f*3+2]*3;
    const ux=pos[b]-pos[a],uy=pos[b+1]-pos[a+1],uz=pos[b+2]-pos[a+2],vx=pos[c]-pos[a],vy=pos[c+1]-pos[a+1],vz=pos[c+2]-pos[a+2];
    fn[f*3]=uy*vz-uz*vy;fn[f*3+1]=uz*vx-ux*vz;fn[f*3+2]=ux*vy-uy*vx;}
  const key=(v)=>Math.round(pos[v*3]*1e4)+','+Math.round(pos[v*3+1]*1e4)+','+Math.round(pos[v*3+2]*1e4);
  const at=new Map(),own=Array.from({length:nv},()=>[]);
  for(let f=0;f<nf;f++)for(let j=0;j<3;j++){const v=idx[f*3+j];own[v].push(f);const k=key(v);let l=at.get(k);if(!l)at.set(k,l=[]);l.push(f);}
  const unit=(f)=>{const x=fn[f*3],y=fn[f*3+1],z=fn[f*3+2],l=Math.hypot(x,y,z)||1;return [x/l,y/l,z/l];};
  for(let v=0;v<nv;v++){if(!own[v].length)continue;let ox=0,oy=0,oz=0;for(const f of own[v]){ox+=fn[f*3];oy+=fn[f*3+1];oz+=fn[f*3+2];}
    const ol=Math.hypot(ox,oy,oz)||1;ox/=ol;oy/=ol;oz/=ol;let x=0,y=0,z=0;
    for(const f of new Set(at.get(key(v)))){const u=unit(f);if(u[0]*ox+u[1]*oy+u[2]*oz<0.5&&!own[v].includes(f))continue;x+=fn[f*3];y+=fn[f*3+1];z+=fn[f*3+2];}
    const l=Math.hypot(x,y,z)||1;n[v*3]=x/l;n[v*3+1]=y/l;n[v*3+2]=z/l;}
  return n;}
function tangents(pos,nrm,uv,idx){const nv=pos.length/3,t=new Float32Array(nv*3),b=new Float32Array(nv*3),out=new Float32Array(nv*4);
  for(let i=0;i<idx.length;i+=3){const ia=idx[i],ib=idx[i+1],ic=idx[i+2];
    const e1=[pos[ib*3]-pos[ia*3],pos[ib*3+1]-pos[ia*3+1],pos[ib*3+2]-pos[ia*3+2]],e2=[pos[ic*3]-pos[ia*3],pos[ic*3+1]-pos[ia*3+1],pos[ic*3+2]-pos[ia*3+2]];
    const du1=uv[ib*2]-uv[ia*2],dv1=uv[ib*2+1]-uv[ia*2+1],du2=uv[ic*2]-uv[ia*2],dv2=uv[ic*2+1]-uv[ia*2+1];const det=du1*dv2-du2*dv1;if(Math.abs(det)<1e-12)continue;const r=1/det;
    for(const k of [ia,ib,ic])for(let c=0;c<3;c++){t[k*3+c]+=(e1[c]*dv2-e2[c]*dv1)*r;b[k*3+c]+=(e2[c]*du1-e1[c]*du2)*r;}}
  for(let k=0;k<nv;k++){const N=[nrm[k*3],nrm[k*3+1],nrm[k*3+2]];let T=[t[k*3],t[k*3+1],t[k*3+2]];const d=dot3(N,T);T=norm3([T[0]-N[0]*d,T[1]-N[1]*d,T[2]-N[2]*d]);
    const w=dot3(cross3(N,T),[b[k*3],b[k*3+1],b[k*3+2]])<0?-1:1;out.set([T[0],T[1],T[2],w],k*4);}return out;}
function buf(data,target){const t=target||gl.ARRAY_BUFFER;const b=gl.createBuffer();gl.bindBuffer(t,b);gl.bufferData(t,data,gl.STATIC_DRAW);return b;}
function geom(pos,uv0,uv1,idx,col){if(!gl||!prog)return null;const n=normals(pos,idx);
  return {p:buf(pos),n:buf(n),t0:buf(uv0),t1:buf(uv1||uv0),g0:buf(tangents(pos,n,uv0,idx)),g1:buf(tangents(pos,n,uv1||uv0,idx)),i:buf(idx,gl.ELEMENT_ARRAY_BUFFER),count:idx.length,vc:col?buf(col):null};}
const sub3=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
  cross3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm3=(a)=>{const l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];};
const M={mul(a,b){const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}return o;},
  persp(f,asp,n,fr){const t=1/Math.tan(f/2),o=new Float32Array(16);o[0]=t/asp;o[5]=t;o[10]=(fr+n)/(n-fr);o[11]=-1;o[14]=2*fr*n/(n-fr);return o;},
  look(e,c,u){const z=norm3(sub3(e,c)),x=norm3(cross3(u,z)),y=cross3(z,x);return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot3(x,e),-dot3(y,e),-dot3(z,e),1]);},
  model(ry,tx,ty,tz){const c=Math.cos(ry),s=Math.sin(ry);return new Float32Array([c,0,-s,0,0,1,0,0,s,0,c,0,tx*c+tz*s,ty,-tx*s+tz*c,1]);}};
const cam={az:Math.PI+0.18,el:0.14,dist:1.2,tgt:[0,0.19,0]};let figRot=0,spinning=false;
function view(dir){cam.az=dir>0?Math.PI+0.18:0.18;cam.el=0.14;cam.dist=1.2;cam.tgt=[0,0.19,0];figRot=0;}
let disc=null;
function hexRGB(h){const v=parseInt(h.slice(1),16);return [(v>>16&255)/255,(v>>8&255)/255,(v&255)/255];}
function bindMaps(s){const use=[1,0,0,0],uvs=[0,0,0,0],flp=[0,0,0,0];gl.uniform1f(uni.cut,s.cutout?1:0);
  MAPS.slice(0,4).forEach(([k],i)=>{const m=s.maps[k];gl.activeTexture(gl.TEXTURE0+i);
    if(k=='color'){gl.bindTexture(gl.TEXTURE_2D,colorTex(s));}else if(m.img){gl.bindTexture(gl.TEXTURE_2D,mapTex(m));use[i]=1;}else gl.bindTexture(gl.TEXTURE_2D,k=='normal'?flatNormalTex:whiteTex);
    uvs[i]=m.uv;flp[i]=m.flip?1:0;});
  // decal maps on units 4 and 5, the print itself (for where it covers) on 6
  const dn=s.maps.dnormal,db=s.maps.dbrdf,pr=s.maps.color;const useD=[0,0,0];
  gl.activeTexture(gl.TEXTURE4);if(dn.img){gl.bindTexture(gl.TEXTURE_2D,mapTex(dn));useD[0]=1;}else gl.bindTexture(gl.TEXTURE_2D,flatNormalTex);
  gl.activeTexture(gl.TEXTURE5);if(db.img){gl.bindTexture(gl.TEXTURE_2D,mapTex(db));useD[1]=1;}else gl.bindTexture(gl.TEXTURE_2D,whiteTex);
  gl.activeTexture(gl.TEXTURE6);if(pr.img&&(dn.img||db.img)){gl.bindTexture(gl.TEXTURE_2D,mapTex(pr));useD[2]=1;}else gl.bindTexture(gl.TEXTURE_2D,whiteTex);
  gl.uniform4fv(uni.use,use);gl.uniform4fv(uni.uvs,uvs);gl.uniform4fv(uni.flp,flp);gl.uniform1f(uni.dxn,s.maps.normal.dx?1:0);
  gl.uniform3fv(uni.useD,useD);gl.uniform2fv(uni.uvsD,[dn.uv,db.uv]);gl.uniform2fv(uni.flpD,[dn.flip?1:0,db.flip?1:0]);}
function drawMesh(g,mvp,model,eye,surf,flatColor){if(!g)return;
  gl.uniformMatrix4fv(uni.mvp,false,mvp);gl.uniformMatrix4fv(uni.model,false,model);gl.uniform3fv(uni.eye,eye);
  gl.uniform1f(uni.paint,g.vc?1:0);
  if(surf){gl.uniform1f(uni.flatc,0);bindMaps(surf);}
  else{gl.uniform1f(uni.flatc,1);gl.uniform1f(uni.cut,0);gl.uniform4fv(uni.tint,flatColor);gl.uniform4fv(uni.use,[1,0,0,0]);}
  for(const [k,sz] of [['p',3],['n',3],['t0',2],['t1',2],['g0',4],['g1',4]]){if(loc[k]<0)continue;gl.bindBuffer(gl.ARRAY_BUFFER,g[k]);gl.enableVertexAttribArray(loc[k]);gl.vertexAttribPointer(loc[k],sz,gl.FLOAT,false,0,0);}
  if(loc.vc>=0){if(g.vc){gl.bindBuffer(gl.ARRAY_BUFFER,g.vc);gl.enableVertexAttribArray(loc.vc);gl.vertexAttribPointer(loc.vc,4,gl.FLOAT,false,0,0);}
    else{gl.disableVertexAttribArray(loc.vc);gl.vertexAttrib4f(loc.vc,1,1,1,1);}}
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,g.i);gl.drawElements(gl.TRIANGLES,g.count,gl.UNSIGNED_SHORT,0);}
function frame(){requestAnimationFrame(frame);drawFrame();drawOutline();readPick();}
// the selected part or body piece: an outline. The piece is drawn again, pushed out along its normals and a little
// away from the eye, in one colour: only its rim shows around the piece (whatever the faces' winding)
let outProg=null,outLoc=null,outU=null;
function drawOutline(){if(!gl||!lastView||!target||!target.ref||pendingPick)return;const ref=target.ref;const {vp,dy}=lastView;
  const items=[];
  if(parts.includes(ref)){if(ref.visible){const mp=partMatrix(ref,dy);ref.meshes.forEach((g,i)=>{if(pieceShown(ref,i)&&!(ref.pieceMat&&ref.pieceMat[i]==='hide'))items.push([g,mp]);});}}
  else if(showBody())for(const m of bodyMeshes){if(slots[m.follows||slotFor(m.slot)]!==ref)continue;const onHead=m.slot=='head'||m.slot=='neck';if(onHead&&headMode=='hidden')continue;if(CH&&CH.hidden.has(m.follows||m.slot))continue;
    items.push([m.g,M.model(figRot,0,(onHead?dy:0)+liftAt(SLOT_LEVEL[m.slot]||0),0)]);}
  if(!items.length)return;
  if(!outProg){const sh=(t,src)=>{const o=gl.createShader(t);gl.shaderSource(o,src);gl.compileShader(o);return o;};outProg=gl.createProgram();
    gl.attachShader(outProg,sh(gl.VERTEX_SHADER,'attribute vec3 p;attribute vec3 n;uniform mat4 mvp;uniform float w;uniform float zp;void main(){gl_Position=mvp*vec4(p+normalize(n+vec3(1e-6))*w,1.);gl_Position.z+=zp*gl_Position.w;}'));
    gl.attachShader(outProg,sh(gl.FRAGMENT_SHADER,'precision mediump float;void main(){gl_FragColor=vec4(1.,.55,.1,1.);}'));gl.linkProgram(outProg);
    outLoc={p:gl.getAttribLocation(outProg,'p'),n:gl.getAttribLocation(outProg,'n')};outU={mvp:gl.getUniformLocation(outProg,'mvp'),w:gl.getUniformLocation(outProg,'w'),zp:gl.getUniformLocation(outProg,'zp')};}
  gl.useProgram(outProg);for(let i=0;i<8;i++)gl.disableVertexAttribArray(i);
  // depth: 8 mm behind at the eye's distance (near plane 0.01)
  gl.uniform1f(outU.w,0.0009*Math.max(0.4,cam.dist));gl.uniform1f(outU.zp,2*0.01*0.008/(cam.dist*cam.dist));
  for(const [g,model] of items){if(!g||!g.n)continue;gl.uniformMatrix4fv(outU.mvp,false,M.mul(vp,model));
    gl.bindBuffer(gl.ARRAY_BUFFER,g.p);gl.enableVertexAttribArray(outLoc.p);gl.vertexAttribPointer(outLoc.p,3,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ARRAY_BUFFER,g.n);gl.enableVertexAttribArray(outLoc.n);gl.vertexAttribPointer(outLoc.n,3,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,g.i);gl.drawElements(gl.TRIANGLES,g.count,gl.UNSIGNED_SHORT,0);}
  gl.disableVertexAttribArray(outLoc.p);gl.disableVertexAttribArray(outLoc.n);gl.useProgram(prog);}
function drawFrame(){if(!gl||!prog)return;
  const dpr=Math.min(2,window.devicePixelRatio||1),w=Math.max(1,Math.round(canvas.clientWidth*dpr)),h=Math.max(1,Math.round(canvas.clientHeight*dpr));
  if(canvas.width!=w||canvas.height!=h){canvas.width=w;canvas.height=h;}
  gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  // while the pipette is out the view shows the colours themselves, without light and shade, so that is what it takes
  gl.useProgram(prog);gl.uniform1f(uni.unlit,(pendingPick||screenPicking)?1:0);gl.uniform1f(uni.fx,0);
  if(spinning)figRot+=0.006;
  const eye=[cam.tgt[0]+cam.dist*Math.cos(cam.el)*Math.sin(cam.az),cam.tgt[1]+cam.dist*Math.sin(cam.el),cam.tgt[2]+cam.dist*Math.cos(cam.el)*Math.cos(cam.az)];
  // the game's coordinates are left-handed: mirror the screen so left and right match the game
  const pr=M.persp(30*Math.PI/180,w/h,0.01,20);pr[0]=-pr[0];const vp=M.mul(pr,M.look(eye,cam.tgt,[0,1,0]));
  if(!disc){const k=48,pos=[0,-0.001,0],uv=[0,0],idx=[];for(let i=0;i<=k;i++){const a=i/k*Math.PI*2;pos.push(Math.cos(a)*0.3,-0.001,Math.sin(a)*0.3);uv.push(0,0);if(i)idx.push(0,i,i+1);}
    disc=geom(new Float32Array(pos),new Float32Array(uv),null,new Uint16Array(idx));}
  const m0=M.model(0,0,0,0);gl.depthMask(false);drawMesh(disc,M.mul(vp,m0),m0,eye,null,[0,0,0,0.10]);gl.depthMask(true);
  if(!(pendingPick||screenPicking)){gl.uniform1f(uni.fx,charLook=='ghost'?1:charLook=='hologram'?2:0);gl.uniform1f(uni.tm,performance.now()/1000%600);}
  const mb=M.model(figRot,0,0,0),mvpb=M.mul(vp,mb);const dy=headMode=='up'?HEAD_UP:0;lastView={vp,dy,w,h};
  const hid=CH?CH.hidden:null;
  for(const m of bodyMeshes){if(!showBody())continue;const onHead=m.slot=='head'||m.slot=='neck';if(onHead&&headMode=='hidden')continue;if(hid&&hid.has(m.follows||m.slot))continue;
    const mm=M.model(figRot,0,(onHead?dy:0)+liftAt(SLOT_LEVEL[m.slot]||0),0),mvp=M.mul(vp,mm);
    if(m.follows){const c=hexRGB(slots[m.follows].surface.color);drawMesh(m.g,mvp,mm,eye,null,[c[0],c[1],c[2],1]);}
    else drawMesh(m.g,mvp,mm,eye,slots[slotFor(m.slot)].surface);}
  for(const p of parts){if(!p.visible||(faceOff()&&isFacePart(p)))continue;const mp=partMatrix(p,dy),mvp=M.mul(vp,mp);p.meshes.forEach((g,i)=>{const m=p.pieceMat&&p.pieceMat[i];if(m==='hide'||!pieceShown(p,i))return;drawMesh(g,mvp,mp,eye,m?m.surface:p.surface);});}
  if(showItems())for(const pr of props){const mp=propMatrix(pr),mvp=M.mul(vp,mp);
    if(pr.saber){const c=CH&&saberRGB(pr.saber);if(c)drawMesh(pr.meshes[0],mvp,mp,eye,null,[c[0],c[1],c[2],1]);continue;}
    pr.meshes.forEach((g,i)=>{const m=pr.pieceMat&&pr.pieceMat[i];if(m==='hide'||!pieceShown(pr,i))return;drawMesh(g,mvp,mp,eye,m?m.surface:pr.surface);});}}
function showItems(){const c=document.getElementById('showItems');return !c||c.checked;}
// droid bodies carry several tops: show the one the character uses (custom_astromech_hat_a … in its prefab)
function pieceShown(p,i){const pc=p.model&&p.model.pieces[i];if(!pc||!pc.variant)return true;const vs=p.model.variants;
  let want=(CH&&CH.droidTop)||'A';if(!vs.includes(want))want=vs[0];return pc.variant==want;}
function partLift(p,dy){return (followsHead(p)?dy:0)+liftAt(levelOfPart(p));}
function partMatrix(p,dy){const m=M.model(figRot,p.place.x,p.place.y-(p.bakedLift||0)+partLift(p,dy),p.place.z);return p.fit?M.mul(m,p.fit.mat):m;}
// ---------- pipette: next to each colour box. It takes a colour from the 3D view (the colours themselves, without
// light and shade), from anything in the menus (another colour box, a swatch) or, where the browser offers its screen
// pipette (EyeDropper), from anywhere on the screen, outside the window too.
let picking=null,pendingPick=null,screenPicking=false;
const PIPETTE_SVG='<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 3.5a2.1 2.1 0 0 1 3 0l2 2a2.1 2.1 0 0 1 0 3L18 11l1 1-1.5 1.5-6-6L13 6l1 1z"/><path d="M12 8 4.5 15.5 4 20l4.5-.5L16 12"/></svg>';
function pipette(col){const b=document.createElement('button');b.className='icon pip';b.type='button';b.innerHTML=PIPETTE_SVG;
  b.title='Pipette: click here, then on the model (its colour without light and shade), on another colour in the menus'+(window.EyeDropper?', or anywhere on the screen':'');
  b.setAttribute('aria-label','Pick '+(col.getAttribute('aria-label')||'colour')+' with the pipette');
  b.onclick=async(e)=>{e.stopPropagation();
    if(window.EyeDropper){screenPicking=true;
      try{const r=await new EyeDropper().open();screenPicking=false;return setPicked(col,r.sRGBHex);}
      catch(err){screenPicking=false;if(err&&err.name=='AbortError')return say('Picking cancelled.');}}   // not offered here: the page's own pipette
    picking=col;document.body.classList.add('picking');say('Click the model or a colour in the menus to take it (Esc cancels).');};
  return b;}
function setPicked(col,hex){col.value=hex;col.dispatchEvent(new Event('input',{bubbles:true}));col.dispatchEvent(new Event('change',{bubbles:true}));say('Colour '+hex+' picked.');}
function endPick(){picking=null;document.body.classList.remove('picking');}
canvas.addEventListener('pointerdown',(e)=>{if(!picking)return;e.stopImmediatePropagation();e.preventDefault();
  const r=canvas.getBoundingClientRect();pendingPick={col:picking,x:Math.round((e.clientX-r.left)*canvas.width/r.width),y:Math.round((r.bottom-e.clientY)*canvas.height/r.height)};endPick();},true);
// a click in the menus takes the colour of what was clicked: a colour box's value, or the first colour behind the spot
const cssHex=(c)=>{const m=/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(c);if(!m||(m[4]!==undefined&&+m[4]<0.05))return null;
  return '#'+[m[1],m[2],m[3]].map(v=>Math.round(+v).toString(16).padStart(2,'0')).join('');};
function menuColour(el){if(el.matches&&el.matches('input[type=color]'))return el.value;
  for(let n=el;n&&n!==document.documentElement;n=n.parentElement){const h=cssHex(getComputedStyle(n).backgroundColor);if(h)return h;}return null;}
for(const t of ['pointerdown','mousedown','click'])document.addEventListener(t,(e)=>{if(!picking||e.target===canvas||(e.target.closest&&e.target.closest('button.pip')))return;
  e.preventDefault();e.stopImmediatePropagation();if(t!=='click')return;
  const col=picking;endPick();const h=menuColour(e.target);if(h)setPicked(col,h);else say('No colour there.',true);},true);
window.addEventListener('keydown',(e)=>{if(picking&&e.key=='Escape'){endPick();say('Picking cancelled.');}});
// read right after drawing, while the frame is still in the buffer
function readPick(){if(!pendingPick||!gl)return;const {col,x,y}=pendingPick;pendingPick=null;const px=new Uint8Array(4);gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
  if(px[3]<128)return say('That spot is empty: click on the model.',true);
  // the canvas is drawn with premultiplied alpha
  const c=[0,1,2].map(i=>Math.min(255,Math.round(px[i]*255/px[3])));setPicked(col,'#'+c.map(v=>v.toString(16).padStart(2,'0')).join(''));}
// orbit: drag to turn, wheel or pinch to zoom, shift-drag (or right-drag) to move up and down
const ptrs=new Map();let lastPinch=0,downAt=null;
canvas.addEventListener('pointerdown',(e)=>{canvas.setPointerCapture(e.pointerId);ptrs.set(e.pointerId,[e.clientX,e.clientY,e.shiftKey||e.button==2]);downAt=ptrs.size==1&&e.button==0?[e.clientX,e.clientY]:null;});
const endPtr=(e)=>{if(e.type=='pointerup'&&downAt&&ptrs.size==1&&Math.hypot(e.clientX-downAt[0],e.clientY-downAt[1])<5){const hit=pickAt(e.clientX,e.clientY);if(hit)select(hit);}
  ptrs.delete(e.pointerId);lastPinch=0;downAt=null;};canvas.addEventListener('pointerup',endPtr);canvas.addEventListener('pointercancel',endPtr);
canvas.addEventListener('contextmenu',(e)=>e.preventDefault());
canvas.addEventListener('pointermove',(e)=>{if(!ptrs.has(e.pointerId))return;const [x,y,pan]=ptrs.get(e.pointerId);const dx=e.clientX-x,dy=e.clientY-y;ptrs.set(e.pointerId,[e.clientX,e.clientY,pan]);
  if(ptrs.size==2){const [a,b]=[...ptrs.values()];const d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(lastPinch)cam.dist=Math.min(3,Math.max(0.15,cam.dist*lastPinch/d));lastPinch=d;return;}
  if(pan){cam.tgt[1]=Math.min(0.6,Math.max(-0.1,cam.tgt[1]+dy*0.001*cam.dist));return;}
  cam.az+=dx*0.008;cam.el=Math.min(1.45,Math.max(-1.2,cam.el+dy*0.006));});
canvas.addEventListener('wheel',(e)=>{e.preventDefault();cam.dist=Math.min(3,Math.max(0.15,cam.dist*Math.exp(e.deltaY*0.001)));},{passive:false});
// ---------- click a part or body piece in the view to select it
let lastView=null,pickProg=null,pickLoc=null,pickU=null,pickFB=null,pickSize=[0,0],pickRB=null,pickTx=null;
const showBody=()=>!CH||!!CH.C.body;
function pickAt(cx,cy){if(!gl||!lastView)return null;const {vp,dy,w,h}=lastView;
  if(!pickProg){const sh=(t,src)=>{const o=gl.createShader(t);gl.shaderSource(o,src);gl.compileShader(o);return o;};pickProg=gl.createProgram();
    gl.attachShader(pickProg,sh(gl.VERTEX_SHADER,'attribute vec3 p;uniform mat4 mvp;void main(){gl_Position=mvp*vec4(p,1.);}'));
    gl.attachShader(pickProg,sh(gl.FRAGMENT_SHADER,'precision mediump float;uniform vec4 c;void main(){gl_FragColor=c;}'));gl.linkProgram(pickProg);
    pickLoc=gl.getAttribLocation(pickProg,'p');pickU={mvp:gl.getUniformLocation(pickProg,'mvp'),c:gl.getUniformLocation(pickProg,'c')};}
  if(!pickFB||pickSize[0]!=w||pickSize[1]!=h){pickFB=pickFB||gl.createFramebuffer();pickTx=pickTx||gl.createTexture();pickRB=pickRB||gl.createRenderbuffer();
    gl.bindTexture(gl.TEXTURE_2D,pickTx);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER,pickRB);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,pickFB);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,pickTx,0);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,pickRB);pickSize=[w,h];}
  gl.bindFramebuffer(gl.FRAMEBUFFER,pickFB);gl.viewport(0,0,w,h);gl.disable(gl.BLEND);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.useProgram(pickProg);for(let i=0;i<8;i++)gl.disableVertexAttribArray(i);gl.enableVertexAttribArray(pickLoc);
  const hits=[null];const draw=(g,model,ref)=>{if(!g)return;hits.push(ref);const id=hits.length-1;
    gl.uniformMatrix4fv(pickU.mvp,false,M.mul(vp,model));gl.uniform4f(pickU.c,(id&255)/255,(id>>8&255)/255,0,1);
    gl.bindBuffer(gl.ARRAY_BUFFER,g.p);gl.vertexAttribPointer(pickLoc,3,gl.FLOAT,false,0,0);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,g.i);gl.drawElements(gl.TRIANGLES,g.count,gl.UNSIGNED_SHORT,0);};
  if(showBody())for(const m of bodyMeshes){const onHead=m.slot=='head'||m.slot=='neck';if(onHead&&headMode=='hidden')continue;if(CH&&CH.hidden.has(m.follows||m.slot))continue;
    draw(m.g,M.model(figRot,0,(onHead?dy:0)+liftAt(SLOT_LEVEL[m.slot]||0),0),slots[m.follows||slotFor(m.slot)]);}
  for(const p of parts){if(!p.visible||(faceOff()&&isFacePart(p)))continue;const mp=partMatrix(p,dy);p.meshes.forEach((g,i)=>{if(pieceShown(p,i))draw(g,mp,p);});}
  const r=canvas.getBoundingClientRect();const x=Math.round((cx-r.left)*w/r.width),y=Math.round(h-(cy-r.top)*h/r.height);const px=new Uint8Array(4);gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.useProgram(prog);gl.enable(gl.BLEND);gl.disableVertexAttribArray(pickLoc);
  return px[3]?hits[px[0]+(px[1]<<8)]||null:null;}
// select a body slot or a part: it becomes where textures go, and its row opens in the panel
// (it is outlined in the view; the menu stays where it is, its row only marked)
function select(ref){const isPart=parts.includes(ref);setTarget({ref,el:null});renderBodyRows();renderParts();
  say((isPart?ref.name:ref.label)+' selected: textures you load now go to it.');}
// how the character is drawn: as itself, as a Force ghost or as a hologram (PF.lookOf reads it from the prefab; the choice is exported)

let charLook='regular';
function detectLook(bytes,C){if(C)try{return PF.lookOf(C);}catch(e){}const t=new TextDecoder('latin1').decode(bytes);return /material_remap_ghost/i.test(t)?'ghost':/hologram_character/i.test(t)?'hologram':'regular';}
function setLook(v){charLook=v;const sel=$('look');if(sel)sel.value=v;}
$('look').onchange=e=>setLook(e.target.value);
$('spin').onclick=()=>{spinning=!spinning;$('spin').setAttribute('aria-pressed',spinning);$('spin').classList.toggle('primary',spinning);};
$('front').onclick=()=>view(1);$('back').onclick=()=>view(-1);

// ---------- materials: base colour + print in the colour map, then optional normal, BRDF and emission maps
const pot=(v)=>{let p=4;while(p<v&&p<1024)p*=2;return p;};
function makeSurface(color,hasUV1){const maps={};for(const [k] of MAPS)maps[k]={img:null,name:'',uv:(k!='color'&&hasUV1)?1:0,uvDef:(k!='color'&&hasUV1)?1:0,flip:false,glTex:null,dirty:true,dx:true,src:null,game:null,cleared:false};
  const c=document.createElement('canvas');c.width=c.height=4;const s={color,maps,canvas:c,glTex:null,dirty:true};paintColor(s);return s;}
function opaque(img){if(img._opaque!=null)return img._opaque;const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');g.drawImage(img,0,0,64,64);
  const d=g.getImageData(0,0,64,64).data;let t=0;for(let i=3;i<d.length;i+=4)if(d[i]<250)t++;return img._opaque=t<41;}
function paintColor(s){const m=s.maps.color,w=m.img?pot(m.img.width):4,h=m.img?pot(m.img.height):4;s.canvas.width=w;s.canvas.height=h;
  const g=s.canvas.getContext('2d');g.clearRect(0,0,w,h);
  // a face layer keeps its picture's see-through parts (and shows nothing without a picture); other parts sit on their colour
  if(!s.cutout){g.fillStyle=s.color;g.fillRect(0,0,w,h);}
  // a tinted material with a solid picture (B2's shading, Grievous's colours) is the picture times the tint; a picture with see-through parts is a print over the colour
  if(m.img&&!s.cutout&&s.tinted&&opaque(m.img)){g.globalCompositeOperation='multiply';g.drawImage(m.img,0,0,w,h);g.globalCompositeOperation='source-over';}
  else if(m.img)g.drawImage(m.img,0,0,w,h);
  // a tinted face layer: the game multiplies its picture by the tint colour, keeping the picture's see-through parts
  if(s.cutout&&s.tinted&&m.img){g.globalCompositeOperation='multiply';g.fillStyle=s.color;g.fillRect(0,0,w,h);g.globalCompositeOperation='destination-in';g.drawImage(m.img,0,0,w,h);g.globalCompositeOperation='source-over';}
  s.dirty=true;if(s.combos)s.combos.forEach(composeLayers);}
function upload(tex,src){gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);}
function colorTex(s){if(!s.glTex)s.glTex=gl.createTexture();if(s.dirty){upload(s.glTex,s.canvas);s.dirty=false;}else gl.bindTexture(gl.TEXTURE_2D,s.glTex);return s.glTex;}
function potCanvas(img){const w=pot(img.width),h=pot(img.height);if(img.width==w&&img.height==h)return img;const c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').drawImage(img,0,0,w,h);return c;}
function mapTex(m){if(!m.glTex)m.glTex=gl.createTexture();if(m.dirty){upload(m.glTex,potCanvas(m.img));m.dirty=false;}else gl.bindTexture(gl.TEXTURE_2D,m.glTex);return m.glTex;}
// meta: src = the user's file (exported as a new texture), game = a texture the base character already references, cleared = removed on purpose
function setMap(s,kind,img,name,meta={}){const m=s.maps[kind];m.img=img;m.name=name;m.dirty=true;m.src=meta.src||null;m.game=meta.game||null;m.cleared=!!meta.cleared;if(kind=='color')paintColor(s);}
async function loadImage(file){const n=file.name.toLowerCase();const buf=await file.arrayBuffer();let r;
  if(n.endsWith('.dds'))r=parseDDS(buf);else if(n.endsWith('.texture'))r=parseGameTexture(buf);
  else{const bmp=await createImageBitmap(new Blob([buf]));const c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height;c.getContext('2d').drawImage(bmp,0,0);return c;}
  const c=document.createElement('canvas');c.width=r.w;c.height=r.h;c.getContext('2d').putImageData(new ImageData(r.rgba,r.w,r.h),0,0);return c;}
function imgFromURL(url){return new Promise((res,rej)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=i.width;c.height=i.height;c.getContext('2d').drawImage(i,0,0);res(c);};i.onerror=()=>rej(new Error('bad image'));i.src=url;});}

// ---------- head height: some characters lift the neck joint by 1 cm, raising the head and everything on it
const HEAD_UP=0.01;let headMode='normal';
const followsHead=(p)=>(p.fit?HEAD_BONES.test(p.fit.bone):false)||/^(hat|hair|facetex|head|helmet)/i.test(p.entityName||p.name)||/\/(hat|hair|facetex)\//i.test(p.newModel?p.newModel.path:(p.origModel||''));
function setHead(m){headMode=m;for(const b of document.querySelectorAll('#headSeg button'))b.setAttribute('aria-pressed',b.dataset.h==m);
  let note='';if(CH){if(m=='hidden')note='Exported without the minifig head, as Plo Koon and Yoda (the body\'s head layers off) and without the face (hats and hair stay unless you untick them).';else if(!CH.C.neck&&m=='up')note=CH.C.baseName+' has no neck lift to change, so it exports at normal height.';
    else if(CH.C.neck)note='Exported with the head '+(m=='up'?'raised by 1 cm':'at normal height')+' ('+CH.C.neck.entity+' sets the neck lift).';}
  else if(m=='up')note='Up is the height of characters whose neck joint is lifted by 1 cm.';
  $('headNote').textContent=note;}
for(const b of document.querySelectorAll('#headSeg button'))b.onclick=()=>setHead(b.dataset.h);
// arms (and hands) left out, here and in game
let armsHidden=false;
function setArms(h){armsHidden=h;for(const b of document.querySelectorAll('#armsSeg button'))b.setAttribute('aria-pressed',(b.dataset.a=='hidden')==h);if(CH)CH.hidden=hiddenSlots();}
for(const b of document.querySelectorAll('#armsSeg button'))b.onclick=()=>setArms(b.dataset.a=='hidden');
// the face goes with a head hidden here; a character that hides the minifig head already (Plo Koon, Yoda) keeps its own face model
const faceOff=()=>headMode=='hidden'&&!(CH&&CH.origBody&&CH.origBody.head);
const isFacePart=(p)=>/super_face|facetex/i.test((p.newModel&&p.newModel.path)||p.origModel||p.name||'');
// ---------- body
const b64=(s)=>{const bin=atob(s);const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return u.buffer;};
// the torso's print layer (colour picture, decal normal and BRDF) is on UV 1; the base normal and BRDF (normal_0, specular_0) on UV 2
const slots={};for(const [id,label,color] of SLOT_INFO){const sf=makeSurface(color,true);if(/^body_/.test(id))for(const k of ['dnormal','dbrdf']){sf.maps[k].uv=0;sf.maps[k].uvDef=0;}slots[id]={id,label,surface:sf,defColor:color};}
let bodyMeshes=[];const STD_BODY=bodyMeshes;
let props=[],HAND_R=null,HAND_L=null;   // the character's items shown beside it, and where the right hand holds one
// the character's left is +x in the game (LEFT_ARM_DX11 sits at x>0); the stored pieces were named by screen side
const GAME_SIDE={arm_l:'arm_r',arm_r:'arm_l',leg_l:'leg_r',leg_r:'leg_l'};
// pieces: {slot, pos, uv0, uv, idx} typed arrays, from the built-in copy or from the game's super_minifig_dx11.ghg (minifigBody)
function addStdBody(pieces){STD_BODY.length=0;for(const p0 of pieces){const p={...p0,slot:GAME_SIDE[p0.slot]||p0.slot};const {pos,uv0,uv,idx}=p;
  if(p.slot!='hands'){STD_BODY.push({g:geom(pos,uv0,uv,idx),slot:p.slot,follows:HIDDEN_SLOTS[p.slot]||null});continue;}
  // the hands are one piece in the model: split it by side so each hand has its own material (materials 7 and 8)
  for(const [slot,left] of [['hand_l',true],['hand_r',false]]){const keep=[];
    for(let i=0;i<idx.length;i+=3){const cx=pos[idx[i]*3]+pos[idx[i+1]*3]+pos[idx[i+2]*3];if((cx>0)==left)keep.push(idx[i],idx[i+1],idx[i+2]);}
    STD_BODY.push({g:geom(pos,uv0,uv,new Uint16Array(keep)),slot,follows:null});
    if(keep.length){let x=0,y=0,z=0;for(const i of keep){x+=pos[i*3];y+=pos[i*3+1];z+=pos[i*3+2];}const c={x:x/keep.length,y:y/keep.length,z:z/keep.length};if(left)HAND_L=c;else HAND_R=c;}}}}
if(typeof BODY!='undefined')addStdBody(BODY.map(p=>({slot:p.slot,pos:new Float32Array(b64(p.pos)),uv0:new Float32Array(b64(p.uv0)),uv:new Float32Array(b64(p.uv)),idx:new Uint16Array(b64(p.idx))})));
// a character's own minifig-shaped body (customiser, small): each piece goes to the body slot it sits in, judged against its skeleton
function customBody(model){const B={};for(const b of model.bones||[])B[b.name]=b.world;const y=(n,d)=>B[n]?B[n][13]:d;
  const neck=y('Neck',0.289),hips=y('Hips',0.113),lh=B.LeftHand,rh=B.RightHand;const out=[];
  // pieces named after a body part go to that part (super_small: one HAND piece for both hands, one LEGS piece)
  const named=(n)=>{n=(n||'').toUpperCase().replace(/_DX11$/,'');return {HEAD:'head',NECK:'head',HEAD_FRONT:'head',HEAD_BACK:'head',LEFT_ARM:'arm_l',RIGHT_ARM:'arm_r',LEFT_HAND:'hand_l',RIGHT_HAND:'hand_r',HAND:'hand_l',HANDS:'hand_l',
    BODY_FRONT:'body_front',BODY_BACK:'body_back',LEGS:'leg_l',LEFT_LEG:'leg_l',RIGHT_LEG:'leg_r',HIPS:'hips'}[n]||null;};
  for(const pc of model.pieces){const c=[0,1,2].map(i=>(pc.mn[i]+pc.mx[i])/2);let slot=named((model.materials||[])[pc.mat]);
    // a body is coloured by its overrides: its vertex colours (super_small's torso and hands, 0.78–1 grey) are not paint
    if(slot){out.push({g:geom(pc.pos,pc.uv0,model.hasUV1?pc.uv1:pc.uv0,pc.idx,null),slot,follows:null});continue;}
    const near=(h)=>h&&Math.hypot(c[0]-h[12],c[1]-h[13],c[2]-h[14])<0.035;
    if(c[1]>neck-0.004)slot='head';else if(near(lh)||near(rh))slot=c[0]>0?'hand_l':'hand_r';
    else if(Math.abs(c[0])>0.055&&c[1]>hips)slot=c[0]>0?'arm_l':'arm_r';
    else if(Math.abs(c[0])<0.03&&c[1]<hips+0.015&&pc.mx[1]-pc.mn[1]<0.06)slot='hips';
    else if(c[1]>hips)slot=c[2]<0?'body_front':'body_back';   // the face looks along -z
    else slot=c[0]>0?'leg_l':'leg_r';
    out.push({g:geom(pc.pos,pc.uv0,model.hasUV1?pc.uv1:pc.uv0,pc.idx,pc.col),slot,follows:null});}
  // the hips (and waist) are rigid pieces in these bodies
  const mats=model.materials||[];
  for(const pc of model.rigid||[]){const cy=(pc.mn[1]+pc.mx[1])/2;if(/HIPS/i.test(mats[pc.mat]||'')&&cy>hips-0.04&&cy<neck-0.08&&!out.some(o=>o.slot=='hips'&&o.cy==cy)){
    out.push({g:geom(pc.pos,pc.uv0,model.hasUV1?pc.uv1:pc.uv0,pc.idx,pc.col),slot:'hips',follows:null,cy});}}
  return out;}
function slotFor(s){return $('swapLR').checked?({arm_l:'arm_r',arm_r:'arm_l',leg_l:'leg_r',leg_r:'leg_l',hand_l:'hand_r',hand_r:'hand_l'}[s]||s):s;}

// ---------- side panel
let target=null;   // where dropped textures go when the name does not say: {ref (a slot or part), el}
const expanded=new Set();   // which material editors are expanded
function setTarget(t){target=t;document.querySelectorAll('.target').forEach(e=>e.classList.remove('target'));if(t&&t.el)t.el.classList.add('target');}
function btn(label,cls,fn,aria){const b=document.createElement('button');b.className='btn '+(cls||'');b.textContent=label;b.onclick=fn;if(aria)b.setAttribute('aria-label',aria);return b;}
function mapCount(s){return MAPS.filter(([k])=>s.maps[k].img).length;}
// the four texture rows of a material: name, UV set, flip, load, clear
function mapEditor(owner,ownerKey,refresh){const s=owner.surface;const box=document.createElement('div');box.className='maps';
  for(const [k,label] of MAPS){const m=s.maps[k];const r=document.createElement('div');r.className='maprow';
    const l=document.createElement('span');l.className='mlabel';l.textContent=label;
    const nm=document.createElement('span');nm.className='tex';const ref=!owner.newModel&&s.refs&&s.refs[k];
    nm.textContent=m.name||(m.cleared?'removed':ref?'game: '+ref.path.split('/').pop()+(CH?' (drop it to see it)':''):'none');nm.title=m.name||(ref?ref.path:'');
    const sel=document.createElement('select');sel.id='uv_'+ownerKey+'_'+k;sel.setAttribute('aria-label',label+' UV set');
    for(const [v,t] of [[0,'UV 1'],[1,'UV 2']]){const o=document.createElement('option');o.value=v;o.textContent=t;sel.append(o);}sel.value=m.uv;sel.onchange=()=>{m.uv=+sel.value;};
    const fl=document.createElement('label');fl.className='mini';const fc=document.createElement('input');fc.type='checkbox';fc.checked=m.flip;fc.id='flip_'+ownerKey+'_'+k;fc.onchange=()=>{m.flip=fc.checked;};
    fl.append(fc,document.createTextNode('Flip'));fl.title='Flip the texture vertically';
    r.append(l,nm,sel,fl,btn('Load','icon',()=>chooseFor(owner,k),'Load '+label.toLowerCase()+' texture'),
      btn('×','icon',()=>{setMap(s,k,null,'',{cleared:!!(s.refs&&s.refs[k])});refresh();},'Remove '+label.toLowerCase()+' texture'));
    box.append(r);
    if(k=='emission'&&CH){const r3=document.createElement('p');r3.className='hint sub2';r3.textContent='Shown here only: character materials have no emission slot.';box.append(r3);}
    if(k=='normal'){const r2=document.createElement('label');r2.className='mini sub2';const c2=document.createElement('input');c2.type='checkbox';c2.checked=m.dx;c2.id='dx_'+ownerKey;
      c2.onchange=()=>{m.dx=c2.checked;};r2.append(c2,document.createTextNode('Green channel points down (game and DirectX normal maps)'));box.append(r2);}}
  return box;}
function renderBodyRows(){const box=$('bodyRows');box.textContent='';
  for(const [id] of SLOT_INFO){const s=slots[id];const wrap=document.createElement('div');wrap.className='slot';
    const row=document.createElement('div');row.className='row';
    const name=document.createElement('button');name.className='name';name.textContent=s.label;name.setAttribute('aria-expanded',expanded.has(id));name.title='Show this material\'s textures; dropped textures with no clear name go here';
    const col=document.createElement('input');col.type='color';col.value=s.surface.color;col.id='col_'+id;col.setAttribute('aria-label',s.label+' colour');
    col.oninput=()=>{s.surface.color=col.value;paintColor(s.surface);};
    const tex=document.createElement('span');tex.className='tex';const n=mapCount(s.surface);
    tex.textContent=s.surface.maps.color.name||(n?'':'no texture');if(n>(s.surface.maps.color.img?1:0))tex.textContent+=(tex.textContent?' +':'')+(n-(s.surface.maps.color.img?1:0))+' map'+(n-(s.surface.maps.color.img?1:0)>1?'s':'');
    tex.title=MAPS.map(([k,l])=>l+': '+(s.surface.maps[k].name||'none')).join('\n');
    row.append(name,col,pipette(col),tex,btn('Colour…','icon',()=>chooseFor(s,'color'),'Load '+s.label+' colour texture'));wrap.append(row);
    if(expanded.has(id))wrap.append(mapEditor(s,id,renderBodyRows));
    name.onclick=()=>{if(expanded.has(id))expanded.delete(id);else expanded.add(id);setTarget({ref:s,el:row});renderBodyRows();};
    box.append(wrap);if(target&&target.ref===s){row.classList.add('target');target.el=row;}}}

// ---------- skeleton: a skinned attachment carries bones named like the character's ("Head_match", "Spine2_match", "LeftArm");
// the game puts each on the character's bone, so the part moves by (its bone's bind pose)^-1 x (the character's bone)
function charBones(){if(CH&&CH.bodyModel&&CH.bodyModel.bones){const B={};for(const b of CH.bodyModel.bones)B[b.name]=b.world;return B;}return MINIFIG_BONES;}
function inv4(m){const r=new Float32Array(16);for(let i=0;i<3;i++)for(let j=0;j<3;j++)r[i*4+j]=m[j*4+i];
  for(let j=0;j<3;j++)r[12+j]=-(m[12]*r[j]+m[13]*r[4+j]+m[14]*r[8+j]);r[15]=1;return r;}
function boneFit(model){if(!model||!model.skinned||!model.bones)return null;const C=charBones();
  // skinned hair: its skeleton's root (SkinnedHair_Rebel_Female, HairRoot) sits on the head; its own Hair bone is a
  // swinging bone that need not be over the head's (Rey's is 3.3 cm back), so it is not lined up with the body's
  const root=model.bones.find(b=>b.parent<0);const hk=Object.keys(C).find(k=>k.toLowerCase()=='head');
  // its inside ceiling (the lowest point straight above the stud) goes where a rigid hair's is: 0.3742 + 0.028 on the
  // standard figure, 0.1025 above the head bone (Rey's skinned hair otherwise hovers 2 cm up)
  if(root&&hk&&/hair/i.test(root.name)&&model.bones.some(b=>/^hair$/i.test(b.name))){const mat=mul4(inv4(root.world),new Float32Array(C[hk]));
    let ceil=Infinity;for(const pc of model.pieces)for(let i=0;i<pc.pos.length;i+=3)if(Math.abs(pc.pos[i])<0.006&&Math.abs(pc.pos[i+2])<0.012&&pc.pos[i+1]>0.05)ceil=Math.min(ceil,pc.pos[i+1]);
    if(isFinite(ceil))mat[13]+=0.1025-ceil;
    return {bone:hk,own:root.name,mat};}
  for(const b of model.bones){const base=b.name.replace(/_match$/i,'').replace(/^HipsBase$/i,'Hips');if(b.parent<0&&base==b.name)continue;
    const key=Object.keys(C).find(k=>k.toLowerCase()==base.toLowerCase());if(!key)continue;
    return {bone:key,own:b.name,mat:mul4(inv4(b.world),new Float32Array(C[key]))};}
  return null;}
const JOINT_LEVEL={hips:0,hipsbase:0,spinebase:1,spine:2,spine1:3,spine2:4,neck:5,neckdriven:5,head:6,hat:6,hair:6,glasses:6};
const SLOT_LEVEL={hips:0,leg_l:0,leg_r:0,body_front:4,body_back:4,arm_l:4,arm_r:4,hand_l:4,hand_r:4,neck:5,head:6};
const levelOfBone=(n)=>{n=n.toLowerCase();if(n in JOINT_LEVEL)return JOINT_LEVEL[n];if(/arm|hand|shoulder|finger|clav/.test(n))return 4;if(/leg|foot|knee|toe/.test(n))return 0;return 4;};
function levelOfPart(p){if(p.fit){const l=levelOfBone(p.fit.bone);if(l>0||!p.model)return l;
    // a part fitted to the hips whose geometry sits on the torso (Fode and Beed's front arms) moves with the torso
    const ps=p.model.pieces;if(!ps.length)return l;const cy=ps.reduce((a,pc)=>a+(pc.mn[1]+pc.mx[1])/2,0)/ps.length;const B=p.model.bones||[];const hb=B.find(b=>/^hips(base)?$/i.test(b.name));
    return cy-(hb?hb.world[13]:0)>0.03?4:l;}if(followsHead(p))return 6;const y=p.place.y;return y>0.27?5:y>0.12?4:0;}
// the joint lifts of visible attachments that reach this level
// a 1 cm neck lift is the head height switch (dy) and is not counted again; a smaller one (Anakin's cape, 5 mm) is
function liftAt(level){if(!CH)return 0;let y=0;
  for(const o of CH.C.offsets){if(CH.C.neck&&o.pos===CH.C.neck.pos&&Math.abs(CH.C.neck.y-HEAD_UP)<0.002)continue;const owner=parts.find(q=>q.entityName==o.entity&&!q.added);if(owner)continue;
    if(level>=levelOfBone(o.joint))y+=o.off[1];}
  // the lifts of the parts, as edited (added parts included)
  for(const q of parts){if(!q.visible||!q.lifts)continue;for(const l of q.lifts){if(!q.added&&CH.C.neck&&q.entityName==CH.C.neck.entity&&l.origJoint=='Neck'&&Math.abs(l.origY-HEAD_UP)<0.002&&l.y===l.origY)continue;
    if(level>=levelOfBone(l.joint))y+=l.y;}}
  return y;}
const HEAD_BONES=/^(head|neck|neckdriven|hat|hair|glasses)$/i;
// parts that replace pieces of the body: a custom head (face models with their own head) or whole arms
function hiddenSlots(){const h=new Set();if(armsHidden)['arm_l','arm_r','hand_l','hand_r'].forEach(x=>h.add(x));for(const p of parts){if(!p.visible||!p.model||!p.model.bones)continue;const names=p.model.bones.map(b=>b.name);
    if(names.some(n=>/^(head|neck)_match$/i.test(n))&&!/super_face|facetex/i.test(p.origModel||p.name))h.add('head');
    for(const [bone,slots] of [['LeftArm',['arm_l']],['RightArm',['arm_r']]])if(p.fit&&p.fit.own==bone)slots.forEach(x=>h.add(x));}
  return h;}
// ---------- several materials in one model: the draw list says which material each piece uses; the prefab's overrides are
// matched to the materials by name (head_fode_diff -> Fode_MAT); shadow impostors and occluders are not drawn
const HIDE_MAT=/shadow|occ?ulder|occluder/i;
const nameToks=(s)=>s.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase().split(/[^a-z0-9]+/).map(t=>t.replace(/\d+$/,'')).filter(t=>t.length>=3&&!/^(mat|dx11|variant|auto)$/.test(t));
function matchMaterials(names,ovs){const res=new Array(names.length).fill(null);const used=new Set();const pairs=[];
  // a word every override with pictures shares (Yoda's "head", "yoda") tells them apart from nothing: not counted
  const withRefs=ovs.filter(o=>Object.keys(o.refs||{}).length);const txtOf=o=>Object.values(o.refs).map(r=>r.path.split('/').pop()).join(' ');
  const common=(t)=>withRefs.length>1&&withRefs.every(o=>txtOf(o).includes(t));
  names.forEach((n,i)=>{if(HIDE_MAT.test(n))return;const tk=nameToks(n).filter(t=>!common(t));for(const o of ovs){const txt=Object.values(o.refs).map(r=>r.path.split('/').pop()).join(' ');
    // the colour picture's name counts double: Ackbar's eye override also lists the head's normal map
    const cn=o.refs.color?o.refs.color.path.split('/').pop():'';const has=(x,t)=>x.includes(t)||(t.length>3&&/s$/.test(t)&&x.includes(t.slice(0,-1)));   // Yoda's MAT_Yoda_Eyes ↔ head_yoda_eye_diff
    let sc=tk.filter(t=>has(txt,t)).length+tk.filter(t=>has(cn,t)).length;
    // a face picture (facetex_*) belongs to the FaceTex material and to no other (Aftab Ackbar's and the Aki-Aki's heads matched it by name)
    const ftMat=/face_?tex/i.test(n),ftPic=/^facetex_/i.test(cn);if(ftPic&&!ftMat)sc=0;else if(ftPic&&ftMat)sc+=10;
    if(sc)pairs.push([sc,i,o]);}});
  pairs.sort((a,b)=>b[0]-a[0]||a[1]-b[1]||a[2].id-b[2].id);
  for(const [sc,i,o] of pairs){if(res[i]||used.has(o))continue;res[i]=o;used.add(o);}
  // left over: the overrides that change something (a picture or a tint) first; an empty one changes nothing in the game
  const busy=o=>Object.keys(o.refs||{}).length||o.tint?1:0;
  const free=ovs.filter(o=>!used.has(o)).sort((a,b)=>busy(b)-busy(a)||(a.id??0)-(b.id??0));let k=0;names.forEach((n,i)=>{if(!res[i]&&!HIDE_MAT.test(n)&&k<free.length)res[i]=free[k++];});
  return res;}
// a face picture (facetex_*: Ackbar's eyes, a pilot's goggles) is a cut-out: where it is transparent the eye or the face shell is not drawn
const FACETEX=/(^|\/)facetex_/i;
function cutFacetex(sf){if(sf&&sf.refs&&sf.refs.color&&FACETEX.test(sf.refs.color.path))sf.cutout=true;}
function setupMats(p){p.mats=null;p.pieceMat=null;const m=p.model;cutFacetex(p.surface);if(!m||!m.materials||m.materials.length<2)return;
  const hasUV1=m.hasUV1;let ovs;
  if(p.ovs&&p.ovs.length>1)ovs=p.ovs;else if(!p.ovs)ovs=m.materials.filter(n=>!HIDE_MAT.test(n)).map((n,i)=>({id:null,label:n,refs:{},tint:null}));else return;
  // a material the character leaves untinted shows its picture as it is (white), not the part's tint from another material
  const mats=ovs.map(o=>{const surface=makeSurface(o.tint||(o.id!=null&&p.ovs?'#ffffff':p.surface.color),hasUV1);surface.tinted=!!o.tint;surface.refs=o.refs;surface.origColor=surface.color;uvDefaults(surface,m);
    cutFacetex(surface);return {id:o.id,label:o.label||'',surface,ov:o};});
  const byOv=new Map(mats.map(x=>[x.ov,x]));
  const match=p.ovs?matchMaterials(m.materials,ovs):m.materials.map(n=>ovs.find(o=>o.label==n)||null);
  match.forEach((o,i)=>{if(o){const x=byOv.get(o);if(!x.label)x.label=m.materials[i];else if(!x.label.includes(m.materials[i]))x.label+=', '+m.materials[i];}});
  const isFace=/super_face/i.test(p.origModel||p.name||'')||/super_face/i.test((p.newModel&&p.newModel.path)||'');
  if(isFace)for(const x of mats){x.surface.cutout=true;x.surface.tinted=!!(x.ov&&x.ov.tint);paintColor(x.surface);}
  const face=isFace&&mats.length>0;
  p.mats=mats;p.pieceMat=m.pieces.map((pc,i)=>pc.mat<0?null:HIDE_MAT.test(m.materials[pc.mat]||'')?'hide':(match[pc.mat]?byOv.get(match[pc.mat]):null));
  // a face piece the model gives no material is the mirrored half of the piece before it (the other brow); the face has no solid layer to fall back on
  if(face)p.pieceMat.forEach((x,i)=>{if(m.pieces[i].mat<0)p.pieceMat[i]=i>0&&m.pieces[i-1].mat>=0?p.pieceMat[i-1]:'hide';});
  // a piece without a material that has a twin (same size and place, e.g. a hat's antenna and its shadow copy) is drawn like the twin
  const same=(a,b)=>a.pos.length==b.pos.length&&[0,1,2].every(k=>Math.abs(a.mn[k]-b.mn[k])<1e-4&&Math.abs(a.mx[k]-b.mx[k])<1e-4);
  m.pieces.forEach((pc,i)=>{if(pc.mat>=0||face)return;const tw=m.pieces.findIndex((q,j)=>j!=i&&q.mat>=0&&same(pc,q));if(tw>=0)p.pieceMat[i]=p.pieceMat[tw];});
  if(face)pairFaceLayers(p);}
// The face's _R and _L materials are two layers worn by both eyes (brows, lashes) rather than one per side: in the game both eyes
// look the same, so each piece of a pair draws the two pictures stacked, the lower override ID on top.
function pairFaceLayers(p){const groups=new Map();
  for(const x of p.mats){const k=(x.label||'').replace(/_?(MAT)?$/i,'').replace(/_[RL]$/i,'').toLowerCase();if(!k||!/_[RL](_MAT)?$/i.test(x.label||''))continue;
    if(!groups.has(k))groups.set(k,[]);groups.get(k).push(x);}
  for(const [k,g] of groups){if(g.length!=2)continue;g.sort((a,b)=>b.id-a.id);
    const c=document.createElement('canvas');c.width=c.height=4;
    const comb={cutout:true,color:'#ffffff',maps:g[g.length-1].surface.maps,canvas:c,glTex:null,dirty:true,layers:g.map(x=>x.surface)};
    for(const x of g)(x.surface.combos=x.surface.combos||[]).push(comb);composeLayers(comb);
    const shared={id:g[0].id,label:k,surface:comb,layers:g};
    p.pieceMat=p.pieceMat.map(x=>g.includes(x)?shared:x);}}
function composeLayers(comb){const w=Math.max(...comb.layers.map(s=>s.canvas.width)),h=Math.max(...comb.layers.map(s=>s.canvas.height));
  comb.canvas.width=w;comb.canvas.height=h;const g=comb.canvas.getContext('2d');g.clearRect(0,0,w,h);
  for(const s of comb.layers)if(s.maps.color.img)g.drawImage(s.canvas,0,0,w,h);comb.dirty=true;}
function allOwners(){const o=[...Object.values(slots),...parts];for(const p of parts)if(p.mats)o.push(...p.mats);return o;}
// a drawn attachment of a character (its own or, added, another's) as a part: placed where its entity puts it
function partFromRender(C,r,index,extra){const skinned=/\.ghg$/i.test(r.model.path);
    // every attachment sits where its entity puts it (faces on the head, skirts at the hips)
    // a rigid part left at the origin hangs from its locator in the game (the 2019 stormtrooper helmet sits on Hat_Locator), so it takes the locator's usual height
    const atOrigin=r.transform&&r.transform.world.every(v=>Math.abs(v)<1e-5);
    const place=r.transform&&!(atOrigin&&!skinned)?{x:r.transform.world[0],y:r.transform.world[1],z:r.transform.world[2]}:(r.entity?null:{x:0,y:0,z:0});
    const p=addPart(baseFile(r.model.path),null,{color:tintOf(C,r)||'#f2f2f0',place,collapsed:true});
    if(!place)Object.assign(p.place,defaultPlacement(r.model.path,{skinned}));
    Object.assign(p,{entity:r.key,entityName:r.entity||'(character root)',ownBody:!r.entity,slotKind:slotKind(r),origModel:r.model.path,origSpecial:r.special&&r.special.value,special:r.special&&r.special.value,
      visible:r.enabled,origEnabled:r.enabled,rigid:!skinned,origPlace:{...p.place},origColor:p.surface.color});
    p.surface.refs=refsOf(C,r);index(p.surface.refs);p.surface.tinted=!!tintOf(C,r);
    p.ovs=r.overrides.filter(o=>o.id>=1).map(o=>({id:o.id,refs:refsOf(C,r,[o.id]),tint:(o.tintEn!=null&&C.d[o.tintEn]===1)?hexOf(o.colour):null}));
    for(const o of p.ovs)index(o.refs);
    // the joint lifts it carries (AttachmentOffsetComponent: Anakin's cape lifts the neck 5 mm) and the locator it sits on
    const full=r.full??r.entity;
    p.lifts=(C.offsets||[]).filter(o=>o.entity==full).map(o=>({joint:o.joint,y:o.off[1],origJoint:o.joint,origY:o.off[1]}));
    const lc=(C.locs||[]).find(l=>l.entity==full);p.locator=lc?lc.value:null;p.origLocator=p.locator;
  if(extra)Object.assign(p,extra);return p;}
const indexRefs=(refs)=>{for(const r of Object.values(refs||{}))CH.refIndex.set(keyOf(r.path),r);};
// attachments added from another character (Copy from other characters → Add attachment): the donor's whole top-level
// entity is grafted into the character on export, then the part's edits (colour, textures, model, place) are written to
// it like to any of the character's own parts. p.added = {donor index, entity name}
function donorAttachments(i){const d=CH.donors[i];if(!d)return [];const own=new Set(parts.filter(q=>q.entity).map(q=>q.entity.toLowerCase()));
  return d.C.attachments.filter(r=>r.entity&&!r.entity.includes('/')&&r.model&&!own.has(r.entity.toLowerCase()));}
function addAttachment(i,key){const d=CH.donors[i];const r=d&&d.C.attachments.find(x=>x.entity==key);if(!r)return;
  try{const g=PF.graftable(CH.C,d.C,key,null);if(g.differ&&g.differ.includes('TypeList'))throw new Error('its file has other basic types');}
  catch(e){say('Cannot add '+key+': '+e.message,true);return;}
  const p=partFromRender(d.C,r,indexRefs,{added:{donor:i,key},entityName:key+' (from '+d.name+')'});p.visible=true;p.origEnabled=true;
  renderParts();say(key+' from '+d.name+' will be added to '+CH.C.baseName+'.');if(GAME.entries.size)setTimeout(autoLoadCharacter,0);}
// attachments added from a model of the game: the game needs a whole entity for it, so one of the same kind is copied
// from a character that has one (the character itself, the characters added for copying, or a few game characters
// with each kind: Rex's helmet and pauldron, Anakin's hair and cape, Carib Diss' kama) and its model is swapped
const TEMPLATE_PREFABS=['additionalcontent/cp_clonewars/chars/minifig/captainrex/captainrex.prefab_baked','chars/minifig/anakin/anakin_jediknight.prefab_baked','chars/minifig/caribdiss/caribdiss.prefab_baked'];
const TPL_CACHE=new Map();
async function templateSources(){const out=[];if(CH)out.push({C:CH.C,bytes:CH.bytes,name:CH.C.baseName});for(const d of (CH&&CH.donors)||[])out.push({C:d.C,bytes:d.bytes,name:d.name});
  for(const path of TEMPLATE_PREFABS){if(!TPL_CACHE.has(path)){let v=null;try{const e=findGame(path);if(e){const b=await readGame(e);v={C:PF.readCharacter(b),bytes:b,name:PF.readCharacter(b).baseName};}}catch(err){}TPL_CACHE.set(path,v);}
    const v=TPL_CACHE.get(path);if(v)out.push(v);}
  return out;}
const folderOf=(path)=>(path||'').toLowerCase().split('/').slice(-2,-1)[0]||'';
async function findTemplate(modelPath){const skinned=/\.ghg$/i.test(modelPath),folder=folderOf(modelPath);let best=null;
  for(const src of await templateSources())for(const r of src.C.attachments){if(!r.entity||r.entity.includes('/')||!r.model||/super_face|facetex/i.test(r.model.path))continue;
    if(/\.ghg$/i.test(r.model.path)!==skinned)continue;const sc=(folderOf(r.model.path)==folder?2:0)+(src.C===(CH&&CH.C)?0.5:0);
    if(!best||sc>best.sc)best={src,r,sc};}
  return best;}
// a new name as long as the template's, so its file layout doesn't change (HAT_CaptainRex -> HAT_CaptainR_2)
function freshName(key){const used=new Set([...((CH&&CH.C.O)||[]).filter(x=>x.class=='apiEntity'&&!x.path).map(x=>x.entity),...parts.map(q=>q.entity)]);
  if(!used.has(key))return key;for(let n=2;n<100;n++){const t=String(n);const k=key.slice(0,key.length-t.length-1)+'_'+t;if(!used.has(k))return k;}return null;}
async function addModelAttachment(path,replace){if(!CH)return say('Open a character first.',true);if(CH.C.root!=null)return say('Attachments can\'t be added to characters placed in a scene.',true);
  const e=findGame(path);if(!e)return say(path+' is not in the game files.',true);
  const bytes=await readGame(e);const model=parseModel(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));if(!model.pieces.length)return say(baseFile(path)+' has no visible mesh.',true);
  const t=await findTemplate(path);if(!t)return say('No character to copy a '+(/\.ghg$/i.test(path)?'skinned':'rigid')+' attachment from: add one that has one under Copy from other characters.',true);
  try{const g=PF.graftable(CH.C,t.src.C,t.r.entity,null);if(g.differ&&g.differ.includes('TypeList'))throw new Error('its file has other basic types');}catch(err){return say('Cannot use '+t.r.entity+' of '+t.src.name+': '+err.message,true);}
  const name=freshName(t.r.entity);if(!name)return say('No free name for another '+t.r.entity+'.',true);
  const p=partFromRender(t.src.C,t.r,indexRefs,{added:{bytes:t.src.bytes,name:t.src.name,key:t.r.entity,rename:name!==t.r.entity?name:null},entity:name,entityName:name+' (new)'});
  p.visible=true;p.origEnabled=true;setPartModel(p,baseFile(path),model,bytes);if(p.newModel){p.newModel.orig=true;p.newModel.id=resIdOf(bytes);}
  if(replace){p.surface.color=replace.surface.color;if(replace.rigid&&p.rigid)p.place={...replace.place};replace.visible=false;}
  renderParts();select(p);say(baseFile(path)+' added as '+name+' (an entity copied from '+t.src.name+"'s "+t.r.entity+')'+(replace?', in place of '+replace.entityName:'')+'.');}
$('addAttBtn').onclick=()=>openPicker($('addAttRow'),/^(additionalcontent\/[^/]+\/)?chars\/super_character\/(?!items\/|super_minifig|super_small|super_face|material_remap).*\.(gsc|ghg)$/i,'Search attachments, for example kama',async(p)=>{await addModelAttachment(p,null);});
async function gameModelFor(p,row){openPicker(row.parentElement||row,/^(additionalcontent\/[^/]+\/)?chars\/super_character\/(?!items\/|super_minifig|super_small|material_remap).*\.(gsc|ghg)$/i,'Search models, for example pauldron',async(path)=>{
  if(p.slotKind&&/\.ghg$/i.test(path)!==p.slotKind.skinned)return addModelAttachment(path,p);
  const e=findGame(path);if(!e)return;const b=await readGame(e);const model=parseModel(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));if(!model.pieces.length)return say(baseFile(path)+' has no visible mesh.',true);
  setPartModel(p,baseFile(path),model,b);if(p.newModel){p.newModel.orig=true;p.newModel.id=resIdOf(bytes);}renderParts();say(p.entityName+' now uses '+baseFile(path)+'.');});}
// a game file's resource id: in its header, after the big-endian name length at 20 and the name
const resIdOf=(b)=>{const n=(b[20]<<8)|b[21];return b.slice(22+n,22+n+16);};
// the faction the character fights for (the game's factions file decides who is an enemy of whom)
const AI_FACTIONS=['Jedi','Sith','RebelAlliance','Resistance','Empire','FirstOrder','Seperatist','Civilian','SpaceBaddyGroundCivilian'];
function factionWrites(){const f=CH&&CH.C.faction;if(!f||!CH.faction||CH.faction===f.value)return [];return [{pos:f.pos,len:f.len,value:CH.faction}];}
function renderFaction(){const box=$('factionRow');if(!box)return;box.textContent='';const f=CH&&CH.C.faction;box.hidden=!f;if(!f)return;
  const lab=document.createElement('label');lab.textContent='Fights for';lab.htmlFor='factionSel';lab.title='Who this character fights for: characters of an enemy faction attack it and are attacked by it';
  const sel=document.createElement('select');sel.id='factionSel';for(const n of new Set([f.value,...AI_FACTIONS])){const o=document.createElement('option');o.value=n;o.textContent=n+(n===f.value?' (own)':'');sel.append(o);}
  sel.value=CH.faction||f.value;sel.onchange=()=>{CH.faction=sel.value;say(CH.C.baseName+' will fight for '+sel.value+'.');};box.append(lab,sel);}
// ---------- parts
const parts=[];let partSeq=0;
function defaultPlacement(name,model){const n=name.toUpperCase();if(!model)return {y:0};
  if(/HAT|HELMET|HAIR/.test(n))return {y:0.3742};      // helmet height used by the clone trooper prefabs
  if(/FACE/.test(n))return {y:0.2999};                 // face models (super_face) sit on the head
  if(/PAULDRON/.test(n))return {y:0.2891};             // neck locator
  if(/SKIRT|KAMA/.test(n))return {y:0.104};
  return {y:model.skinned?0:0.3742};}
function addPart(name,model,opts={}){
  const p={id:++partSeq,name,model,surface:makeSurface(opts.color||'#f2f2f0',model?model.hasUV1:true),meshes:[],visible:true,
    place:Object.assign({x:0,y:0,z:0},opts.place||defaultPlacement(name,model))};
  if(model){p.meshes=meshesOf(model);uvDefaults(p.surface,model);setupMats(p);p.fit=boneFit(model);if(p.fit)p.place={x:0,y:0,z:0};}parts.push(p);if(!opts.collapsed)expanded.add('p'+p.id);return p;}
// parts whose colour sits in the material's base layer (diffuse_0), which the game maps with the second UV pair
const baseLayer=(n)=>/PAULDRON|TORSOATTACHMENT|ADDITIONALMODEL|FACETEX/i.test(n);
function meshesOf(model){return model.pieces.map(pc=>geom(pc.pos,pc.uv0,model.hasUV1?pc.uv1:pc.uv0,pc.idx,pc.col));}
// default UV sets: rigid models (.gsc, helmets) print on UV 2 and take their maps from UV 1; skinned ones (body parts) use
// UV 1 for everything (their maps on UV 2 showed the leg and torso details in the wrong place, unlike the game)
// Other skinned models (droids, Grievous, additional models) follow the game's layers: the decal layer (diffuse_1, normal_1,
// specular_1) on UV 2 and the base layer on UV 1; checked on Grievous and Mister Bones, whose pictures only line up that way.
const MINIFIG_PIECE=/^(BODY_FRONT|BODY_BACK|HIPS|LEFT_LEG|RIGHT_LEG|LEFT_ARM|RIGHT_ARM|HEAD|HANDS|NECK)_DX11$/i;
// which UV a print with see-through parts sits on, from the picture itself: the UV whose triangles cover more of its
// drawn texels (Yoda's head: the hair at the back is on UV 1; Akiaki's hood print on UV 2). Opaque pictures cover
// either, so they keep the default. The decal normal and BRDF move with it, unless changed by hand
function autoPrintUV(){const N=128;
  for(const p of parts){if(!p.model||!p.model.hasUV1||!p.mats||!p.pieceMat)continue;
    for(const x of p.mats){const m=x.surface.maps.color;if(!m||!m.img||m.uv!==m.uvDef)continue;
      let A;try{const c=document.createElement('canvas');c.width=N;c.height=N;const g=c.getContext('2d');g.drawImage(m.img,0,0,N,N);A=g.getImageData(0,0,N,N).data;}catch(e){continue;}
      let op=0;for(let z=0;z<N*N;z++)if(A[z*4+3]>128)op++;if(!op||op>0.9*N*N)continue;
      const score=(k)=>{const cv=document.createElement('canvas');cv.width=N;cv.height=N;const q=cv.getContext('2d');q.fillStyle='#fff';q.beginPath();let any=false;
        p.model.pieces.forEach((pc,i)=>{if(p.pieceMat[i]!==x)return;const uv=k?pc.uv1:pc.uv0;if(!uv)return;any=true;
          for(let t=0;t<pc.idx.length;t+=3){for(let j=0;j<3;j++){const v=pc.idx[t+j];const X=uv[v*2]*N,Y=uv[v*2+1]*N;j?q.lineTo(X,Y):q.moveTo(X,Y);}q.closePath();}});
        if(!any)return -1;q.fill();const D=q.getImageData(0,0,N,N).data;let n=0;for(let z=0;z<N*N;z++)if(A[z*4+3]>128&&D[z*4+3]>0)n++;return n/op;};
      const s0=score(0),s1=score(1);if(s0<0||s1<0)continue;const best=s0>s1+0.1?0:s1>s0+0.1?1:m.uv;if(best===m.uv)continue;
      for(const k of ['color','dnormal','dbrdf']){const q=x.surface.maps[k];if(q&&q.uv===q.uvDef){q.uv=best;q.uvDef=best;}}
      // the base layer (normal_0, specular_0) is on the other UV: Yoda's print on UV 1 has its normal map on UV 2,
      // Akiaki's print on UV 2 has it on UV 1
      for(const k of ['normal','brdf']){const q=x.surface.maps[k];if(q&&q.uv===q.uvDef){q.uv=1-best;q.uvDef=1-best;}}}}
  if(typeof renderParts=='function')renderParts();}
function uvDefaults(surface,model){if(!model)return;const rigid=!model.skinned;
  const layered=!rigid&&!(model.materials||[]).some(n=>MINIFIG_PIECE.test(n||''));
  const colourLayer1=!(surface.refs&&surface.refs.color&&surface.refs.color.field=='diffuse_0');
  for(const [k] of MAPS){const m=surface.maps[k];
    // only the print (a diffuse_1 picture) goes on UV 2; a base-layer picture (diffuse_0: Kanan's hair and goggles), the
    // decal normal and BRDF and the emission map use UV 1
    // the decal normal and BRDF follow the print's UV
    const decal=(k=='color'||k=='dnormal'||k=='dbrdf')&&colourLayer1;
    const d=model.hasUV1?(rigid?(decal?1:0):layered?(decal?1:0):0):0;
  if(m.uv===m.uvDef)m.uv=d;m.uvDef=d;}}
function renderParts(){if(CH)CH.hidden=hiddenSlots();const box=$('partList');box.textContent='';$('noParts').hidden=parts.length>0;
  for(const p of parts){const el=document.createElement('div');el.className='part';const key='p'+p.id;
    const head=document.createElement('div');head.className='part-head';
    const vis=document.createElement('input');vis.type='checkbox';vis.checked=p.visible;vis.id='vis_'+p.id;vis.setAttribute('aria-label','Show '+p.name);vis.onchange=()=>{p.visible=vis.checked;if(CH)CH.hidden=hiddenSlots();};
    const nm=document.createElement('button');nm.className='pname';nm.textContent=p.name;nm.title='Show or hide this part\'s textures; dropped textures with no clear name go here';nm.setAttribute('aria-expanded',expanded.has(key));
    nm.onclick=()=>{if(expanded.has(key))expanded.delete(key);else expanded.add(key);setTarget({ref:p,el});renderParts();};
    const col=document.createElement('input');col.type='color';col.value=p.surface.color;col.id='pcol_'+p.id;col.setAttribute('aria-label',p.name+' colour');
    col.oninput=()=>{p.surface.color=col.value;paintColor(p.surface);};
    if(p.ownBody){vis.disabled=true;head.append(vis,nm,col,pipette(col));}
    else if(p.added){vis.setAttribute('aria-label','Include '+p.entityName+' in the character');vis.title='Added from another character: untick to leave it out';
      head.append(vis,nm,col,pipette(col),btn('Model…','icon',()=>{pending={replace:p};$('fileInput').click();},'Replace the model of '+p.entityName),btn('Game model…','icon',()=>gameModelFor(p,head),'Replace the model of '+p.entityName+' with one from the game: a skinned one for a rigid slot (or the other way) comes in as a new attachment in its place'),btn('Remove','icon',()=>{parts.splice(parts.indexOf(p),1);if(target&&target.ref===p)target=null;renderParts();renderCopy();},'Leave '+p.entityName+' out'));}
    else if(p.entity){vis.setAttribute('aria-label','Include '+p.entityName+' in the character');vis.title='Part of the character: untick to leave it out of the exported character';
      head.append(vis,nm,col,pipette(col),btn('Model…','icon',()=>{pending={replace:p};$('fileInput').click();},'Replace the model of '+p.entityName),btn('Game model…','icon',()=>gameModelFor(p,head),'Replace the model of '+p.entityName+' with one from the game: a skinned one for a rigid slot (or the other way) comes in as a new attachment in its place'));}
    else head.append(vis,nm,col,pipette(col),btn('Remove','icon',()=>{parts.splice(parts.indexOf(p),1);if(target&&target.ref===p)target=null;renderParts();}));
    el.append(head);
    if(CH)el.append(partSlotLine(p));
    if(expanded.has(key)){if(p.entity&&p.newModel)el.append(specialEditor(p));if(p.entity&&!p.ownBody)el.append(attachEditor(p));
      if(p.mats){const h=document.createElement('p');h.className='hint sub2';h.textContent=p.mats.length+' materials: each has its own colour and textures.';el.append(h);
        for(const m of p.mats){const mk=key+'_m'+(m.id??m.label);const row=document.createElement('div');row.className='part-head';row.style.paddingLeft='14px';
          const c=document.createElement('input');c.type='color';c.value=m.surface.color;c.setAttribute('aria-label','Colour of '+m.label);c.oninput=()=>{m.surface.color=c.value;paintColor(m.surface);};
          const b=document.createElement('button');b.className='part-name';b.textContent=(m.id!=null?'Material '+m.id+' · ':'')+m.label;b.setAttribute('aria-expanded',expanded.has(mk));
          b.onclick=()=>{expanded.has(mk)?expanded.delete(mk):expanded.add(mk);setTarget({ref:m,el:null});renderParts();};
          row.append(c,pipette(c),b);el.append(row);if(expanded.has(mk))el.append(mapEditor(m,mk,renderParts));}}
      else el.append(mapEditor(p,key,renderParts));
      const grid=document.createElement('div');grid.className='part-grid';
      for(const [ax,lab,min,max] of [['y','Height',-0.1,0.5],['x','Side',-0.2,0.2],['z','Depth',-0.2,0.2]]){
        const l=document.createElement('span');l.textContent=lab;const r=document.createElement('input');r.type='range';r.min=min;r.max=max;r.step=0.0005;r.value=p.place[ax];r.id='pl_'+ax+'_'+p.id;r.setAttribute('aria-label',p.name+' '+lab);
        const o=document.createElement('output');o.textContent=(+p.place[ax]).toFixed(4);r.oninput=()=>{p.place[ax]=+r.value;o.textContent=(+r.value).toFixed(4);};grid.append(l,r,o);}
      el.append(grid);}
    box.append(el);if(target&&target.ref===p){el.classList.add('target');target.el=el;}}}

// ---------- files
let pending=null;
function chooseFor(owner,kind){pending={ref:owner,kind};$('fileInput').click();}
$('addFiles').onclick=()=>{pending=null;$('fileInput').click();};
$('fileInput').onchange=async(e)=>{const files=[...e.target.files];e.target.value='';await handleFiles(files,pending);pending=null;};
function kindOf(name){for(const k of ['dnormal','dbrdf'])if(MAPS.find(m=>m[0]==k)[2].test(name))return k;
  for(const [k,,re] of MAPS)if(re&&re.test(name))return k;return 'color';}
function ownerOf(name){const n=name.toUpperCase().replace(/\.[A-Z]+$/,'');
  for(const p of parts){const toks=p.name.toUpperCase().replace(/\.[A-Z]+$/,'').split(/[_\-\s.]+/).filter(t=>t.length>=4&&!/\d/.test(t)&&!/^(DX11|ADDITIONALMODEL|SUPER|CHARACTER|MINIFIG|FACE|HAIR|SKINNEDSKIRT|FABRIC|CAPE)$/.test(t));
    if(toks.some(t=>n.includes(t)))return p;}
  if(/HAT|HELMET/.test(n)){const h=parts.find(p=>/HAT|HELMET/i.test(p.name));if(h)return h;}
  for(const [id,,,re] of SLOT_INFO)if(re.test(n))return slots[id];
  return null;}
// the 16-byte resource id stored in a game .texture's header (after the big-endian name length at 20 and the name)
async function textureIdOf(f){const b=new Uint8Array(await f.arrayBuffer());const n=(b[20]<<8)|b[21];
  if(!/\.texture$/i.test(f.name)||b.length<22+n+16)throw new Error(f.name+' is not a game .texture file');return b.slice(22+n,22+n+16);}
async function handleFiles(files,forced){let placed=0;const skipped=[];const before=CH&&CH.C;
  // a character first, then its preview scene, then everything else (so game files can match its references)
  const rank=(n)=>/\.prefab_baked$/i.test(n)?0:/\.scene_baked$/i.test(n)?1:/\.(pc_shaders|nxg_textures)$/i.test(n)?2:3;
  files=[...files].sort((a,b)=>rank(a.name)-rank(b.name));
  for(const f of files){const n=f.name;try{
    if(/\.(prefab|scene)_baked$/i.test(n)){say('Reading '+n+'…');await new Promise(r=>setTimeout(r,20));
      loadCharacter(n,new Uint8Array(await f.arrayBuffer()));placed++;continue;}
    if(/\.(pc_shaders|nxg_textures)$/i.test(n)){extraFiles.set(n.toLowerCase(),{name:n,data:new Uint8Array(await f.arrayBuffer())});placed++;continue;}
    if(/\.(gsc|ghg)$/i.test(n)){const buf=await f.arrayBuffer();const model=parseModel(buf);if(!model.pieces.length)throw new Error('no visible mesh in this model');
      const bytes=new Uint8Array(buf);
      if(forced&&forced.replace){const no=fits(forced.replace,model,n);
        // a skinned model for a rigid slot or the other way: a new attachment of that kind takes the old one's place
        if(no&&forced.replace.slotKind&&!forced.replace.ownBody&&/\.ghg$/i.test(n)!==forced.replace.slotKind.skinned&&f.game){await addModelAttachment(f.game.path,forced.replace);placed++;continue;}
        if(no){skipped.push(no+(f.game?'':' (pick it from the game files to add it as a new attachment instead)'));continue;}setPartModel(forced.replace,n,model,bytes);renderParts();placed++;continue;}
      if(CH&&CH.bodyModelPath&&keyOf(CH.bodyModelPath)==keyOf(n)){CH.bodyModel=model;bodyMeshes=customBody(model);
        for(const q of parts)if(q.model){q.fit=boneFit(q.model);if(q.fit)q.place={x:0,y:0,z:0};}placed++;continue;}
      const own=CH&&parts.find(p=>p.entity&&keyOf(p.origModel)==keyOf(n));
      if(own){setPartModel(own,n,model,null);renderParts();placed++;continue;}
      const p=addPart(n,model);p.bytes=bytes;renderParts();select(p);placed++;continue;}
    if(!/\.(dds|texture|png|jpe?g|webp)$/i.test(n)){skipped.push(n+' (not a texture or model)');continue;}
    if(!forced&&WEATHER.test(n)){skipped.push(n+' (weather overlay: not shown here)');continue;}
    // a texture the loaded character already uses goes wherever that texture is used. Opened from the game file
    // search it is the game's own (shown, not exported); dropped or loaded it is yours and replaces it
    const used=CH&&CH.refIndex.get(keyOf(n));
    // a game texture the character doesn't use yet: its path and resource id (in the .texture header) for the prefab
    const game=f.game?(used||{path:f.game.path.toLowerCase(),id:await textureIdOf(f)}):null;
    if(used&&!forced){const img=await loadImage(f);let hit=0;
      for(const o of allOwners())if(o.surface.refs)for(const [k,r] of Object.entries(o.surface.refs))if(r.path==used.path){setMap(o.surface,k,img,n,game?{game}:{src:f});hit++;}
      if(hit){placed++;continue;}}
    const owner=forced?forced.ref:((target&&target.ref)||ownerOf(n));   // the part you selected wins over a guess from the name
    if(!owner){skipped.push(n+' (the name does not say which part it is for: click a part or body row name, then load it again)');continue;}
    const kind=forced&&forced.kind?forced.kind:kindOf(n);
    setMap(owner.surface,kind,await loadImage(f),n,game?{game}:{src:f});placed++;
  }catch(err){skipped.push(n+' ('+err.message+')');}}
  renderBodyRows();renderParts();renderCharacter();
  if(CH&&CH.C!==before&&!CH.C.isScene)historyReset();else historyCheck(0);
  if(skipped.length)say((placed?'Loaded '+placed+'. ':'')+'Skipped: '+skipped.join('; '),placed==0);else if(placed)say('Loaded '+placed+' file'+(placed>1?'s':'')+'.');}

// ---------- undo / redo (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z): states of the parts, body textures, colours and head
// recorded after each change; opening another character starts a new history
const HISTORY_MAX=100;let undoStack=[],redoStack=[],histNow=null,histTimer=0;
const histIds=new WeakMap();let histSeq=0;const histId=(o)=>{if(!o)return 0;if(!histIds.has(o))histIds.set(o,++histSeq);return histIds.get(o);};
function surfSnap(sf){const maps={};for(const [k] of MAPS){const m=sf.maps[k];maps[k]={img:m.img,name:m.name,uv:m.uv,flip:m.flip,dx:m.dx,src:m.src,game:m.game,cleared:m.cleared};}return {color:sf.color,maps};}
function surfRestore(sf,v){sf.color=v.color;for(const [k] of MAPS)Object.assign(sf.maps[k],v.maps[k],{dirty:true});sf.dirty=true;paintColor(sf);}
const PART_FIELDS=['name','model','meshes','fit','visible','newModel','special','bytes','pieceMat'];
function histSnap(){return {head:headMode,body:bodyMeshes,
  slots:Object.values(slots).map(sl=>({sl,s:surfSnap(sl.surface)})),
  parts:parts.map(p=>{const f={};for(const k of PART_FIELDS)f[k]=p[k];f.place={...p.place};f.mats=p.mats;
    return {p,f,s:surfSnap(p.surface),m:p.mats?p.mats.map(m=>surfSnap(m.surface)):null};})};}
function histSig(h){const mapSig=(v)=>[v.color,...Object.values(v.maps).map(m=>[histId(m.img),m.uv,m.flip,m.cleared].join(':'))].join('|');
  return [h.head,histId(h.body),...h.slots.map(x=>mapSig(x.s)),
    ...h.parts.map(x=>[histId(x.p),x.f.name,histId(x.f.model),x.f.visible,histId(x.f.newModel),x.f.special,x.f.place.x,x.f.place.y,x.f.place.z,mapSig(x.s),...(x.m||[]).map(mapSig)].join('/'))].join('#');}
function histRestore(h){
  parts.length=0;for(const x of h.parts){Object.assign(x.p,x.f,{place:{...x.f.place}});surfRestore(x.p.surface,x.s);
    if(x.m&&x.p.mats)x.p.mats.forEach((m,i)=>x.m[i]&&surfRestore(m.surface,x.m[i]));parts.push(x.p);}
  for(const x of h.slots)surfRestore(x.sl.surface,x.s);
  bodyMeshes=h.body;setHead(h.head);
  histNow={h,sig:histSig(h)};
  if(target&&!parts.includes(target.ref)&&!Object.values(slots).includes(target.ref))setTarget(null);
  renderBodyRows();renderParts();renderCharacter();}
function historyReset(){clearTimeout(histTimer);undoStack=[];redoStack=[];const h=histSnap();histNow={h,sig:histSig(h)};}
function historyCheck(delay=300){clearTimeout(histTimer);histTimer=setTimeout(()=>{if(!histNow)return historyReset();
  const h=histSnap(),sig=histSig(h);if(sig==histNow.sig)return;
  undoStack.push(histNow);if(undoStack.length>HISTORY_MAX)undoStack.shift();redoStack=[];histNow={h,sig};},delay);}
function undo(){historyFlush();const prev=undoStack.pop();if(!prev)return say('Nothing to undo.');redoStack.push(histNow);histRestore(prev.h);say('Undone.');}
function redo(){historyFlush();const next=redoStack.pop();if(!next)return say('Nothing to redo.');undoStack.push(histNow);histRestore(next.h);say('Redone.');}
// a change still waiting for its debounce is recorded before undo/redo
function historyFlush(){if(!histNow)return;clearTimeout(histTimer);const h=histSnap(),sig=histSig(h);if(sig!=histNow.sig){undoStack.push(histNow);redoStack=[];histNow={h,sig};}}
for(const ev of ['change','input','click','pointerup'])document.addEventListener(ev,()=>historyCheck(),true);
document.addEventListener('keydown',(e)=>{if(!(e.ctrlKey||e.metaKey)||e.altKey)return;const k=e.key.toLowerCase();
  const t=e.target;const typing=t&&(t.isContentEditable||/^(TEXTAREA|SELECT)$/.test(t.tagName)||(t.tagName=='INPUT'&&/^(text|search|number|)$/i.test(t.type)));
  if(typing)return;   // text boxes keep their own undo
  if(k=='z'&&!e.shiftKey){e.preventDefault();undo();}else if(k=='y'||(k=='z'&&e.shiftKey)){e.preventDefault();redo();}});
let dragDepth=0;
window.addEventListener('dragenter',(e)=>{e.preventDefault();dragDepth++;$('drop').hidden=false;});
window.addEventListener('dragleave',()=>{dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)$('drop').hidden=true;});
window.addEventListener('dragover',(e)=>e.preventDefault());
// files dropped onto a part or body piece go to it (their kind still comes from the name); a drop
// elsewhere, or one that brings a character, is sorted by the file names
function dropFiles(files,cx,cy){
  const hasCharacter=files.some(f=>/\.(prefab|scene)_baked$/i.test(f.name));
  const hit=hasCharacter?null:pickAt(cx,cy);if(hit)select(hit);
  return handleFiles(files,hit?{ref:hit}:null);}
window.addEventListener('drop',(e)=>{e.preventDefault();dragDepth=0;$('drop').hidden=true;dropFiles([...e.dataTransfer.files],e.clientX,e.clientY);});

// ---------- character prefab: load a game character, dress it, export it as a mod
// The prefab carries the character's abilities, voice and behaviour; its parts and materials are what can change.
const TEX_FOLDER={head:'head',body_front:'body',body_back:'body',arm_l:'arm',arm_r:'arm',hand_l:'hand',hand_r:'hand',hips:'hip',leg_l:'leg',leg_r:'leg'};
const TEX_PART={head:'',body_front:'front',body_back:'back',arm_l:'left',arm_r:'rigt',hand_l:'left',hand_r:'rigt',hips:'',leg_l:'left',leg_r:'rigt'};   // 'rigt' has the length of 'left', so the two names can be swapped by hand in a file
const KIND_TAG={color:'diff',normal:'nrm',brdf:'brdf',dnormal:'decal_nrm',dbrdf:'decal_brdf'};
const FACTIONS=[['','Same as the base character'],['0','Jedi'],['1','Sith'],['2','Hero'],['3','Bounty Hunter'],['4','Astromech Droid'],['5','Protocol Droid'],['6','Scoundrel'],['7','Villain'],['8','Scavenger'],['9','Civilian']];
let CH=null;
const extraFiles=new Map();   // .pc_shaders / .nxg_textures that go with a replacement model
const keyOf=(n)=>n.toLowerCase().split('/').pop().replace(/\.[a-z0-9_]+$/,'').replace(/_dx11$/,'');
// part colours: the game shows colour_tint as it is stored (Gree's 0.07 hands are black, not the grey a linear-to-sRGB step gives)
const hexOf=(rgb)=>'#'+rgb.map(c=>Math.max(0,Math.min(255,Math.round(c*255))).toString(16).padStart(2,'0')).join('');
const linOf=(hex)=>hexRGB(hex);
const baseFile=(p)=>p.split('/').pop();
function refsOf(C,r,ids){const out={};
  for(const ov of r.overrides){if(ids&&!ids.includes(ov.id))continue;
    for(const [f,s] of Object.entries(ov.slots)){if(!s.path)continue;
      const k=f.startsWith('diffuse')?'color':f=='normal_0'?'normal':f=='specular_0'?'brdf':f=='normal_1'?'dnormal':f=='specular_1'?'dbrdf':null;
      if(k&&!out[k])out[k]={field:f,path:s.path,id:C.d.slice(s.pos+5,s.pos+21)};
      // with two diffuse layers the colour is the print, not a shading or glow layer: the clone commander's backpack has
      // diffuse_0 = snowtrooper AO and diffuse_1 = the clone print; the MagnaGuard has diffuse_0 = its colours, diffuse_1 = glow
      else if(k=='color'&&out.color&&NOT_COLOUR.test(out.color.path)&&!NOT_COLOUR.test(s.path))out.color={field:f,path:s.path,id:C.d.slice(s.pos+5,s.pos+21)};}}
  return out;}
const NOT_COLOUR=/(^|[_/])ao[_.]|_ao$|glow|emissive|_ao_dx11/i;
function tintOf(C,r,ids){const ov=r.overrides.find(o=>(!ids||ids.includes(o.id))&&o.tintEn!=null&&C.d[o.tintEn]===1);return ov?hexOf(ov.colour):null;}

// a character built into a puzzle scene (NPC editor): read from the scene, under its own entity
function sceneRootFor(name){return (typeof NPC!='undefined'&&NPC&&NPC.root&&NPC.scene&&name.toUpperCase()==NPC.scene.split('/').pop().toUpperCase())?NPC.root:null;}
function loadCharacter(name,bytes){
  const C=PF.readCharacter(bytes,sceneRootFor(name));C.d=bytes;
  const hat=/custom_astromech_hat_([a-z])\.prefab/i.exec(new TextDecoder('latin1').decode(bytes));
  if(C.isScene&&!C.root){
    if(!CH)throw new Error('load the character .prefab_baked first, then its preview scene');
    if(C.baseName.toLowerCase()!=CH.C.baseName.toLowerCase())throw new Error('this preview scene is for '+C.baseName+', not '+CH.C.baseName);
    CH.scene={name,bytes,C,src:GAME.srcOf.get(name.toUpperCase())||null};renderCharacter();say('Preview scene added: the roster will show the new look.');return;}
  resetAll();
  const look0=detectLook(bytes,C);setLook(look0);CH={look:look0,name,bytes,C,src:GAME.srcOf.get(name.toUpperCase())||null,donors:[],copy:{anim:-1,sounds:-1,items:{}},items:PF.itemsOf(C),droidTop:hat?hat[1].toUpperCase():null,scene:null,refIndex:new Map(),hidden:new Set(),bodyModel:null,
    bodyModelPath:C.body&&!/super_minifig_dx11/i.test(C.body.model.path)?C.body.model.path:null};
  const index=indexRefs;
  const BI=PF.bodyIds(C),BT=PF.bodyTexIds(C);
  if(C.body)for(const [id] of SLOT_INFO){const s=slots[id].surface;const ids=BI[id];
    s.refs=refsOf(C,C.body,BT[id]||ids);index(s.refs);
    s.color=tintOf(C,C.body,ids)||slots[id].defColor;s.origColor=s.color;paintColor(s);}
  for(const r of C.attachments)partFromRender(C,r,index);
  const hb=PF.hiddenBody(C);CH.origBody=hb;
  setHead(hb.head?'hidden':C.neck&&Math.abs(C.neck.y-HEAD_UP)<0.002?'up':'normal');CH.origHead=headMode;setArms(hb.arms);renderFaction();
  // the prefab's positions already include the lifts (Luke Starkiller's hair at 0.3842 = 0.3742 + his 1 cm neck lift,
  // Rex's hat 3.3 mm up for the pauldron): keep what is in them, so only later changes move a part
  for(const p of parts)p.bakedLift=p.rigid&&Math.abs(p.place.y)>1e-6?partLift(p,headMode=='up'?HEAD_UP:0):0;   // skinned parts sit at 0 and carry no lift
  $('bodySec').hidden=!C.body;$('ownBodyNote').hidden=!!C.body;
  // the game's own minifig maps are useful to see but are not what a mod changes
  renderBodyRows();renderParts();renderCharacter();
  $('expName').value='';$('expId').value='';$('expMod').value='';$('expDesc').value='';updatePaletteChoice();
  if(GAME.entries.size)setTimeout(autoLoadCharacter,0);
  say('Loaded '+C.baseName+(GAME.entries.size?'.':'. Drop its game textures and models to see it (or connect the game folder), then change what you like and export.'));}

// what a character slot holds: rigid models (.gsc) attach to a locator, skinned ones (.ghg) follow the skeleton
function slotKind(r){const m=r.model.path.toLowerCase();const folder=m.split('/').slice(-2,-1)[0]||'';
  return {skinned:/\.ghg$/.test(m),label:(!r.entity?'body model':folder.replace(/^super_/,'').replace(/_/g,' '))+(/\.ghg$/.test(m)?' (skinned)':' (rigid)')};}
function fits(p,model,name){if(!p.slotKind)return null;const sk=/\.ghg$/i.test(name);
  if(p.ownBody)return 'the character\'s own body model cannot be swapped here';
  if(sk!==p.slotKind.skinned)return name+' is '+(sk?'a skinned model (.ghg)':'a rigid model (.gsc)')+' but '+p.entityName+' holds '+(p.slotKind.skinned?'skinned':'rigid')+' models: the game would not show it there';
  return null;}
function setPartModel(p,name,model,bytes){p.model=model;p.meshes=meshesOf(model);uvDefaults(p.surface,model);setupMats(p);p.fit=p.ownBody?null:boneFit(model);if(p.fit){p.place={x:0,y:0,z:0};p.origPlace={x:0,y:0,z:0};}
  if(p.entity&&bytes){const path=PF.selfPath(bytes).toLowerCase();
    if(keyOf(path)==keyOf(p.origModel)){p.newModel=null;p.name=name;return;}
    const names=PF.specialNames(bytes);
    p.newModel={name,bytes,path,selfPath:PF.selfPath(bytes),names};p.name=name;
    p.special=/\.ghg$/i.test(path)?'[All Specials]':(names[0]||'[All Specials]');
    p.rigid=!/\.ghg$/i.test(path);if(!p.rigid&&!p.origPlace)Object.assign(p.place,defaultPlacement(name,model));
    expanded.add('p'+p.id);}
  else p.name=name;}

// one line under a part: which character slot it fills
function partSlotLine(p){const l=document.createElement('div');l.className='hint slotline';
  if(p.entity){l.textContent=(p.ownBody?'Body model':'Slot '+p.entityName+' · '+p.slotKind.label)+(p.newModel?' · new model (game had '+baseFile(p.origModel)+')':p.model?'':' · '+baseFile(p.origModel)+' not loaded');
    if(p.newModel){const u=btn('Undo','icon',()=>{p.newModel=null;p.model=null;p.meshes=[];p.name=baseFile(p.origModel);p.special=p.origSpecial;p.rigid=!/\.ghg$/i.test(p.origModel);renderParts();},'Go back to the game model');u.style.marginLeft='6px';l.append(u);}
    return l;}
  l.textContent='Shown here only: the game won\'t have it unless it fills a slot. Use it as: ';const sel=document.createElement('select');sel.setAttribute('aria-label','Character slot for '+p.name);
  const o0=document.createElement('option');o0.value='';o0.textContent='nothing (view only)';sel.append(o0);
  for(const q of parts.filter(q=>q.entity&&!q.ownBody)){const o=document.createElement('option');o.value=q.entity;const no=fits(q,p.model,p.name);
    o.textContent=q.entityName+' · '+q.slotKind.label+(no?' (won\'t fit)':'');o.disabled=!!no;sel.append(o);}
  sel.onchange=()=>{const q=parts.find(x=>x.entity==sel.value);if(!q)return;
    setPartModel(q,p.name,p.model,p.bytes);for(const [k] of MAPS){const a=p.surface.maps[k];if(a.img)setMap(q.surface,k,a.img,a.name,{src:a.src,game:a.game});}
    q.surface.color=p.surface.color;paintColor(q.surface);q.visible=true;
    parts.splice(parts.indexOf(p),1);renderParts();say(p.name+' now fills '+q.entity+'.');};
  l.append(sel);return l;}
// a part's joint lifts and locator: raise the head or the torso for a neck, torso or hip piece; move a rigid part to another locator
const LIFT_JOINTS=['Hips','SpineBase','Spine','Spine1','Spine2','Neck','Head'];
function attachEditor(p){const w=document.createElement('div');w.className='part-grid';
  (p.lifts||[]).forEach((l,k)=>{const lab=document.createElement('label');lab.textContent='Lifts';lab.title='Moves a joint of the body, and everything above it, up by this much (the game uses this for necks and torso pieces)';
    const box=document.createElement('div');box.style.cssText='display:flex;gap:6px;align-items:center';
    const sel=document.createElement('select');for(const j of new Set([...LIFT_JOINTS,l.joint])){const o=document.createElement('option');o.value=j;o.textContent=j;sel.append(o);}sel.value=l.joint;
    const num=document.createElement('input');num.type='number';num.step='0.5';num.className='txt';num.style.width='6em';num.value=(l.y*1000).toFixed(1);
    const unit=document.createElement('span');unit.className='hint';unit.textContent='mm';
    sel.onchange=()=>{l.joint=sel.value;};num.oninput=()=>{const x=parseFloat(num.value);if(isFinite(x))l.y=x/1000;};
    box.append(sel,num,unit);w.append(lab,box);});
  if(p.rigid&&p.locator){const lab=document.createElement('label');lab.textContent='Locator';lab.title='Where the game hangs this part (shown at its own place here)';
    const sel=document.createElement('select');const names=new Set([p.locator,...((CH&&CH.C.locatorNames)||[])]);for(const n of names){const o=document.createElement('option');o.value=n;o.textContent=n.replace(/_Locator.*$/,'').replace(/_/g,' ');sel.append(o);}
    sel.value=p.locator;sel.onchange=()=>{p.locator=sel.value;};w.append(lab,sel);}
  if(!(p.lifts&&p.lifts.length)&&!(p.rigid&&p.locator)){const h=document.createElement('p');h.className='hint';h.textContent='This part lifts no joint. To raise the head or torso for it, add a part that does (a cape or pauldron) or keep this one with another that does.';w.append(h);}
  return w;}
function specialEditor(p){const w=document.createElement('div');w.className='part-grid';
  const l=document.createElement('label');l.textContent='Part name';l.htmlFor='sp_'+p.id;
  const i=document.createElement('input');i.id='sp_'+p.id;i.value=p.special||'';i.setAttribute('list','spl_'+p.id);i.className='txt';
  i.title='The model part the game draws. Helmets name one (e.g. Hat_Cl2ab); [All Specials] draws everything.';
  const dl=document.createElement('datalist');dl.id='spl_'+p.id;for(const n of ['[All Specials]',...p.newModel.names]){const o=document.createElement('option');o.value=n;dl.append(o);}
  i.oninput=()=>{p.special=i.value;};w.append(l,i,dl);return w;}


// ---------- copying animations, voice and sounds, and item looks from other characters
const cleanName=(s)=>s.replace(/\0[\s\S]*$/,'');
const itemLabel=(it)=>cleanName(it.name)+' ('+it.model.split('/').pop().replace(/_dx11\.gsc$/i,'').toLowerCase()+')';
function addDonor(name,bytes){if(!CH)return;let C;try{C=PF.readCharacter(bytes);}catch(e){say('Could not read '+name+': '+e.message,true);return;}
  if(C.baseName.toLowerCase()==CH.C.baseName.toLowerCase()){say(C.baseName+' is the base already.',true);return;}
  if(CH.donors.some(d=>d.C.baseName.toLowerCase()==C.baseName.toLowerCase())){say(C.baseName+' is in the list already.');return;}
  C.d=bytes;CH.donors.push({name:C.baseName,C,bytes,items:PF.itemsOf(C),anim:PF.animSet(C),sounds:PF.soundPairs(CH.C,C)});
  $('donorSearch').value='';$('donorHits').textContent='';renderCopy();renderItems();say(C.baseName+' added: choose below what to copy from it.');}
function removeDonor(i){CH.donors.splice(i,1);for(const q of parts.slice())if(q.added){if(q.added.donor==i)parts.splice(parts.indexOf(q),1);else if(q.added.donor>i)q.added.donor--;}renderParts();CH.addItems=(CH.addItems||[]).filter(a=>a.donor!==i).map(a=>({...a,donor:a.donor>i?a.donor-1:a.donor}));renderItems();loadItemProps(CH);const fix=(v)=>v==i?-1:v>i?v-1:v;CH.copy.anim=fix(CH.copy.anim);CH.copy.sounds=fix(CH.copy.sounds);
  for(const k of Object.keys(CH.copy.items)){const c=CH.copy.items[k];if(!c)continue;if(c[0]==i)CH.copy.items[k]=null;else if(c[0]>i)c[0]--;}renderCopy();}
function selectRow(label,opts,value,onchange){const l=document.createElement('label');l.textContent=label;const s=document.createElement('select');
  for(const [v,t,dis] of opts){const o=document.createElement('option');o.value=v;o.textContent=t;if(dis)o.disabled=true;s.append(o);}
  s.value=value;s.onchange=()=>{onchange(s.value);renderCopy();};const id='cp'+Math.random().toString(36).slice(2);s.id=id;l.htmlFor=id;$('copyRows').append(l,s);}
function renderCopy(){const box=$('copyRows'),chips=$('donorChips');box.textContent='';chips.textContent='';if(!CH)return;
  CH.donors.forEach((d,i)=>{const c=document.createElement('span');c.className='chip';c.textContent=d.name;const b=document.createElement('button');b.textContent='×';b.title='Remove '+d.name;b.onclick=()=>removeDonor(i);c.append(b);chips.append(c);});
  if(!CH.donors.length)return;const base=CH.C.baseName+' (base)';const D=CH.donors;
  // everything from one character
  const all=D.findIndex((d,i)=>CH.copy.anim==i&&CH.copy.sounds==i&&CH.items.every((it,k)=>{const c=CH.copy.items[it.path];return d.items[k]?c&&c[0]==i&&c[1]==d.items[k].path:!c;}));
  const none=CH.copy.anim<0&&CH.copy.sounds<0&&CH.items.every(it=>!CH.copy.items[it.path]);
  selectRow('Everything',[['mix',none?'—':'Mixed (set below)',true],['-1',base],...D.map((d,i)=>[String(i),d.name])],none?'-1':all>=0?String(all):'mix',(v)=>{const i=+v;
    CH.copy.anim=i;CH.copy.sounds=i;for(const [k,it] of CH.items.entries()){const u=i>=0&&D[i].items[k];CH.copy.items[it.path]=u?[i,u.path]:null;}loadItemProps(CH);});
  const sep=document.createElement('div');sep.className='sep';box.append(sep);
  selectRow('Animations',[['-1',base],...D.map((d,i)=>[String(i),d.name+(d.anim?'':' (none found)'),!d.anim])],String(CH.copy.anim),(v)=>CH.copy.anim=+v);
  selectRow('Voice and sounds',[['-1',base],...D.map((d,i)=>[String(i),d.name+' ('+d.sounds.pairs.length+' of '+d.sounds.total+' match)',!d.sounds.pairs.length])],String(CH.copy.sounds),(v)=>CH.copy.sounds=+v);
  if(!CH.items.length){const l=document.createElement('label');l.textContent='Items';const t=document.createElement('span');t.className='hint';t.textContent=CH.C.baseName+' carries no items.';box.append(l,t);}
  for(const it of CH.items){const c=CH.copy.items[it.path];const opts=[['',base+': '+itemLabel(it)]];
    D.forEach((d,i)=>d.items.forEach(u=>opts.push([i+'|'+u.path,d.name+': '+itemLabel(u)])));
    selectRow('Item: '+cleanName(it.name),opts,c?c[0]+'|'+c[1]:'',(v)=>{if(!v){CH.copy.items[it.path]=null;loadItemProps(CH);return;}const j=v.indexOf('|');CH.copy.items[it.path]=[+v.slice(0,j),v.slice(j+1)];loadItemProps(CH);});}
  // attachments the donors have and the character hasn't (hats, capes, hair, satchels…)
  {const opts=[['','Choose an attachment…']];D.forEach((d,i)=>{for(const r of donorAttachments(i))opts.push([i+'|'+r.entity,d.name+': '+r.entity+' ('+baseFile(r.model.path).toLowerCase()+')']);});
    if(C_SCENE())opts.splice(1);
    selectRow('Add attachment',opts.length>1?opts:[['',C_SCENE()?'Not for characters placed in a scene':'Nothing new to add',true]],'',(v)=>{if(!v)return;const j=v.indexOf('|');addAttachment(+v.slice(0,j),v.slice(j+1));});}
  issueKey='';renderIssues();}
const C_SCENE=()=>!!(CH&&CH.C.root!=null);
// ---------- items: each item's model and the shot it fires, pointed at other game files
// CH.itemEdits[item path] = {model:{path,id}, shot:{path,id}}
const gamePaths=(re)=>[...new Set([...GAME.entries.values()].map(e=>e.path).filter(p=>re.test(p)))].sort();
async function gameFileRef(path){const e=findGame(path);if(!e)throw new Error(path+' is not in the game files');const b=await readGame(e);return {path:e.path,id:PF.headerId(b)};}
// an item mesh's pictures: the slots of its fullest material override (the one the preview shows), by field
const ITEM_TEX=[['diffuse','Colour'],['normal_0','Normal'],['specular_0','BRDF'],['normal_1','Decal normal'],['specular_1','Decal BRDF']];
const ITEM_TEX_KIND={diffuse_0:'color',diffuse_1:'color',normal_0:'normal',specular_0:'brdf',normal_1:'dnormal',specular_1:'dbrdf'};
function itemTexOverride(r){const n=(o)=>Object.values(o.slots||{}).filter(x=>x.path).length;return [...(r.overrides||[])].filter(o=>o.id>=1).sort((a,b)=>n(b)-n(a)||b.id-a.id)[0]||null;}
// the colour picture goes where the override already has one (diffuse_1 is the print layer, diffuse_0 the base), else the print
function itemColourField(ov){return ov.slots.diffuse_1&&ov.slots.diffuse_1.path?'diffuse_1':ov.slots.diffuse_0&&ov.slots.diffuse_0.path?'diffuse_0':ov.slots.diffuse_1?'diffuse_1':'diffuse_0';}
function itemTexRows(it,ed,row,lab){
  const meshes=it.renders.filter(r=>r.shown&&!/(^|\/)loc(ator)?_[^/]*$/i.test(r.path));
  for(const r of meshes){const ov=itemTexOverride(r);if(!ov)continue;
    const box=document.createElement('div');box.style.cssText='display:flex;flex-direction:column;gap:4px;min-width:0';
    for(const [key,label] of ITEM_TEX){const field=key=='diffuse'?itemColourField(ov):key;const sl=ov.slots[field];if(!sl)continue;
      ed.tex=ed.tex||{};const te=ed.tex[r.path]||(ed.tex[r.path]={});const m=te[field];
      const line=document.createElement('div');line.style.cssText='display:flex;gap:6px;align-items:center;flex-wrap:wrap';
      const nm=document.createElement('span');nm.className='tex';
      nm.textContent=label+': '+(m?(m.cleared?'none':m.src?m.src.name+' (your file)':m.game.path.split('/').pop()+' (game)'):(sl.path?sl.path.split('/').pop():'none'));
      const fin=document.createElement('input');fin.type='file';fin.accept='.png,.jpg,.jpeg,.webp,.dds,.texture';fin.hidden=true;
      fin.onchange=async()=>{const f=fin.files[0];fin.value='';if(!f)return;try{te[field]={src:f,img:await loadImage(f)};say(cleanName(it.name)+': '+label.toLowerCase()+' set to '+f.name+'.');}catch(e){say('Could not read '+f.name+': '+e.message,true);}renderItems();loadItemProps(CH);};
      const bf=btn('File…','icon',()=>fin.click(),'Use a picture from your computer (PNG, JPG, DDS or a game .texture)');
      const bg=btn('Game…','icon',()=>openPicker(line,/\.texture$/i,'Search game textures',async(p)=>{te[field]={game:{path:p}};renderItems();loadItemProps(CH);}),'Use a texture from the game files');
      const bc=btn(m?'Undo':'Clear','icon',()=>{if(m)delete te[field];else te[field]={cleared:true};renderItems();loadItemProps(CH);},m?'Back to its own':'Leave this slot empty');
      if(!m&&!sl.path)bc.hidden=true;
      line.append(nm,bf,bg,bc,fin);box.append(line);}
    row.append(lab(meshes.length>1?'Textures · '+r.model.split('/').pop().replace(/_dx11\.[^.]+$/i,''):'Textures'),box);}}
// what export writes for the item texture edits: one handle per slot, pointed at the encoded or game picture (or emptied)
async function itemTexSwaps(texFor){const out=[];if(!CH||!CH.itemEdits)return out;
  for(const it of CH.items){const ed=CH.itemEdits[it.path];if(!ed||!ed.tex||CH.copy.items[it.path])continue;
    for(const [rp,te] of Object.entries(ed.tex)){const r=it.renders.find(x=>x.path==rp);const ov=r&&itemTexOverride(r);if(!ov)continue;
      const stem=(r.model.split('/').pop().replace(/_dx11\.[^.]+$/i,'')+'_'+it.name).replace(/[^A-Za-z0-9_]/g,'_');
      for(const [field,m] of Object.entries(te)){const sl=ov.slots[field];if(!sl)continue;
        const t=m.cleared?null:await texFor(m,'items',stem+'_'+(ITEM_TEX_KIND[field]=='color'?'diff':KIND_TAG[ITEM_TEX_KIND[field]]),null);
        if(t===undefined)continue;out.push({pos:sl.pos,path:t?t.path:null,id:t?t.id:null});}}}
  return out;}
function renderItems(){const sec=$('itemsSec'),box=$('itemRows');box.textContent='';sec.hidden=!CH||!CH.items.length;if(!CH)return;
  CH.itemEdits=CH.itemEdits||{};
  for(const it of CH.items){const ed=CH.itemEdits[it.path]||(CH.itemEdits[it.path]={});const hs=PF.itemHandles(CH.C,it);
    const shots=[...new Set(hs.filter(h=>h.field=='Projectile Graph'&&h.path).map(h=>h.path))];
    const row=document.createElement('div');row.className='item-row';const t=document.createElement('b');t.textContent=cleanName(it.name);row.append(t);
    const lab=(x)=>{const l=document.createElement('span');l.className='hint';l.textContent=x;return l;};
    // model
    const cur=document.createElement('span');cur.className='tex';cur.textContent=ed.custom?ed.custom.name+' (your file)':(ed.model?ed.model.path:it.model).split('/').pop()+(ed.model?' (new)':'');
    const mb=btn(ed.model||ed.custom?'Undo':'Change…','icon',()=>{if(ed.model||ed.custom){ed.model=null;ed.custom=null;renderItems();loadItemProps(CH);return;}
      openPicker(row,/\.gsc$/i.test(it.model)?/^(additionalcontent\/[^/]+\/)?chars\/(items|super_character\/items)\/.*\.gsc$|^chars\/.*items.*\.gsc$/:/\.ghg$/,'Search items, for example blaster',async(p)=>{
        try{ed.model=await gameFileRef(p);say(cleanName(it.name)+' will use '+p.split('/').pop()+'.');
          // a modded model outside the folder its header names for its shaders draws nothing in the game
          const e=findGame(p);const cd=e&&PF.companionDir(await readGame(e));const own=p.slice(0,p.lastIndexOf('/')+1).toUpperCase();
          if(cd&&cd!==own)say(p.split('/').pop()+' is in '+own.toLowerCase()+' but looks for its shaders and textures in '+cd.toLowerCase()+', so the game will show nothing. Import it again in Forge (Import as a new mod) and choose that one.',true);}
        catch(e){say(e.message,true);}renderItems();loadItemProps(CH);});},'Use another model for this item');
    // a .gsc from your computer, with its .nxg_textures and .pc_shaders (chosen together)
    const fin=document.createElement('input');fin.type='file';fin.multiple=true;fin.accept='.gsc,.GSC,.nxg_textures,.NXG_TEXTURES,.pc_shaders,.PC_SHADERS';fin.hidden=true;
    fin.onchange=async()=>{const fs=[...fin.files];fin.value='';const g=fs.find(f=>/\.gsc$/i.test(f.name));if(!g){say('Choose the item\'s .gsc (with its .nxg_textures and .pc_shaders).',true);return;}
      try{const bytes=new Uint8Array(await g.arrayBuffer());const m=parseModel(bytes.slice().buffer);if(!m.pieces.length)throw new Error('no visible mesh in it');
        ed.custom={name:g.name,bytes,selfPath:PF.selfPath(bytes)};ed.model=null;
        const stem=g.name.replace(/\.[^.]+$/,'').toLowerCase();const got=[];
        for(const f of fs)if(f!==g){const ext=f.name.split('.').pop().toLowerCase();extraFiles.set(stem+'.'+ext,{name:f.name,data:new Uint8Array(await f.arrayBuffer())});got.push(ext);}
        const miss=['nxg_textures','pc_shaders'].filter(x=>!got.includes(x));
        say(cleanName(it.name)+' will use '+g.name+'.'+(miss.length?' Without its .'+miss.join(' and .')+', the files of the model it replaces are used.':''));}
      catch(e){say('Could not use '+g.name+': '+e.message,true);}
      renderItems();loadItemProps(CH);};
    const fb=btn('From file…','icon',()=>fin.click(),'Use a .gsc from your computer (choose its .nxg_textures and .pc_shaders with it)');
    const mw=document.createElement('div');mw.style.cssText='display:flex;gap:6px;align-items:center;min-width:0;flex-wrap:wrap';mw.append(cur,mb,fb,fin);row.append(lab('Model'),mw);
    // shot
    if(shots.length){const sel=document.createElement('select');sel.className='txt';
      const list=gamePaths(/^assets\/projectiles[^/]*\/.*\.prefab_baked$/);const curShot=ed.shot?ed.shot.path:shots[0];
      for(const p of [...new Set([shots[0],...list])]){const o=document.createElement('option');o.value=p;o.textContent=p.split('/').pop().replace(/\.prefab_baked$/,'')+(p==shots[0]?' (its own)':'');sel.append(o);}
      sel.value=curShot;sel.onchange=async()=>{if(sel.value==shots[0]){ed.shot=null;return;}try{ed.shot=await gameFileRef(sel.value);}catch(e){say(e.message,true);sel.value=shots[0];ed.shot=null;}};
      row.append(lab('Shot'),sel);}
    // a lightsaber's blade colour (its glow, core and light are set together)
    const sc=saberOf(it);
    if(sc){const col=document.createElement('input');col.type='color';const rgb=saberRGB(it);col.value=hexOf3(rgb);col.setAttribute('aria-label',cleanName(it.name)+' blade colour');
      col.oninput=()=>{ed.saber=col.value;};const und=btn('Undo','icon',()=>{ed.saber=null;renderItems();},'Back to its own colour');und.hidden=!ed.saber;
      col.onchange=()=>{und.hidden=false;};
      const cw=document.createElement('div');cw.style.cssText='display:flex;gap:6px;align-items:center';cw.append(col,pipette(col),und);row.append(lab('Blade'),cw);}
    const cols=document.createElement('div');cols.className='item-cols';cols.dataset.item=it.path;row.append(lab('Colours'),cols);
    // pictures: not while the item is copied whole from another character (its look is the donor's then)
    if(!CH.copy.items[it.path]&&!ed.model&&!ed.custom)itemTexRows(it,ed,row,lab);
    box.append(row);}
  renderAddItems(box);fillItemColours();}
// one colour box per material of each drawn part of an item (from the loaded view models); changes show at once and are
// written to the item's material overrides on export
function fillItemColours(){if(!CH)return;for(const el of document.querySelectorAll('#itemRows .item-cols')){el.textContent='';
    const it=CH.items.find(x=>x.path==el.dataset.item);if(!it)continue;const ed=CH.itemEdits[it.path]||(CH.itemEdits[it.path]={});ed.tints=ed.tints||{};
    const edits=props.filter(pr=>pr.edit&&pr.itemRef===it).flatMap(pr=>pr.edit);
    if(!edits.length){el.textContent=props.length?'none':'loading…';el.className='item-cols hint';continue;}el.className='item-cols';
    for(const e of edits){const w=document.createElement('label');w.style.cssText='display:inline-flex;gap:4px;align-items:center;margin:0 8px 4px 0';
      const col=document.createElement('input');col.type='color';col.value=e.surface.color;col.setAttribute('aria-label',cleanName(it.name)+' '+e.label+' colour');
      col.oninput=()=>{e.surface.color=col.value;paintColor(e.surface);ed.tints[e.key]=col.value;};
      const t=document.createElement('span');t.className='hint';t.textContent=e.label;w.append(t,col,pipette(col));el.append(w);}}}
function itemTintWrites(){const floats=[],flags=[];if(!CH)return {floats,flags};
  for(const it of CH.items){const ed=CH.itemEdits&&CH.itemEdits[it.path];if(!ed||!ed.tints)continue;
    for(const [key,hex] of Object.entries(ed.tints)){const [rp,id]=key.split('|');const r=it.renders.find(x=>x.path==rp);const ov=r&&(r.overrides||[]).find(o=>o.id==id);
      if(!ov||ov.tint==null)continue;floats.push({pos:ov.tint,values:linOf(hex)});if(ov.tintEn!=null)flags.push({pos:ov.tintEn,value:1});}}
  return {floats,flags};}
// whole items from the characters under Copy from other characters (Rex's left pistol for a second weapon): copied into the
// character's Items with any component classes its file lacks; the game decides whether it equips both
function renderAddItems(box){CH.addItems=CH.addItems||[];
  for(const [k,a] of CH.addItems.entries()){const d=CH.donors[a.donor];const row=document.createElement('div');row.className='item-row';
    const t=document.createElement('b');t.textContent=cleanName(a.name)+' (from '+d.name+')';row.append(t,btn('Remove','icon',()=>{CH.addItems.splice(k,1);renderItems();loadItemProps(CH);},'Leave this item out'));box.append(row);}
  const opts=[];CH.donors.forEach((d,i)=>{for(const it of d.items){if(CH.items.some(x=>x.name.toLowerCase()==it.name.toLowerCase()))continue;if(CH.addItems.some(a=>a.donor==i&&a.name==it.name))continue;opts.push([i,it]);}});
  const row=document.createElement('div');row.className='item-row';const sel=document.createElement('select');sel.className='txt';
  const o0=document.createElement('option');o0.value='';o0.textContent=CH.donors.length?'Add an item from another character…':'Add characters under Copy from other characters to take their items';sel.append(o0);
  for(const [i,it] of opts){const o=document.createElement('option');o.value=i+'|'+it.name;o.textContent=itemLabel(it)+' · '+CH.donors[i].name;sel.append(o);}
  sel.disabled=!opts.length;
  sel.onchange=()=>{if(!sel.value)return;const j=sel.value.indexOf('|');const i=+sel.value.slice(0,j),name=sel.value.slice(j+1);
    try{const g=PF.graftable(CH.C,CH.donors[i].C,name,'Items');if(g.differ&&g.differ.includes('TypeList'))throw new Error('its file has other basic types');}catch(e){say('Cannot add '+name+': '+e.message,true);sel.value='';return;}
    CH.addItems.push({donor:i,name});say(cleanName(name)+' will be added to '+CH.C.baseName+'. Its classes are copied too if needed.');renderItems();loadItemProps(CH);};
  row.append(sel);box.append(row);}
const hexOf3=(c)=>'#'+c.map(x=>Math.round(Math.max(0,Math.min(1,x))*255).toString(16).padStart(2,'0')).join('');
// a searchable list of game files under an item row; pick → cb(path)
function openPicker(row,re,ph,cb){row.querySelector('.pick-wrap')?.remove();const w=document.createElement('div');w.className='pick-wrap';w.style.gridColumn='1/-1';
  const q=document.createElement('input');q.type='search';q.className='txt';q.placeholder=ph;const list=document.createElement('div');list.className='pick-list';
  const all=gamePaths(re);const show=()=>{list.textContent='';const terms=q.value.toLowerCase().split(/\s+/).filter(Boolean);let n=0;
    for(const p of all){if(!terms.every(x=>p.includes(x)))continue;if(++n>150)break;const b=document.createElement('button');b.type='button';b.textContent=p;b.onclick=()=>{w.remove();cb(p);};list.append(b);}
    if(!n)list.textContent=all.length?'Nothing matches.':'No such files in the game index.';};
  q.oninput=show;w.append(q,list);row.append(w);show();q.focus();}
// the preview scene's held items should show the models the prefab ends with, also when the prefab already had them
// (a character reopened from its mod, whose scene was made before): a scene item model nothing in the prefab uses is
// paired with the prefab item named after it (BLASTERMEDIUM_BLACK for blastermedium_dx11.gsc), or with the one
// custom-model item when only one is left
// the object names inside every model the export points at (packaged or from the game): a render draws its model's
// object by name, so a swapped-in model needs the render to name one of its own (PF.apply fixes the names)
async function modelNodeNames(plan,files){const want=new Set(),out={};
  for(const x of [].concat(plan.handleSwaps||[],plan.pathSwaps||[]))if(x.path)want.add(x.path.toLowerCase());
  for(const pc of plan.parts||[])if(pc.model&&pc.model.path)want.add(pc.model.path.toLowerCase());
  for(const it of (CH&&CH.items)||[])if(it.model)want.add(it.model.toLowerCase());   // models already in place get their names checked too
  for(const p of want){if(!/\.gsc$/.test(p))continue;
    const own=(files||[]).find(f=>f[0].toLowerCase().replace(/\\/g,'/').endsWith(p));
    try{const b=own?own[1]:findGame(p)?await readGame(findGame(p)):null;if(b){const n=PF.gscNodeNames(b instanceof Uint8Array?b:new Uint8Array(b));if(n.length)out[p]=n;}}catch(e){}}
  return out;}
function sceneItemSync(sceneBytes,done){if(!CH)return [];
  const txt=PF.latin(sceneBytes,0,sceneBytes.length),seen=new Set();
  for(const m of txt.matchAll(/chars\/items\/[A-Za-z0-9_\/]+_dx11\.gsc/gi)){const h=m.index-25;
    if(h>=0&&sceneBytes[h]===2&&sceneBytes[h+1]===0&&sceneBytes[h+4]===1)seen.add(m[0].toLowerCase());}
  const finals=CH.items.map(it=>{const sw=done.find(x=>x.from.toLowerCase()==it.model.toLowerCase());
    const h=PF.itemHandles(CH.C,it).find(x=>x.field=='Model Resource'&&x.path&&x.path.toLowerCase()==it.model.toLowerCase());
    return {name:((it.renders[0]&&it.renders[0].path)||it.path).split('/').pop().toLowerCase(),model:(sw?sw.path:it.model).toLowerCase(),
      id:sw?sw.id:h?CH.bytes.slice(h.pos+5,h.pos+21):null};}).filter(f=>f.id);
  const used=new Set(finals.map(f=>f.model)),out=[];
  const known=new Set(CH.items.flatMap(it=>it.renders.map(r=>r.model.toLowerCase())));   // an item's other meshes are not stale models
  const left=[...seen].filter(p=>!used.has(p)&&!known.has(p)&&!done.some(x=>x.from.toLowerCase()==p));
  const want=finals.filter(f=>!seen.has(f.model));
  for(const p of left){const stem=p.split('/').pop().replace(/_dx11\.gsc$/,'');
    let f=want.filter(w=>w.name.startsWith(stem));
    if(f.length!=1){const custom=want.filter(w=>/\/custom\//.test(w.model)||!findGame(w.model));if(left.length==1&&custom.length==1)f=custom;}
    if(f.length==1)out.push({from:p,path:f[0].model,id:f[0].id});}
  return out;}
// an item whose model is swapped loses its other meshes (the DC15's barrel end): their render names, for PF.apply
// the GUID v1 gives a custom roster row (GetCustomCharacterCApi1Guid): UUID v5, OID namespace, of the entry name
// (plain SHA-1 here: crypto.subtle isn't there in every page the Mod Manager opens)
function entryGuid(name){const ns=[0x6b,0xa7,0xb8,0x12,0x9d,0xad,0x11,0xd1,0x80,0xb4,0x00,0xc0,0x4f,0xd4,0x30,0xc8];
  const h=sha1(new Uint8Array([...ns,...new TextEncoder().encode(name)])).slice(0,16);h[6]=(h[6]&15)|80;h[8]=(h[8]&63)|128;return h;}
function sha1(m){const l=m.length,n=((l+8>>6)+1)*16,w=new Uint32Array(n);for(let i=0;i<l;i++)w[i>>2]|=m[i]<<(24-(i&3)*8);
  w[l>>2]|=0x80<<(24-(l&3)*8);w[n-1]=l*8;let a=0x67452301,b=0xefcdab89,c=0x98badcfe,d=0x10325476,e=0xc3d2e1f0;const x=new Uint32Array(80);
  for(let i=0;i<n;i+=16){for(let t=0;t<80;t++)x[t]=t<16?w[i+t]:((v=>v<<1|v>>>31)(x[t-3]^x[t-8]^x[t-14]^x[t-16]));
    let A=a,B=b,C=c,D=d,E=e;for(let t=0;t<80;t++){const f=t<20?(B&C|~B&D)+0x5a827999:t<40?(B^C^D)+0x6ed9eba1:t<60?(B&C|B&D|C&D)+0x8f1bbcdc:(B^C^D)+0xca62c1d6;
      const T=((A<<5|A>>>27)+f+E+x[t])>>>0;E=D;D=C;C=(B<<30|B>>>2)>>>0;B=A;A=T;}
    a=a+A>>>0;b=b+B>>>0;c=c+C>>>0;d=d+D>>>0;e=e+E>>>0;}
  const o=new Uint8Array(20);[a,b,c,d,e].forEach((v,i)=>{o[i*4]=v>>>24;o[i*4+1]=v>>>16&255;o[i*4+2]=v>>>8&255;o[i*4+3]=v&255;});return o;}
function itemHideNodes(){const out=[];if(!CH||!CH.itemEdits)return out;
  for(const it of CH.items){const ed=CH.itemEdits[it.path];if(!ed||!(ed.model||ed.custom)||saberOf(it))continue;
    for(const r of it.renders){if(r.model.toLowerCase()==it.model.toLowerCase()||/(^|\/)loc(ator)?_[^/]*$/i.test(r.path))continue;
      const h=r.handles.find(x=>x.field=='Model Resource'&&x.path);const at=h&&PF.nodeNameAt(CH.bytes,h.pos);
      if(at&&!/^loc_/i.test(at.name))out.push({path:r.model,name:at.name});}}
  return out;}
function itemSwaps(){const out=[];if(!CH||!CH.itemEdits)return out;
  for(const it of CH.items){const ed=CH.itemEdits[it.path];if(!ed)continue;const hs=PF.itemHandles(CH.C,it);
    if(ed.model)for(const h of hs)if(h.field=='Model Resource'&&h.path&&h.path.toLowerCase()==it.model.toLowerCase())out.push({pos:h.pos,path:ed.model.path,id:ed.model.id});
    if(ed.shot)for(const h of hs)if(h.field=='Projectile Graph'&&h.path)out.push({pos:h.pos,path:ed.shot.path,id:ed.shot.id});}
  return out;}
// what export hands to PF.apply: one entry per donor with what it gives
function donorPlan(){if(!CH)return [];const out=[];
  CH.donors.forEach((d,i)=>{const items=CH.items.filter(it=>{const c=CH.copy.items[it.path];return c&&c[0]==i;}).map(it=>[it.path,CH.copy.items[it.path][1]]);
    const e={C:d.C,label:d.name,anim:CH.copy.anim==i,sounds:CH.copy.sounds==i,items};if(e.anim||e.sounds||items.length)out.push(e);});
  return out;}
function copyIssues(){if(!CH||!CH.donors.length)return [];const out=[];const D=CH.donors;
  const a=D[CH.copy.anim];if(a){if(!a.C.body!==!CH.C.body)out.push('Animations from '+a.name+' are made for a different body than '+CH.C.baseName+"'s, so they may not play right.");}
  const s=D[CH.copy.sounds];if(s&&s.sounds.pairs.length<s.sounds.total)out.push((s.sounds.total-s.sounds.pairs.length)+' of '+CH.C.baseName+"'s "+s.sounds.total+' sounds have no match in '+s.name+' and stay the base\'s.');
  for(const it of CH.items){const c=CH.copy.items[it.path];if(!c)continue;const d=D[c[0]],u=d.items.find(x=>x.path==c[1]);if(!u)continue;
    out.push('Item '+cleanName(it.name)+' takes the look of '+d.name+"'s "+cleanName(u.name)+' only: it is still used like '+CH.C.baseName+"'s item"+(u.renders.length!=it.renders.length?' and only '+Math.min(u.renders.length,it.renders.length)+' of its models are swapped':'')+'.');}
  return out;}
let donorTimer=0;$('donorSearch').oninput=()=>{clearTimeout(donorTimer);donorTimer=setTimeout(searchDonors,120);};
function searchDonors(){const box=$('donorHits');box.textContent='';const q=$('donorSearch').value.trim().toLowerCase();if(!q)return;
  if(!GAME.entries.size){box.textContent='';say('Connect the game folder to search its characters, or add a .prefab_baked file.',true);return;}
  const out=[];const seen=new Set();for(const [p,e] of GAME.entries){if(p!==e.path||seen.has(e))continue;if(!/\.prefab_baked$/i.test(p)||!/(^|\/)chars\/minifig\//.test(p))continue;
    const f=p.split('/').pop();if(!f.includes(q))continue;seen.add(e);out.push(e);if(out.length>=40)break;}
  for(const e of out){const b=document.createElement('button');b.className='hit';const n=e.path.split('/');const a=document.createElement('span');a.className='hit-name';a.textContent=n.pop();
    const d=document.createElement('span');d.className='hit-dir';d.textContent=n.join('/')+' · '+e.src;b.append(a,d);b.title='Copy from '+e.path;
    b.onclick=async()=>{try{say('Reading '+e.path.split('/').pop()+'…');addDonor(e.path.split('/').pop(),await readGame(e));}catch(err){say('Could not read it: '+err.message,true);}};box.append(b);}
  if(!out.length){const t=document.createElement('div');t.className='hint';t.style.padding='4px 6px';t.textContent='No character prefab matches.';box.append(t);}}
$('donorFileBtn').onclick=()=>$('donorFile').click();
$('donorFile').onchange=async(e)=>{const f=e.target.files[0];e.target.value='';if(f)addDonor(f.name,new Uint8Array(await f.arrayBuffer()));};

// what the character panel shows: base, abilities, preview, and the game files still to drop
function renderCharacter(){const sec=$('charSec'),ex=$('exportSec');sec.hidden=ex.hidden=!CH;if(!CH)return;const C=CH.C;
  $('charBase').textContent=C.baseName;$('charRow').textContent=C.roster?C.roster.name:'(none found)';
  $('charScene').textContent=CH.scene?CH.scene.name:'not loaded: drop '+C.baseName.toLowerCase()+'_cheapminifig.scene_baked so the roster shows the new look';
  const need=[];
  for(const p of parts)if(p.entity&&!p.model&&!p.newModel)need.push(baseFile(p.origModel));
  for(const o of allOwners())if(o.surface.refs&&o.surface.refs.color&&!o.surface.maps.color.img&&!o.surface.maps.color.cleared)need.push(baseFile(o.surface.refs.color.path));
  const u=[...new Set(need)];$('charNeed').textContent=u.length?'To see it as in the game, drop: '+u.join(', '):'All its models and prints are loaded.';
  renderSlots();renderCopy();renderItems();issueKey='';renderIssues();
  if(!$('expId').value)$('internalName').textContent='';else $('internalName').textContent=internalName($('expId').value,C.baseName);}

// a custom model goes in under a name of its own: its file, its header and the shader and texture-list files it names all agree,
// it gets its own resource id (which the prefab then uses), and it cannot replace a game model or another mod's
function sameLen(s,L,salt){s=s.toLowerCase().replace(/[^a-z0-9_]/g,'');const h=PF.crc32(PF.enc(salt)).toString(36).padStart(7,'0');while(s.length<L)s+=h;return s.slice(0,L);}
// dirFrom: the folder to pack it in (a puzzle scene's copy goes next to the model it replaces, so the scene's load
// list only renames that file)
// fit: a puzzle scene's model path the new model takes over (in place, so its file name can't be longer; the model's
// own name, which its .pc_shaders and .nxg_textures follow, keeps its length)
async function packModel(p,P,tag,dirFrom,fit){const B=p.newModel.bytes,sp=p.newModel.selfPath;const ext=sp.split('.').pop().toUpperCase();
  // the folder its header names for its companions (chars/items for a blaster), or the game finds no shaders for it
  const ds=dirFrom||sp;const dir=PF.companionDir(B)||ds.slice(0,ds.lastIndexOf('/')+1).toUpperCase();const fileStem=p.newModel.name.replace(/\.[^.]+$/,'').toLowerCase();
  const ref=(PF.modelStem(B)||sp.split('/').pop().replace(/_dx11\.[^.]+$/i,'')).toLowerCase();
  let U=sameLen(ref.split('_')[0]+'_'+P+(tag||''),ref.length,P+'|'+ref+'|'+tag);if(U===ref)U=U.slice(0,-1)+(U.endsWith('z')?'y':'z');
  const id=new Uint8Array(16);crypto.getRandomValues(id);
  let F=U;if(fit){const oldStem=fit.split('/').pop().replace(/_dx11\.[^.]+$/i,'').replace(/\.[^.]+$/,'');
    if(F.length>oldStem.length){F=sameLen(ref.split('_')[0]+'_'+P+(tag||''),oldStem.length,P+'|file|'+ref+'|'+tag);if(F===oldStem.toLowerCase())F=F.slice(0,-1)+(F.endsWith('z')?'y':'z');}}
  // (the model itself goes in the folder of the one it replaces; its companions where its header looks for them)
  const gdir=fit?fit.slice(0,fit.lastIndexOf('/')+1).toUpperCase():dir;
  const files=[[gdir+F.toUpperCase()+'_DX11.'+ext,PF.retargetHeader(PF.renameInHeader(B,ref,U),gdir+F.toUpperCase()+'_DX11.'+ext,id)]];const missing=[];
  for(const e2 of ['pc_shaders','nxg_textures']){let src=null;
    for(const k of [fileStem+'.'+e2,ref+'_dx11.'+e2])if(!src&&extraFiles.has(k))src=extraFiles.get(k).data;
    // not dropped: the files of the game model it was made from, then those of the model it replaces
    for(const g of [dir.toLowerCase()+ref+'_dx11.'+e2,p.origModel.replace(/\.[^./]+$/,'.'+e2)]){if(src)break;const e=findGame(g);if(e){try{src=await readGame(e);}catch(err){}}}
    if(!src){missing.push(e2);continue;}
    // the companion names the model it belongs to (a shaders file names its GSC): that name follows the model's new one
    let c=PF.renameInHeader(src,ref,U);
    files.push([dir+U.toUpperCase()+'_DX11.'+e2.toUpperCase(),PF.retargetHeader(c,dir+U.toUpperCase()+'_DX11.'+e2)]);}
  return {path:(gdir+F+'_dx11.'+ext).toLowerCase(),id,files,missing};}
// a changed scene of the same size as unpack patches (each replaces every place its bytes are found): each run of
// changed bytes with enough bytes around it that every place those bytes are found changes the same way
function scenePatches(a,b){const hx=(x)=>Array.from(x,c=>c.toString(16).padStart(2,'0')).join('');
  const places=(st,en)=>{const p=a.subarray(st,en),r=[];for(let i=a.indexOf(p[0]);i>=0&&i<=a.length-p.length;i=a.indexOf(p[0],i+1)){let j=1;while(j<p.length&&a[i+j]===p[j])j++;if(j===p.length)r.push(i);}return r;};
  const same=(st,en)=>places(st,en).every(q=>{for(let k=0;k<en-st;k++)if(b[q+k]!==b[st+k])return false;return true;});
  const out=[],seen=new Set();let i=0,floor=0;const n=a.length;
  while(i<n){if(a[i]===b[i]){i++;continue;}let last=i,j=i;while(j<n&&j-last<32){if(a[j]!==b[j])last=j;j++;}
    let st=i,en=last+1;const grow=()=>{if(st>floor)st--;if(en<n)en++;};
    while(en-st<24&&(st>floor||en<n))grow();
    while(!same(st,en)&&en-st<4096&&(st>floor||en<n))grow();
    if(!same(st,en))throw new Error('a change at byte '+i+' of the scene could not be made into a patch');
    const f=hx(a.subarray(st,en));if(!seen.has(f)){seen.add(f);out.push({find:f,replace:hx(b.subarray(st,en))});}floor=en;i=en;}
  return out;}
// NPC editor: the area's scene is patched in place, so the copy's name keeps the base's length: the base with its
// last characters replaced by "_" and a short code from the mod, area and character
function npcName(base,key){const L=base.length;const h=PF.crc32(PF.enc(key)).toString(36).padStart(7,'0');
  if(L<8)return internalName(h,base);return (base.slice(0,L-6)+'_'+h.slice(-5)).toLowerCase();}
function internalName(id,base){const L=base.length;const s=id.replace(/[^A-Za-z0-9]/g,'');const h=PF.crc32(PF.enc(id.toUpperCase())).toString(36).toUpperCase().padStart(7,'0');
  let n=s.length>L?s.slice(0,Math.max(1,L-3))+h:s+h+h+h;return n.slice(0,L);}
const slug=(s)=>s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);
$('expName').oninput=()=>{const v=$('expName').value;if(!$('expId').dataset.touched)$('expId').value=v.toUpperCase().replace(/[^A-Z0-9]+/g,'').slice(0,12);
  if(!$('expMod').dataset.touched)$('expMod').value=slug(v);renderCharacter();};
$('expId').oninput=()=>{$('expId').dataset.touched=1;renderCharacter();};$('expMod').oninput=()=>{$('expMod').dataset.touched=1;};
{const sel=$('expFaction');for(const [v,t] of FACTIONS){const o=document.createElement('option');o.value=v;o.textContent=t;sel.append(o);}}
let iconFile=null;$('expIconBtn').onclick=()=>$('iconInput').click();
$('iconInput').onchange=(e)=>{iconFile=e.target.files[0]||null;e.target.value='';$('expIconName').textContent=iconFile?iconFile.name:'none';};

// ---------- what the game won't get: listed beside the export button
function gameIssues(){if(!CH)return [];const out=[];const C=CH.C;const all=[...(C.body?Object.values(slots).map(x=>[x.label,x.surface]):[]),...parts.map(p=>[p.name,p.surface])];
  for(const p of parts)if(!p.entity&&p.visible)out.push(p.name+' is shown here only: it fills no slot of '+C.baseName+'.');
  for(const p of parts)if(p.entity&&!p.rigid&&p.origPlace&&['x','y','z'].some(a=>Math.abs(p.place[a]-p.origPlace[a])>1e-5))out.push('Moving '+p.name+' shows here only: skinned parts follow the skeleton.');
  for(const p of parts)if(p.newModel&&!p.newModel.orig){const st=p.newModel.name.replace(/\.[^.]+$/,'').toLowerCase();if(!(extraFiles.has(st+'.pc_shaders')&&extraFiles.has(st+'.nxg_textures')))out.push(p.newModel.name+' has no .pc_shaders/.nxg_textures loaded: fine for a game model, otherwise it shows untextured.');}
  for(const [n,s] of all){if(s.maps.emission.img)out.push('The emission map on '+n+' is shown here only (no emission slot in the game).');
    for(const [k,lab] of MAPS){const m=s.maps[k];if(m.img&&m.uv!==m.uvDef)out.push(lab+' on '+n+' uses '+(m.uv?'UV 2':'UV 1')+' here: the game uses the model\'s own UV.');
      if(m.img&&m.flip&&!m.src)out.push('Flip on '+n+' '+lab.toLowerCase()+' changes this view only (it is a game texture).');}}
  if(C.body){const ids=new Set(C.body.overrides.map(o=>o.id));for(const [id,label] of SLOT_INFO){const s=slots[id].surface;if((s.maps.color.src||s.color!=s.origColor)&&!(PF.bodyIds(C)[id]||[]).some(i=>ids.has(i)))out.push(C.baseName+' has no material for '+label.toLowerCase()+', so its changes there won\'t show.');}}

  if(!C.neck&&headMode=='up')out.push(C.baseName+' has no neck lift, so the head stays at normal height.');
  if($('swapLR').checked)out.push('Swapping left and right textures changes this view only.');
  out.push(...copyIssues());
  if(CH&&CH.C.roster&&/^OMP_/i.test(CH.C.roster.name))out.push(CH.C.baseName+' is itself a custom character ('+CH.C.roster.name+'), which the game cannot copy a roster entry from: the export uses '+templateOf(CH.C)+' instead. Check that this is the game character it was made from.');
  {const pb=$('expPreview').value.trim();if(pb&&pb!==pb.replace(/[^A-Za-z0-9_]/g,''))out.push('The preview base may only use letters, digits and _.');}
  return out;}
let issueKey='';
function renderIssues(){const l=gameIssues();const k=l.join('\n');if(k===issueKey)return;issueKey=k;$('issueBox').hidden=!l.length;const ul=$('issues');ul.textContent='';
  for(const t of l){const li=document.createElement('li');li.textContent=t;ul.append(li);}}
setInterval(renderIssues,700);
// slots of the base, and saving the character's own files
function renderSlots(){if(!CH)return;const l=parts.filter(p=>p.entity&&!p.ownBody).map(p=>p.entityName+' · '+p.slotKind.label);
  $('charSlots').textContent=l.length?l.join('; '):'none: this character has no attachment slots';}
$('charFiles').onclick=async()=>{if(!CH)return;const files=[[CH.C.selfPath,CH.bytes]];if(CH.scene)files.push([CH.scene.C.selfPath,CH.scene.bytes]);
  const paths=new Set();for(const p of parts)if(p.origModel)paths.add(p.origModel);
  for(const o of allOwners())if(o.surface.refs)for(const r of Object.values(o.surface.refs))paths.add(r.path);
  // its sound events too (audio_event files), for working on its sounds
  for(const ref of soundEventPaths(CH.bytes))paths.add(ref);
  say('Collecting '+CH.C.baseName+'\'s files…');
  try{let missing=0;for(const ref of paths){const e=GAME.entries.size?findGame(ref):null;if(!e){missing++;continue;}try{files.push([e.path,await readGame(e)]);}catch(err){missing++;}}
    const name=CH.C.baseName+'-files.zip',zip=PF.zip(files);
    // a plain ZIP, not a mod: a save dialog in the Mod Manager (its mod import would refuse it)
    if(self.MM){if(!await MM.saveRaw(name,zip))return say('Not saved.');}else await saveFile(name,zip);
    say('Saved '+files.length+' files'+(missing?' ('+missing+' not found in the game folder)':'')+'.');}
  catch(err){say('Could not save its files: '+(err&&err.message||err),true);}};
// the sound event files a character names (audio/metadata/serialized/*.audio_event)
function soundEventPaths(bytes){const t=new TextDecoder('latin1').decode(bytes);return [...new Set((t.match(/audio\/metadata\/[\w\/ .-]+?\.audio_event/gi)||[]).map(x=>x.toLowerCase()))];}
// ---------- export
const potX=(v)=>{let p=4;while(p<v&&p<2048)p*=2;return p;};
async function buildTexture(m,gamePath,keepId){const f=m.src,n=f.name.toLowerCase();const buf=new Uint8Array(await f.arrayBuffer());
  if(n.endsWith('.texture')&&!m.flip)return PF.retargetTexture(buf,gamePath,keepId);
  const v=new DataView(buf.buffer);
  if(n.endsWith('.dds')&&!m.flip&&buf.length>148&&String.fromCharCode(...buf.slice(84,88))=='DX10'&&v.getUint32(128,true)==98){
    const h=v.getUint32(12,true),w=v.getUint32(16,true),mips=Math.max(1,v.getUint32(28,true));
    if(PF.bc7size(w,h,mips)==buf.length-148)return PF.retargetTexture(PF.wrapBC7(b64u(TEX_TEMPLATE),w,h,mips,buf.slice(148)),gamePath,keepId);}
  const img=m.img;const W=potX(img.width),H=potX(img.height);const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d');
  if(m.flip){g.translate(0,H);g.scale(1,-1);}g.drawImage(img,0,0,W,H);
  // inside the Mod Manager, its BC7 encoder (Intel ISPC) compresses; on its own the page's simpler encoder does
  const px=g.getImageData(0,0,W,H).data;const e=self.MM?await MM.encodeBC7(px,W,H):PF.encodeBC7(px,W,H);
  return PF.retargetTexture(PF.wrapBC7(b64u(TEX_TEMPLATE),W,H,e.mips,e.data),gamePath,keepId);}
const b64u=(s)=>new Uint8Array(b64(s));
// where a game-folder file came from: mods/<id>/<rel>, or null for the game's own archives
// the mod a loaded file came from: in the Mod Manager the mod that installed it (its path in the mod is
// looked up in its mod.json), on its own a file under mods/<id>/ in the connected game folder
function modOf(e){if(e&&e.mm)return e.mm.owner?{id:e.mm.owner,path:e.mm.path}:null;
  const m=e&&/^mods\/([^/]+)\/(.+)$/.exec(e.path);return m?{id:m[1],rel:m[2]}:null;}
// the roster row to copy: a custom character (OMP_…) is not in the game's table when rows are copied, so use the game character its files sit with
function templateOf(C){const r=C.roster?C.roster.name:C.baseName;if(!/^OMP_/i.test(r))return r;const dir=C.selfPath.split('/').slice(-2,-1)[0];return dir||r;}
// background ("population") characters: the game paints their parts with colours from CHARACTERPALETTEDATA.PRJ.
// In the Mod Manager the export switches that paint off for the parts changed here (population-palette/set),
// for the palette entry chosen in the export form (guessed from the character's name).
const isPopulation=()=>!!(CH&&/^chars\/population\//i.test(CH.C.selfPath||''));
let PALETTE_NAMES=null;
// names in the palette are spelt loosely (City_Clone_Couruscant), so words match on their first letters or when nearly the same
function lcs(a,b){let p=new Array(b.length+1).fill(0);for(const x of a){const q=[0];for(let j=0;j<b.length;j++)q.push(x==b[j]?p[j]+1:Math.max(p[j+1],q[j]));p=q;}return p[b.length];}
const wordsLike=(t,u)=>t.slice(0,4)==u.slice(0,4)||lcs(t,u)>=0.75*Math.max(t.length,u.length);
function guessPalette(base,names){const words=(x)=>x.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const toks=words(base).filter(t=>t.length>=4&&!['light','heavy','goon'].includes(t));
  let best=null,score=0;
  for(const n of names){const ws=n.toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>=4);const s=toks.filter(t=>ws.some(w=>wordsLike(t,w))).length;
    if(s>score||(s>0&&s==score&&n.length<best.length)){best=n;score=s;}}
  return best;}
async function updatePaletteChoice(){const show=!!self.MM&&isPopulation();for(const el of document.querySelectorAll('.pal'))el.hidden=!show;if(!show)return;
  const sel=$('expPalette');
  try{if(!PALETTE_NAMES)PALETTE_NAMES=await MM.paletteCharacters();}
  catch(e){sel.innerHTML='<option value="">(the game palette could not be read)</option>';console.error(e);return;}
  const guess=guessPalette(CH.C.baseName,PALETTE_NAMES),g=guess;const esc=(t)=>t.replace(/[&<>"]/g,(c)=>'&#'+c.charCodeAt(0)+';');
  sel.innerHTML='<option value="">Keep the game\'s colours</option>'+PALETTE_NAMES.map(n=>'<option value="'+esc(n)+'"'+(n===g?' selected':'')+'>'+esc(n)+(n===guess?' (probably this one)':'')+'</option>').join('');
  lockNpcPalette();}
const PALETTE_PARTS={head:['Skin'],body_front:['Upper Body'],body_back:['Upper Body'],arm_l:['Arms'],arm_r:['Arms'],hand_l:['Hands'],hand_r:['Hands'],
  leg_l:['Lower Body','Legs'],leg_r:['Lower Body','Legs'],hips:['Lower Body','Hips']};
const PALETTE_DEP={id:'population-palette',minVersion:'1.0.0'};
// far away the game draws only the palette's colours, so each changed part's colour from the tab is written into it
function paletteActions(plan){const who=self.MM&&isPopulation()?$('expPalette').value:'';if(!who)return [];
  const els=new Map();const put=(e,c)=>{if(!els.has(e))els.set(e,c.toLowerCase());};
  for(const sid of Object.keys(plan.body||{}))for(const e of PALETTE_PARTS[sid]||[])put(e,slots[sid].surface.color);
  for(const pc of plan.parts||[]){if(!(pc.model||pc.tex||pc.mats||pc.tint))continue;
    const p=parts.find(q=>q.entity==pc.entity);if(!p)continue;const where=[p.newModel?p.newModel.path:'',p.origModel||'',p.entityName||''].join(' ');
    const k=/hat|helmet/i.test(where)?'Hat attachment':/hair/i.test(where)?'Hair attachment':/skirt/i.test(where)?'Skirt attachment':null;if(k)put(k,p.surface.color);}
  return [...els].map(([element,colour])=>({typeId:'population-palette/set',payload:{character:who,element,apply:true,colour}}));}

// inside the Mod Manager (MM, manager.js) packaged files go through asset-replacement; on its own the page writes v1's action
// A file that replaces one in the game's archives goes through asset-replacement; a new file (a texture or model the
// game doesn't have) through v1, whose registration makes the game find it (asset-replacement only reroutes files
// the archives list: Rex's new kama picture stayed blank)
const RES_ACTION=(path)=>self.MM&&GAME.archived&&GAME.archived.has(normPath(path))?'asset-replacement/register':'v1/register-custom-resource-action';
const MOD_DEPS=()=>self.MM?[{id:'v1',minVersion:'0.2.0'},{id:'asset-replacement',minVersion:'1.0.0'}]:[{id:'v1'}];
async function exportMod(){if(!CH)return;const C=CH.C;
  const name=$('expName').value.trim(),id=$('expId').value.trim().toUpperCase(),mod=$('expMod').value.trim(),desc=$('expDesc').value.trim();
  const mode=$('expMode').value,npc=mode=='npc'?NPC:null,update=mode=='update',replace=mode=='replace'||update||!!npc;
  const src=update?modOf(CH.src):null;
  if(update&&!src)return say(self.MM?'Updating works for a character from one of your installed mods (its files show as "mod …" in the game file search). '+CH.C.baseName+' is from the game.':'Updating a mod works for a character loaded from a mod in the connected game folder (find it with the game file search). '+CH.C.baseName+' was not.',true);
  if(!replace&&!name)return say('Give the character a name first.',true);
  if(!replace&&!/^[A-Z0-9_]{2,24}$/.test(id))return say('The character ID needs 2–24 letters, digits or _.',true);
  if(!update&&!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(mod))return say('The mod folder name may use lower-case letters, digits, - and _.',true);
  const btnE=$('exportBtn');btnE.disabled=true;
  try{
  const inScene=!!(npc&&C.root);   // a puzzle character: its scene itself is changed, under the character's entity
  if(npc&&!inScene&&normPath(C.selfPath)!=normPath(npc.prefab))return say('Open '+npc.prefab.split('/').pop()+' (the character the NPC editor sent) before exporting it for '+npc.area+'.',true);
  if(inScene&&normPath(C.selfPath)!=normPath(npc.scene))return say('Open '+npc.scene.split('/').pop()+' (the scene the NPC editor sent) before exporting it.',true);
  const pname=inScene?C.baseName:npc?npcName(C.baseName,mod+'|'+npc.scene+'|'+npc.uid):replace?C.baseName:internalName(id,C.baseName);const files=[],resources=[],texList=[],alone=[];const cache=new Map();
  const tick=()=>new Promise(r=>setTimeout(r,0));
  async function texFor(m,folder,stem,ref){
    // a puzzle scene is patched in place: the new file takes the replaced one's record, so it must be in its folder
    if(inScene&&ref&&ref.path){const f=ref.path.split('/').slice(-2,-1)[0];if(f&&f.toLowerCase()!==folder.toLowerCase()){if(stem.startsWith(folder))stem=f+stem.slice(folder.length);folder=f;}}
    if(m.src){const key=m.src.name+'|'+m.src.size+'|'+m.flip;if(cache.has(key))return cache.get(key);
      say('Encoding '+m.src.name+'…');await tick();
      const gp=`Chars/Super_Character_Texture/${folder.toUpperCase()}/${stem.toUpperCase()}_DX11.texture`;
      const rel=`CHARS/SUPER_CHARACTER_TEXTURE/${folder.toUpperCase()}/${stem.toUpperCase()}_DX11.texture`;
      // updating a mod: a texture that replaces one of the mod's own keeps its resource id, so the mod's other characters still match it
      let keep=null;if(src){const old=GAME.entries.get(('mods/'+src.id+'/'+rel).toLowerCase());if(old){const b=await readGame(old);const n=(b[20]<<8)|b[21];keep=b.slice(22+n,22+n+16);}}
      const t=await buildTexture(m,gp,keep);
      files.push([rel,t.data]);resources.push(rel);const r={path:`chars/super_character_texture/${folder}/${stem}.texture`.toLowerCase(),id:t.id};texList.push(r);cache.set(key,r);return r;}
    if(m.game&&(!ref||m.game.path!=ref.path))return gameTex(m.game,folder,stem);
    if(m.cleared)return null;
    return undefined;}   // unchanged
  // a picture taken from another game file. The game loads only the files in a prefab's load list, so it is added
  // there; a population character's files are found by the base's resource ids instead, so its copy is packed as
  // this character's own file (which then takes over the id of the file it replaces, like an encoded one)
  async function gameTex(g,folder,stem){const key='game|'+g.path.toLowerCase()+'|'+stem;if(cache.has(key))return cache.get(key);
    const e=findGame(g.path);if(!e){console.warn('not in the game files:',g.path);return g;}
    const b=await readGame(e);let r;
    if(isPopulation()||inScene){say('Copying '+g.path.split('/').pop()+'…');await tick();
      const gp=`Chars/Super_Character_Texture/${folder.toUpperCase()}/${stem.toUpperCase()}_DX11.texture`;
      const rel=`CHARS/SUPER_CHARACTER_TEXTURE/${folder.toUpperCase()}/${stem.toUpperCase()}_DX11.texture`;
      const t=PF.retargetTexture(b,gp,null);files.push([rel,t.data]);resources.push(rel);
      r={path:`chars/super_character_texture/${folder}/${stem}.texture`.toLowerCase(),id:t.id};}
    else r={path:g.path.toLowerCase(),id:PF.headerId(b)};
    texList.push(r);cache.set(key,r);return r;}
  // (a puzzle scene's files take over the names of those they replace, padded: so their names are kept short)
  const P=inScene?'q'+PF.crc32(PF.enc(mod+'|'+npc.scene+'|'+C.root)).toString(36).slice(-3):pname.toLowerCase();
  // items given a model from your computer: packed like a part's new model, in the folder of the model they replace
  const customSwaps=[];
  for(const [k,it] of CH.items.entries()){const ed=CH.itemEdits&&CH.itemEdits[it.path];if(!ed||!ed.custom)continue;
    const pk=await packModel({newModel:{bytes:ed.custom.bytes,selfPath:ed.custom.selfPath,name:ed.custom.name},origModel:it.model},P,'i'+k,it.model);
    files.push(...pk.files);resources.push(...pk.files.map(f=>f[0]));if(pk.missing.length)say(ed.custom.name+': no .'+pk.missing.join(' or .')+' found for it',true);
    for(const h of PF.itemHandles(CH.C,it))if(h.field=='Model Resource'&&h.path&&h.path.toLowerCase()==it.model.toLowerCase())customSwaps.push({pos:h.pos,path:pk.path,id:pk.id});}
  // the preview scene shows the items too: their changed models are swapped there by path
  const itemPathSwaps=[...itemSwaps(),...customSwaps].filter(h=>/\.(gsc|ghg)$/i.test(h.path)).map(h=>{const it=CH.items.find(i=>PF.itemHandles(CH.C,i).some(x=>x.pos==h.pos));return it&&{from:it.model,path:h.path,id:h.id};}).filter(Boolean)
    .filter((x,i,a)=>a.findIndex(y=>y.from==x.from)==i);
  // its roster row: a new character's OMP_<ID>, or the row an updated mod's character already names (re-written
  // with its GUID, which mods made before 0.20.28 have as zero)
  const ownRow=!replace?'OMP_'+id:(update&&CH.C.roster&&/^OMP_/i.test(CH.C.roster.name)?CH.C.roster.name:null);
  const rosterGuid=ownRow?entryGuid(ownRow):null;
  const itemTex=await itemTexSwaps(texFor);
  // the look chosen beside Back (regular, Force ghost, hologram) is exported too, when it isn't the character's own
  const lw=(!inScene&&CH.look&&charLook!=CH.look)?PF.lookWrites(C,charLook):{handleSwaps:[],floats:[],flags:[],textures:[],strings:[]};
  for(const t of lw.textures)texList.push(t);if(lw.flags.length||lw.handleSwaps.length)say('Exporting as '+(charLook=='ghost'?'a Force ghost':charLook=='hologram'?'a hologram':'the regular character')+'.');
  const plan={internalName:pname,rosterRow:ownRow,rosterGuid,keepId:(replace&&!npc)||inScene,body:{},parts:[],donors:donorPlan(),handleSwaps:itemSwaps().concat(customSwaps,itemTex,lw.handleSwaps),floats:saberFloats().concat(itemTintWrites().floats,lw.floats),flags:itemTintWrites().flags.concat(lw.flags),hideNodes:itemHideNodes(),strings:(lw.strings||[]).concat(factionWrites()),hideBody:(headMode=='hidden'?['head']:[]).concat(armsHidden?['arms']:[]),showBody:(CH.origBody&&CH.origBody.head&&headMode!='hidden'?['head']:[]).concat(CH.origBody&&CH.origBody.arms&&!armsHidden?['arms']:[])};
  if(C.neck&&headMode!='hidden'&&headMode!=CH.origHead)plan.neckLift=headMode=='up'?HEAD_UP:0;
  for(const [sid] of SLOT_INFO){const s=slots[sid].surface,ch={};
    if(s.color.toLowerCase()!=(s.origColor||'').toLowerCase())ch.tint=linOf(s.color);
    for(const k of EXPORT_MAPS){const ref=s.refs&&s.refs[k];const field=fieldOf(k,ref);
      const stem=[TEX_FOLDER[sid],P,TEX_PART[sid],KIND_TAG[k]].filter(Boolean).join('_');
      const t=await texFor(s.maps[k],TEX_FOLDER[sid],stem,ref);if(t!==undefined)(ch.tex=ch.tex||{})[field]=t;}
    if(ch.tint||ch.tex)plan.body[sid]=ch;}
  // a part's edits as an apply plan entry (own parts now; parts added from other characters after their graft)
  const partPlan=async(p)=>{const pc={entity:p.entity};const s=p.surface;
    if(!p.visible||(faceOff()&&isFacePart(p))){pc.enabled=false;return pc;}
    if(p.lifts&&p.lifts.some(l=>l.y!==l.origY||l.joint!==l.origJoint))pc.lifts=p.lifts.map((l,index)=>({index,y:l.y,joint:l.joint}));
    if(p.locator&&p.locator!==p.origLocator)pc.locator=p.locator;
    const folder=(p.newModel?p.newModel.path:p.origModel).split('/').slice(-2,-1)[0]||'additionalmodel';
    const same=parts.filter(q=>q.entity&&((q.newModel?q.newModel.path:q.origModel).split('/').slice(-2,-1)[0]||'additionalmodel')==folder);
    const tag=same.length>1?String(same.indexOf(p)+1):'';
    if(p.newModel){pc.model={path:p.newModel.path,id:p.newModel.id};
      if(!p.newModel.orig||inScene){const pk=await packModel(p,P,tag,inScene?p.origModel:null,inScene?p.origModel:null);pc.model={path:pk.path,id:pk.id};files.push(...pk.files);resources.push(...pk.files.map(f=>f[0]));if(pk.missing.length)alone.push(p.newModel.name+' ('+pk.missing.join(', ')+')');}pc.special=p.special||'[All Specials]';pc.tex={};
      const cf=(s.refs&&s.refs.color)?s.refs.color.field:'diffuse_1';
      for(const k of EXPORT_MAPS){const m=s.maps[k];let t=await texFor(m,folder,[folder,P,tag,KIND_TAG[k]].filter(Boolean).join('_'),null);
        // a puzzle scene keeps its size: a slot with no picture for the new model keeps what it had
        if(t===undefined){if(inScene)continue;t=null;}
        if(k=='color'){if(inScene){pc.tex[cf]=t;continue;}pc.tex.diffuse_0=cf=='diffuse_0'?t:null;pc.tex.diffuse_1=cf=='diffuse_1'?t:null;}else pc.tex[MAP_FIELD[k]]=t;}
}
    else if(p.mats&&p.mats[0].id!=null){pc.mats=[];   // one entry per material override
      for(const m of p.mats){const ms=m.surface,e={id:m.id};
        for(const k of EXPORT_MAPS){const ref=ms.refs&&ms.refs[k];const field=fieldOf(k,ref);
          const t=await texFor(ms.maps[k],folder,[folder,P,tag,'m'+m.id,KIND_TAG[k]].filter(Boolean).join('_'),ref);if(t!==undefined)(e.tex=e.tex||{})[field]=t;}
        if(ms.color.toLowerCase()!=(ms.origColor||'').toLowerCase())e.tint=linOf(ms.color);
        if(e.tex||e.tint)pc.mats.push(e);}}
    else{for(const k of EXPORT_MAPS){const ref=s.refs&&s.refs[k];const field=fieldOf(k,ref);
        const t=await texFor(s.maps[k],folder,[folder,P,tag,KIND_TAG[k]].filter(Boolean).join('_'),ref);if(t!==undefined)(pc.tex=pc.tex||{})[field]=t;}}
    if(!pc.mats&&(s.color.toLowerCase()!=(p.origColor||'').toLowerCase()||p.newModel))pc.tint=linOf(s.color);
    if(p.rigid&&p.origPlace&&['x','y','z'].some(a=>Math.abs(p.place[a]-p.origPlace[a])>1e-5))pc.place=[p.place.x,p.place.y,p.place.z];
    return pc;};
  for(const p of parts.filter(q=>q.entity&&!q.added))plan.parts.push(await partPlan(p));
  say('Writing the prefab…');await tick();
  plan.nodeNames=await modelNodeNames(plan,files);
  const pre=PF.apply(CH.bytes,plan,{textures:texList,root:C.root,inPlace:inScene,sameSize:inScene});
  // a puzzle scene's render keeps its name's length: a packed model whose object name was too long takes the shortened one
  for(const r of pre.nodeRenames||[]){const f=files.find(x=>x[0].toLowerCase().replace(/\\/g,'/').endsWith(r.model));
    if(!f){throw new Error(r.model.split('/').pop()+"'s object "+r.from+' is longer than the name the scene has room for');}
    f[1]=PF.renameNode(f[1],r.from,r.to);say(r.model.split('/').pop()+': object '+r.from+' renamed '+r.to+' to fit the scene');}
  for(const a of CH.addItems||[]){const d=CH.donors[a.donor];if(!d)continue;const g=PF.graft(pre.data,d.bytes,a.name,{parent:'Items',merge:true});pre.data=g.data;
    for(const l of g.log)say(l);if(g.unlisted.length)console.warn('not in the load list of '+d.name,g.unlisted);}
  // a whole weapon copied from another character (Copy from other characters → Item): its meshes past the paired ones
  // (the DC15's barrel end) are grafted into the item, and the item's own unpaired meshes are switched off
  for(const it of CH.items){const c=CH.copy.items[it.path];if(!c)continue;const d=CH.donors[c[0]];const ut=d&&d.items.find(x=>x.path==c[1]);if(!ut)continue;
    const ex=PF.itemExtras(it,ut);
    for(const key of ex.graft){try{const g=PF.graft(pre.data,d.bytes,key,{parent:it.path,from:ut.path,merge:true,allowSameName:true});pre.data=g.data;for(const l of g.log)say(l);}
      catch(e){say('Could not add '+key+' of '+d.name+"'s "+cleanName(ut.name)+': '+e.message,true);}}
    if(ex.hide.length){const C2=PF.readCharacter(pre.data);
      for(const path of ex.hide){const o=C2.O.find(x=>x.class=='nttRenderTTExportObject'&&x.path==path);if(o&&pre.data[o.o+17]<=1)pre.data[o.o+17]=0;}}}
  // attachments added from other characters: grafted whole, then their part edits written in a second pass
  const addedParts=parts.filter(q=>q.added&&q.visible&&(q.added.bytes||CH.donors[q.added.donor]));
  if(addedParts.length&&!inScene){const plan2={internalName:PF.readCharacter(pre.data).baseName,keepId:true,body:{},parts:[],donors:[]};
    for(const p of addedParts){const d=p.added.bytes?{bytes:p.added.bytes,name:p.added.name}:CH.donors[p.added.donor];
      try{const g=PF.graft(pre.data,d.bytes,p.added.key,{merge:true,rename:p.added.rename||undefined});pre.data=g.data;for(const l of g.log)say(l);if(g.unlisted&&g.unlisted.length)console.warn('not in the load list of '+d.name,g.unlisted);
        plan2.parts.push(await partPlan(p));}
      catch(e){say('Could not add '+p.added.key+' of '+d.name+': '+e.message,true);}}
    // the look chosen (ghost, hologram) reaches the added attachments too
    if(charLook!='regular'){const lw2=PF.lookWrites(PF.readCharacter(pre.data),charLook);Object.assign(plan2,{handleSwaps:lw2.handleSwaps,floats:lw2.floats,flags:lw2.flags,strings:lw2.strings});for(const t of lw2.textures)texList.push(t);}
    if(plan2.parts.length){const sp=pre.selfPath;const r2=PF.apply(pre.data,plan2,{textures:texList});pre.data=r2.data;pre.selfPath=sp;}}
  const dir=pre.selfPath.slice(0,pre.selfPath.lastIndexOf('/')+1).toUpperCase();
  const prefabRel=inScene?pre.selfPath.toUpperCase():dir+pname.toUpperCase()+'.PREFAB_BAKED';files.unshift([prefabRel,pre.data]);
  if(!replace)resources.unshift(prefabRel);
  let sceneRel=null;
  let scenePath=null;
  if(CH.scene&&!npc){const scSwaps=itemPathSwaps.concat(sceneItemSync(CH.scene.bytes,itemPathSwaps));
    const scNames={...plan.nodeNames,...await modelNodeNames({pathSwaps:scSwaps},files)};
    // the scene names its objects its own way (CloneBlasterRifle, not MESH_DC15_BlasterRifleEnd): hidden by model only
    const finalModels=new Set(scSwaps.map(x=>x.path.toLowerCase()));const scHide=[...new Set((plan.hideNodes||[]).map(h=>h.path.toLowerCase()))].filter(p=>!finalModels.has(p)).map(path=>({path,name:null}));
    const sc=PF.apply(CH.scene.bytes,{...plan,handleSwaps:[],floats:[],flags:[],pathSwaps:scSwaps,nodeNames:scNames,hideNodes:scHide},{textures:texList});   // item changes hold places in the prefab, not in the preview scene
    sceneRel=dir+pname.toUpperCase()+'_CHEAPMINIFIG.SCENE_BAKED';scenePath=sc.selfPath;files.push([sceneRel,sc.data]);}
  // a population character's new files take over the resource ids of the files they replace (PF.apply's idMap)
  {const hx=(b)=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');const ids=Object.keys(pre.idMap||{});
    if(ids.length)for(const f of files){if(f[1]===pre.data)continue;const n=(f[1][20]<<8)|f[1][21];const k=hx(f[1].slice(22+n,22+n+16));
      if(pre.idMap[k]){f[1]=f[1].slice();f[1].set(pre.idMap[k],22+n);}}}
  if(update){   // the same files in the same mod: overwrite the prefab and preview, add new files to its mod.json
    let mj;
    if(self.MM){try{mj=JSON.parse(await MM.manifest(src.id));}catch(e){throw new Error('could not read the mod.json of '+src.id+': '+(e&&e.message||e));}}
    else{const mjE=GAME.entries.get('mods/'+src.id+'/mod.json');
      try{mj=JSON.parse(new TextDecoder().decode(await readGame(mjE)));}catch(e){throw new Error('could not read mods/'+src.id+'/mod.json'+(mjE?': '+e.message:''));}}
    const acts=mj.actions||(mj.actions=[]);
    // where a game path's file is inside the mod (Mod Manager: files are known by the game path they are installed at)
    const relOf=(s)=>{if(s.rel)return s.rel;for(const a of acts){const p=a.payload||{};if(typeof p.path=='string'&&typeof p.srcPath=='string'&&p.path.toLowerCase()==s.path.toLowerCase())return p.srcPath;}
      throw new Error(src.id+"'s mod.json doesn't declare "+s.path);};
    const known=(rel)=>{for(const a of acts){const p=a.payload||{};for(const k of ['srcPath','path','previewScene','icon'])if(typeof p[k]=='string'&&p[k].toLowerCase()==rel.toLowerCase())return p[k];}return null;};
    const caseOf=(rel)=>known(rel)||rel.toUpperCase();
    const out=[[caseOf(relOf(src)),pre.data]];
    if(sceneRel){const ss=modOf(CH.scene.src);out.push([ss&&ss.id==src.id?caseOf(relOf(ss)):sceneRel,files.find(f=>f[0]==sceneRel)[1]]);}
    const added=[];
    for(const [n,d] of files){if(n==prefabRel||n==sceneRel||n=='mod.json')continue;const k=known(n);out.push([k||n,d]);
      if(!k&&resources.includes(n)){acts.push({typeId:RES_ACTION(n),payload:{path:n,srcPath:n}});added.push(n.split('/').pop());}}
    // "Outfit of" and "Preview slot" apply to the mod's existing registration too
    {const reg=acts.find(a=>a.typeId=='v1/register-custom-vehicle-action'&&a.payload&&(a.payload.prefabResourcePath||'').toLowerCase()==CH.C.selfPath.toLowerCase());
      if(reg){const outfit=$('expOutfit').value.trim(),pb=$('expPreview').value.trim();
        if(outfit)reg.payload.outfitOf=outfit;else delete reg.payload.outfitOf;
        if(pb&&reg.payload.previewScene)reg.payload.previewBase=pb;
        if(!reg.payload.icon){const of=$('expIconOf').value.trim()||reg.payload.iconOf||(await baseEntry())||outfit;if(of)reg.payload.iconOf=of;}
        if(outfit){const deps=mj.dependencies||(mj.dependencies=[]);const v=deps.find(d=>d.id=='v1');if(v)v.minVersion='0.3.2';else deps.push({id:'v1',minVersion:'0.3.2'});}
        if(reg.payload.iconOf){const deps=mj.dependencies||(mj.dependencies=[]);const v=deps.find(d=>d.id=='v1');if(v)v.minVersion='0.3.5';}}}
    const pal=paletteActions(plan);const same=(x,y)=>x.toLowerCase()==y.toLowerCase();
    for(const a of pal)if(!acts.some(b=>b.typeId==a.typeId&&b.payload&&same(b.payload.character||'',a.payload.character)&&same(b.payload.element||'',a.payload.element)&&b.payload.palette==null))acts.push(a);
    if(pal.length){const deps=mj.dependencies||(mj.dependencies=[]);if(!deps.some(d=>d.id==PALETTE_DEP.id))deps.push(PALETTE_DEP);}
    out.unshift(['mod.json',PF.enc(JSON.stringify(mj,null,2))]);
    if(self.MM){const how=await MM.update(src.id,PF.zip(out));
      say('Updated '+src.id+': '+(out.length-1)+' changed file'+(out.length>2?'s':'')+(added.length?', '+added.length+' new':'')+'. '+how);return;}
    await saveFile(src.id+'.zip',PF.zip(out.map(([n,d])=>[src.id+'/'+n,d])));
    say('Exported '+src.id+'.zip with '+(out.length-1)+' files for mods/'+src.id+(added.length?' and '+added.length+' new entries in its mod.json':'')+'. Unzip it into the mods folder over the old one (close the game first).');return;}
  if(inScene){   // NPC editor, puzzle character: the puzzle scene is changed while the game unpacks it (the game reads
    // these scenes from their place in the archives, so a whole replaced scene is never used): same size, as a hand edit
    if(pre.tooLong&&pre.tooLong.length)throw new Error('these names are longer than the files they replace in the scene: '+pre.tooLong.map(x=>x.split('/').pop()).join(', '));
    if(pre.data.length!==CH.bytes.length){const grew=[];const D=pre.data.length-CH.bytes.length;
      throw new Error('the change makes the scene '+Math.abs(D)+' bytes '+(D>0?'bigger':'smaller')+', which the game would not load (an added part or item?). Only part, model and texture changes and colours work for puzzle characters.'+(pre.log&&pre.log.length?' Changes made: '+pre.log.slice(-6).join('; '):''));}
    if(pre.dropped&&pre.dropped.length)say('Left as the scene has them (the scene can\'t grow): '+pre.dropped.join(', '),true);
    const patches=scenePatches(CH.bytes,pre.data);
    if(!patches.length)throw new Error('nothing changed in the scene');
    const manifest={name:name||(npc.alias+' ('+npc.area+')'),version:'1.0.0',description:desc||('Changes '+npc.alias+' in '+npc.scene.split('/').pop()+'.'),
      dependencies:[{id:'asset-replacement',minVersion:'1.2.0'}],
      actions:[...resources.filter(r=>r!=prefabRel).map(r=>({typeId:RES_ACTION(r),payload:{path:r,srcPath:r}})),
        ...patches.map(x=>({typeId:'asset-replacement/patch',payload:{path:npc.scene.toLowerCase(),find:x.find,replace:x.replace}}))]};
    for(let i=files.length-1;i>=0;i--)if(files[i][0]==prefabRel)files.splice(i,1);
    files.unshift(['mod.json',PF.enc(JSON.stringify(manifest,null,1))]);
    await saveFile(mod+'.zip',PF.zip(files.map(([n,d])=>[mod+'/'+n,d])));
    const others=(typeof sceneCharacters=='function'?sceneCharacters(CH.bytes):[]).filter(r=>r!==C.root);
    say((self.MM?MM.done(mod):'Exported '+mod+'.zip')+': '+npc.alias+' ('+C.root+') changed in '+npc.scene.split('/').pop()+'.'+
      (pre.shared&&pre.shared.length?' The scene keeps its own file list, so a file is replaced for everyone in it: '+others.join(', ')+' change too where they used '+pre.shared.map(x=>x.split('/').pop()).join(', ')+'.':'')+
      (pre.unplaced&&pre.unplaced.length?' No room in the scene\'s list for '+pre.unplaced.map(x=>x.split('/').pop()).join(', ')+': it will not show.':'')+
      (pre.dropped&&pre.dropped.length?' Left as the scene has them (it can\'t grow): '+pre.dropped.join(', ')+'.':'')+
      ' Another mod that changes the same characters of this scene would clash with it.');return;}
  if(npc){   // NPC editor: a renamed copy (same name length) that only this area's population scene points at
    const hx=(b)=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
    const find=PF.unhex(npc.closeUpHandle);const fv=new DataView(find.buffer);const at=npc.prefix??4;   // the UID before a population entry's handle
    const L=fv.getUint32(at+5+16,true);const oldPath=PF.latin(find,at+5+16+4,at+5+16+4+L-1);
    const file=oldPath.split('/').pop();const stem=file.replace(/\.prefab_baked$/i,'');
    if(stem.toLowerCase()!=C.baseName.toLowerCase())throw new Error('the area points at '+file+', not at '+C.baseName);
    const newPath=oldPath.slice(0,oldPath.length-file.length)+pname+file.slice(stem.length);
    const n=(pre.data[20]<<8)|pre.data[21];const nid=pre.data.slice(22+n,22+n+16);
    const rep=find.slice();rep.set(nid,at+5);rep.set(PF.enc(newPath),at+5+16+4);
    const pal=paletteActions(plan);
    const manifest={name:name||(npc.alias+' ('+npc.area+')'),version:'1.0.0',description:desc||('Changes '+npc.alias+' close up in '+npc.area+'.'),
      dependencies:[{id:'asset-replacement',minVersion:'1.2.0'}].concat(pal.length?[PALETTE_DEP]:[]),
      actions:[{typeId:RES_ACTION(newPath.toLowerCase()),payload:{path:newPath.toLowerCase(),srcPath:prefabRel}},
        ...resources.filter(r=>r!=prefabRel).map(r=>({typeId:RES_ACTION(r),payload:{path:r,srcPath:r}})),
        {typeId:'asset-replacement/patch',payload:{path:npc.scene,find:hx(find),replace:hx(rep)}},...pal]};
    files.unshift(['mod.json',PF.enc(JSON.stringify(manifest,null,1))]);
    await saveFile(mod+'.zip',PF.zip(files.map(([n,d])=>[mod+'/'+n,d])));
    say((self.MM?MM.done(mod):'Exported '+mod+'.zip')+': '+npc.alias+' in '+npc.area+' now uses '+pname+' close up. Other areas keep the original.'+(pal.length?' Its palette colours ('+pal[0].payload.character+') now match for '+pal.map(a=>a.payload.element.toLowerCase()).join(', ')+'.':''));return;}
  if(replace){   // the game's own files at their own paths: the roster row and preview stay the base's
    const pal=paletteActions(plan);
    const manifest={name:name||C.baseName,version:'1.0.0',description:desc||('Replaces '+C.baseName),dependencies:MOD_DEPS().concat(pal.length?[PALETTE_DEP]:[]),
      actions:[{typeId:RES_ACTION(pre.selfPath),payload:{path:pre.selfPath,srcPath:prefabRel}},
        ...(sceneRel?[{typeId:RES_ACTION(scenePath),payload:{path:scenePath,srcPath:sceneRel}}]:[]),
        ...resources.map(r=>({typeId:RES_ACTION(r),payload:{path:r,srcPath:r}})),...pal]};
    files.unshift(['mod.json',PF.enc(JSON.stringify(manifest,null,1))]);
    await saveFile(mod+'.zip',PF.zip(files.map(([n,d])=>[mod+'/'+n,d])));
    say((self.MM?MM.done(mod):'Exported '+mod+'.zip')+': it replaces '+C.baseName+' in the game.'+(pal.length?' Its palette colours ('+pal[0].payload.character+') now match for '+pal.map(a=>a.payload.element.toLowerCase()).join(', ')+'.':'')+' Turn off other mods that change '+C.baseName+"'s files.");return;}
  let icon=null;if(iconFile){const bmp=await createImageBitmap(iconFile);const c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height;c.getContext('2d').drawImage(bmp,0,0);
    const blob=await new Promise(r=>c.toBlob(r,'image/png'));files.push(['icon.png',new Uint8Array(await blob.arrayBuffer())]);icon='icon.png';}
  const payload={id,tableName:'Characters',templateMatch:templateOf(C),prefabResourcePath:pre.selfPath.toLowerCase(),name,description:desc||name};
  if(icon)payload.icon=icon;
  // no icon of its own: the icon of the character it was made from (v1 0.3.5), not its template row's
  else{const of=$('expIconOf').value.trim()||(await baseEntry())||$('expOutfit').value.trim();if(of)payload.iconOf=of;}
  if(sceneRel){payload.previewScene=sceneRel;const pb=$('expPreview').value.trim();if(pb)payload.previewBase=pb;}
  // an outfit of another roster entry (v1 0.3.2): shown under that character, as costumes are
  const outfit=$('expOutfit').value.trim();if(outfit)payload.outfitOf=outfit;
  const manifestDeps=(outfit||payload.iconOf)&&self.MM?MOD_DEPS().map(d=>d.id==='v1'?{...d,minVersion:payload.iconOf?'0.3.5':'0.3.2'}:d):MOD_DEPS();
  const fac=$('expFaction').value;if(fac!=='')payload.columnOverrides={CharacterClass:fac};
  const manifest={name,version:'1.0.0',description:desc||name,dependencies:manifestDeps,
    actions:[...resources.map(r=>({typeId:RES_ACTION(r),payload:{path:r,srcPath:r}})),{typeId:'v1/register-custom-vehicle-action',payload}]};
  files.unshift(['mod.json',PF.enc(JSON.stringify(manifest,null,1))]);
  const zipped=PF.zip(files.map(([n,d])=>[mod+'/'+n,d]));
  const kept=parts.filter(p=>!p.entity).length;
  await saveFile(mod+'.zip',zipped);
  say((self.MM?MM.done(mod):'Exported '+mod+'.zip')+': '+(files.length-1)+' files.'+(kept?' View-only parts were left out.':'')+
    (alone.length?' No shader or texture-list file was found for '+alone.join(', ')+': drop them next to the model and export again, or the game will not show it.':''));}
  catch(e){   // name the step that failed, so a report can say where
    const at=((e&&e.stack)||'').split('\n').slice(1).map(l=>(/at (?:async )?(?:Object\.)?([\w.$]+) \(/.exec(l)||[])[1]).filter(Boolean).slice(0,3).join(' ← ');
    say('Export failed: '+(e&&e.message||e)+(at?' [in '+at+']':''),true);console.error(e);}
  finally{btnE.disabled=false;}}
// ---------- roster searches ("Outfit of", "Preview slot"): v1 writes the game's Characters table to
// omp-data/character-previews/roster.json at startup (entry, class, base character, preview graph)
const CHAR_CLASS=['Jedi','Dark Side','Hero','Bounty Hunter','Astromech Droid','Protocol Droid','Scoundrel','Villain','Scavenger','Civilian'];
let ROSTER=null,rosterTried=0;
async function loadRoster(){if(ROSTER||Date.now()-rosterTried<5000)return ROSTER;rosterTried=Date.now();
  try{let bytes=null;if(self.MM)bytes=await MM.ompData('character-previews/roster.json');
    else if(GAME.roster)bytes=new Uint8Array(await GAME.roster.arrayBuffer());
    if(bytes)ROSTER=JSON.parse(new TextDecoder().decode(bytes));}catch(e){console.warn('roster list',e);}
  return ROSTER;}
function rosterPicker(inputId,listId,keep,hint){const inp=$(inputId),box=$(listId);if(!inp||!box)return;
  const show=async()=>{const R=await loadRoster();box.innerHTML='';
    if(!R){const d=document.createElement('div');d.className='hint';d.style.padding='4px 6px';
      d.textContent='The character list appears after the game has started once with v1 0.3.4 or later (it writes omp-data/character-previews/roster.json). You can still type an entry name.';box.append(d);box.hidden=false;return;}
    const words=inp.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hits=R.filter(keep).filter(r=>{const t=(r.entry+' '+r.name+' '+(CHAR_CLASS[r.class]||'')+' '+r.base).toLowerCase();return words.every(w=>t.includes(w));});
    hits.sort((a,b)=>(a.entry.toLowerCase()==inp.value.toLowerCase()?-1:0)-(b.entry.toLowerCase()==inp.value.toLowerCase()?-1:0)||a.entry.localeCompare(b.entry));
    for(const r of hits.slice(0,80)){const b=document.createElement('button');b.type='button';b.className='hit';
      const n=document.createElement('span');n.className='hit-name';n.textContent=r.entry;
      if(CHAR_CLASS[r.class]){const c=document.createElement('span');c.className='rcls';c.textContent=CHAR_CLASS[r.class];n.append(c);}
      const d=document.createElement('span');d.className='hit-dir';d.textContent=hint(r);b.append(n,d);
      b.onmousedown=(ev)=>{ev.preventDefault();inp.value=r.entry;box.hidden=true;inp.dispatchEvent(new Event('change'));};box.append(b);}
    if(!hits.length){const d=document.createElement('div');d.className='hint';d.style.padding='4px 6px';d.textContent='No character matches.';box.append(d);}
    else if(hits.length>80){const d=document.createElement('div');d.className='hint';d.style.padding='4px 6px';d.textContent=(hits.length-80)+' more: type more of the name or a class (astromech, protocol, villain…).';box.append(d);}
    box.hidden=false;};
  inp.addEventListener('focus',show);inp.addEventListener('input',show);inp.addEventListener('blur',()=>setTimeout(()=>box.hidden=true,150));
  inp.addEventListener('keydown',e=>{if(e.key=='Escape')box.hidden=true;});}
rosterPicker('expOutfit','expOutfitList',r=>true,
  r=>[r.outfit&&r.base&&r.base!==r.entry?'outfit of '+r.base:'',/^OMP_/i.test(r.entry)?'from a mod':'',r.name].filter(Boolean).join(' · '));
rosterPicker('expIconOf','expIconOfList',r=>!/^OMP_/i.test(r.entry),r=>r.name);
rosterPicker('expPreview','expPreviewList',r=>/\.scene_baked$/i.test(r.preview)&&!/^OMP_/i.test(r.entry),
  r=>[r.playable?'':'not in the roster: a good slot to borrow',r.preview.split('/').pop()].filter(Boolean).join(' · '));
// the roster entry a character was made from: the one whose preview is its preview scene (a prefab's own roster
// reference is often a shared row: stormtroopers and Luke name SpecialForcesFighterPilot_FsO), else one named like it
async function baseEntry(){if(!CH)return null;const R=await loadRoster();if(!R)return null;
  const sp=CH.scene&&CH.scene.C&&CH.scene.C.selfPath?CH.scene.C.selfPath.toLowerCase():'';
  const hit=sp&&R.find(r=>r.preview&&r.preview.toLowerCase()==sp&&!/^OMP_/i.test(r.entry));if(hit)return hit.entry;
  const n=(CH.C.baseName||'').toLowerCase();const byName=R.find(r=>r.entry.toLowerCase()==n);return byName?byName.entry:null;}
$('expOutfitBase').onclick=async()=>{if(!CH)return;$('expOutfit').value=(await baseEntry())||templateOf(CH.C);};
$('exportBtn').onclick=exportMod;
const MODE_NOTE={npc:'The mod changes this background character in one area only: a copy of the character under a new name, and the area\'s population file pointed at it while the game unpacks it. Faction, character ID, icon and preview base are not used.',replace:'The mod replaces the base character in the game: same roster slot, name and preview. Faction, character ID, icon and preview base are not used.',
  update:self.MM?'Saves your edits as the next version of the installed mod the character came from: its prefab, preview and textures are replaced, new files are added to its mod.json, and the Mod Manager installs the new version. Name, faction, ID, icon, preview base and mod folder are not used.':'Saves the edits into the mod the character came from: the same prefab and preview files, their textures, and its mod.json with any new files added. Unzip it over that mod folder. Name, faction, ID, icon, preview base and mod folder are not used.'};
$('expMode').onchange=()=>{const m=$('expMode').value;$('expModeNote').hidden=m=='new';$('expModeNote').textContent=MODE_NOTE[m]||'';
  for(const i of ['expFaction','expId','expIconBtn'])if($(i))$(i).disabled=m!='new';for(const i of ['expPreview','expOutfit','expOutfitBase','expIconOf'])if($(i))$(i).disabled=m!='new'&&m!='update';$('expName').disabled=m=='update';$('expMod').disabled=m=='update';};
// NPC editor: the manager opens this page with #npc={prefab, scene, area, uid, alias, closeUpHandle}
const NPC=(()=>{try{const m=/[#&]npc=([^&]*)/.exec(location.hash);return m?JSON.parse(decodeURIComponent(m[1])):null;}catch(e){return null;}})();
// a background character keeps its own palette: its colours change within it (other palettes don't apply to it)
function lockNpcPalette(){if(typeof NPC=='undefined'||!NPC||!NPC.palette||!$('expPalette'))return;const sel=$('expPalette');
  const esc=(t)=>t.replace(/[&<>"]/g,(c)=>'&#'+c.charCodeAt(0)+';');
  sel.innerHTML='<option value="">Keep the game\'s colours</option><option value="'+esc(NPC.palette)+'" selected>'+esc(NPC.palette)+' (its own palette)</option>';
  sel.title='A background character keeps its own palette ('+NPC.palette+'): its colours change within it.';}
if(NPC){const o=document.createElement('option');o.value='npc';o.textContent='This background character in '+NPC.area;$('expMode').prepend(o);$('expMode').value='npc';$('expMode').onchange();
  if(!$('expMod').value)$('expMod').value=slug(NPC.alias+'-'+NPC.area);}
async function saveFile(filename,data){
  if(self.MM)return MM.save(filename,data);
  const dl=window.claude&&window.claude.use?await window.claude.use('downloads').catch(()=>null):null;
  if(dl){try{await dl.save({filename,data:new Blob([data])});return;}catch(e){if(e&&e.code=='declined')throw new Error('saving was cancelled');if(e&&e.code&&!['unavailable','not_granted','capability_disabled','capability_removed'].includes(e.code))throw new Error(e.message||e.code);}}
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/zip'}));a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);}

// ---------- game folder: read textures, models and characters straight from the install (archives and loose files)
const GAME={srcOf:new Map(),name:'',dats:[],entries:new Map(),byName:new Map(),loose:0,handle:null,count:0};
const WANT=/\.(texture|dds|png|gsc|ghg|prefab_baked|scene_baked|pc_shaders|nxg_textures)$|^mod\.json$|roster\.json$/i;
const SKIP_DIRS=/^(omp|omp-.*|\.git|_?aamods|audio|cut|levels|ui)$/i;   // runtime folders and areas with no character files
const normPath=(p)=>p.replace(/\\/g,'/').replace(/^\/+/,'').toLowerCase();
function addEntry(path,e){path=normPath(path);e.path=path;if(!GAME.entries.has(path))GAME.count++;GAME.entries.set(path,e);
  const alias=path.replace(/^additionalcontent\/[^/]+\//,'');if(alias!==path&&!GAME.entries.has(alias))GAME.entries.set(alias,e);
  // installed mods replace the game's files at the same path, as they do in the game
  const modAlias=path.replace(/^mods\/[^/]+\//,'');if(modAlias!==path)GAME.entries.set(modAlias,e);
  const k=path.split('/').pop();const l=GAME.byName.get(k);if(l)l.push(e);else GAME.byName.set(k,[e]);}
// a reference from a prefab (no _dx11, lower case) to the file that holds it
function findGame(ref){ref=normPath(ref);const cands=[ref,ref.replace(/(\.[a-z_]+)$/,'_dx11$1'),ref.replace(/_dx11(\.[a-z_]+)$/,'$1')];
  for(const c of cands){const e=GAME.entries.get(c);if(e)return e;}
  for(const c of cands){const l=GAME.byName.get(c.split('/').pop());if(l&&l.length)return l[l.length-1];}
  return null;}
async function readGame(e){if(e.mm)return MM.read(e.mm);if(e.dat)return DAT.read(e.dat.file,e.f);const f=e.handle?await e.handle.getFile():e.file;return new Uint8Array(await f.arrayBuffer());}
// a game file as a File, marked with its entry: textures opened this way are used from the game, not copied into mods
async function gameFile(e){const name=e.path.split('/').pop().toUpperCase();GAME.srcOf.set(name,e);const f=new File([await readGame(e)],name);f.game=e;return f;}

// remembered folder (only with the folder picker; the fallback file list cannot be kept)
const idb=()=>new Promise((res,rej)=>{const r=indexedDB.open('minifig-viewer',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
async function kvGet(k){try{const db=await idb();return await new Promise((res)=>{const q=db.transaction('kv').objectStore('kv').get(k);q.onsuccess=()=>res(q.result);q.onerror=()=>res(null);});}catch(e){return null;}}
async function kvSet(k,v){try{const db=await idb();await new Promise((res)=>{const t=db.transaction('kv','readwrite');t.objectStore('kv').put(v,k);t.oncomplete=res;t.onerror=res;});}catch(e){}}
async function kvDel(k){try{const db=await idb();await new Promise((res)=>{const t=db.transaction('kv','readwrite');t.objectStore('kv').delete(k);t.oncomplete=res;t.onerror=res;});}catch(e){}}

function resetGame(){GAME.roster=null;ROSTER=null;rosterTried=0;GAME.count=0;GAME.name='';GAME.dats=[];GAME.entries=new Map();GAME.byName=new Map();GAME.loose=0;GAME.handle=null;}
async function addDats(files){files.sort((a,b)=>a.name.localeCompare(b.name));   // later archives win, like patches
  for(const f of files){say('Reading '+f.name+'…');try{const d=await DAT.open(f);GAME.dats.push(d);for(const x of d.files)addEntry(x.path,{dat:d,f:x,src:d.name});}
    catch(e){console.warn(f.name,e);}}}
async function scanHandle(dir){resetGame();GAME.name=dir.name;GAME.handle=dir;const dats=[],loose=[];
  async function walk(h,rel,depth){for await(const [name,x] of h.entries()){
    if(x.kind=='file'){if(depth==0&&/\.dat$/i.test(name))dats.push(await x.getFile());else if(WANT.test(name))loose.push([rel+name,x]);}
    else if(depth==0&&/^omp-data$/i.test(name)){try{GAME.roster=await (await (await x.getDirectoryHandle('character-previews')).getFileHandle('roster.json')).getFile();}catch(e){}}   // v1's character list, for the searches
    else if(depth<8&&!(depth==0&&SKIP_DIRS.test(name)))await walk(x,rel+name+'/',depth+1);}}
  say('Looking through '+dir.name+'…');await walk(dir,'',0);
  await addDats(dats);for(const [p,x] of loose)addEntry(p,{handle:x,src:'folder'});GAME.loose=loose.length;finishScan();}
async function scanList(files){resetGame();const dats=[],loose=[];
  for(const f of files){const rel=(f.webkitRelativePath||f.name).split('/');GAME.name=GAME.name||rel[0];const p=rel.slice(1).join('/')||f.name;
    if(/^omp-data\/character-previews\/roster\.json$/i.test(p))GAME.roster=f;   // v1's character list, for the searches
    if(rel.length<=2&&/\.dat$/i.test(f.name))dats.push(f);else if(WANT.test(f.name)&&!SKIP_DIRS.test(rel[1]||''))loose.push([p,f]);}
  await addDats(dats);for(const [p,f] of loose)addEntry(p,{file:f,src:'folder'});GAME.loose=loose.length;finishScan();}
function finishScan(){renderGame();
  if(!GAME.entries.size){say('No game archives or files found in '+GAME.name+'. Choose the game\'s install folder.',true);return;}
  say('Game files ready: '+GAME.dats.length+' archives, '+GAME.count.toLocaleString()+' files.');
  if(CH)autoLoadCharacter();else loadStdMaps();}
async function connectGame(){
  if(window.showDirectoryPicker){try{const h=await window.showDirectoryPicker({id:'lswtss',mode:'read'});await kvSet('gameDir',h);await scanHandle(h);return;}
    catch(e){if(e&&e.name=='AbortError')return;console.warn('folder picker unavailable here',e);}}
  $('dirInput').click();}
$('dirInput').onchange=async(e)=>{const files=[...e.target.files];e.target.value='';if(files.length)await scanList(files);};
$('gameConnect').onclick=connectGame;
$('gameReconnect').onclick=async()=>{const h=GAME.saved;if(!h)return;try{if(await h.requestPermission({mode:'read'})=='granted')await scanHandle(h);}catch(e){say('Could not open '+h.name+' again: choose the folder.',true);connectGame();}};
$('gameForget').onclick=async()=>{await kvDel('gameDir');GAME.saved=null;resetGame();renderGame();say('Game folder disconnected.');};
if(!self.MM)(async()=>{const h=await kvGet('gameDir');if(!h||!h.queryPermission)return;GAME.saved=h;
  try{if(await h.queryPermission({mode:'read'})=='granted'){await scanHandle(h);return;}}catch(e){}
  renderGame();})();

// what the panel shows
function renderGame(){const on=GAME.entries.size>0;$('gameOff').hidden=on;$('gameOn').hidden=!on;
  $('gameReconnect').hidden=on||!GAME.saved;if(GAME.saved)$('gameReconnect').textContent='Reopen '+GAME.saved.name;
  if(on)$('gameInfo').textContent=GAME.name+' · '+GAME.dats.length+' archives · '+GAME.count.toLocaleString()+' files'+(GAME.loose?' ('+GAME.loose.toLocaleString()+' loose)':'')+(GAME.handle||self.MM?'':'. This browser could not keep the folder, so choose it again next time.');
  searchGame();}
let searchTimer=0;$('gameSearch').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(searchGame,120);};
$('gameKind').onchange=searchGame;
function searchGame(){const box=$('gameResults');box.textContent='';if(!GAME.entries.size)return;
  const terms=$('gameSearch').value.toLowerCase().split(/\s+/).filter(Boolean);const kind=$('gameKind').value;
  if(!terms.length){$('gameCount').textContent='Type part of a name: a character (cloneTrooper), a part (hat_), a texture…';return;}
  const out=[];const seen=new Set();
  for(const [p,e] of GAME.entries){if(p!==e.path||seen.has(e))continue;if(kind&&!new RegExp(kind,'i').test(p))continue;
    if(terms.every(t=>p.includes(t))){seen.add(e);out.push(e);if(out.length>=150)break;}}
  $('gameCount').textContent=out.length>=150?'First 150 matches, type more to narrow.':out.length+' match'+(out.length==1?'':'es')+'.';
  for(const e of out){const b=document.createElement('button');b.className='hit';const n=e.path.split('/');
    const a=document.createElement('span');a.className='hit-name';a.textContent=n.pop();const d=document.createElement('span');d.className='hit-dir';d.textContent=n.join('/')+' · '+e.src;
    b.append(a,d);b.title='Load '+e.path;b.onclick=()=>loadFromGame([e]);box.append(b);}}
async function loadFromGame(list){try{say('Opening '+list.map(e=>e.path.split('/').pop()).join(', ')+'…');const files=[];
    for(const e of list)files.push(await gameFile(e));await handleFiles(files,null);}
  catch(e){say('Could not read it: '+e.message,true);console.error(e);}}

// a character from anywhere gets its models, prints, normal and BRDF maps and preview scene from the game
async function autoLoadCharacter(){if(!CH||!GAME.entries.size)return;const me=CH;const tried=new Set();let total=0;
  // models can bring more materials with their own textures, so look again after each batch
  // a texture read before its model split the part into one surface per material is given again to the new surfaces
  const got=new Map();
  for(let pass=0;pass<4;pass++){const want=new Map(),again=new Map();const add=(e)=>{if(e&&!tried.has(e.path)){want.set(e.path,e);}};
    for(const p of parts)if(p.entity&&!p.model&&!p.newModel)add(findGame(p.origModel));
    for(const o of allOwners())if(o.surface.refs)for(const [k,r] of Object.entries(o.surface.refs)){if(o.surface.maps[k].img)continue;const e=findGame(r.path);
      if(e&&got.has(e.path))again.set(e.path,got.get(e.path));else add(e);}
    if(CH.bodyModelPath&&!CH.bodyModel)add(findGame(CH.bodyModelPath));
    if(!CH.scene&&!CH.C.root)add(findGame(CH.C.selfPath.replace(/\.prefab_baked$/i,'_cheapminifig.scene_baked')));
    if(!want.size&&!again.size)break;for(const k of want.keys())tried.add(k);total+=want.size;
    say('Loading '+total+' game files for '+CH.C.baseName+'…');
    const files=[...again.values()];for(const e of want.values()){if(CH!==me)return;try{const f=await gameFile(e);got.set(e.path,f);files.push(f);}catch(err){console.warn(e.path,err);}}
    if(CH!==me)return;   // another character was opened meanwhile
    await handleFiles(files,null);if(CH!==me)return;}
  if(total)say(CH.C.baseName+' loaded from the game files.');
  autoPrintUV();
  // a modded character's preview scene is in its mod only (v1 reads it from there): without it the export would
  // keep the mod's old preview, with the old items
  if(self.MM){const m=modOf(CH.src);if(m&&m.id)try{const mj=JSON.parse(await MM.manifest(m.id));const self_=CH.C.selfPath.toLowerCase();
    const reg=(mj.actions||[]).map(a=>a.payload||{}).find(p=>(p.prefabResourcePath||'').toLowerCase()==self_);
    // its mod's choices show in the export, so an update keeps (or changes) them
    if(reg&&CH===me){$('expOutfit').value=reg.outfitOf||'';if(reg.previewBase)$('expPreview').value=reg.previewBase;$('expIconOf').value=reg.icon?'':(reg.iconOf||'');CH.iconOfFromMod=true;}
    const pl=reg&&typeof reg.previewScene=='string'?reg:null;
    if(pl&&!CH.scene&&CH===me){const bytes=await MM.modFile(m.id,pl.previewScene);const name=pl.previewScene.split('/').pop().toUpperCase();
      GAME.srcOf.set(name,{path:'mods/'+m.id+'/'+pl.previewScene});await handleFiles([new File([bytes],name)],null);}}
    catch(e){console.warn('preview scene of '+m.id,e);}}
  if(CH!==me)return;
  if(!CH.iconOfFromMod){$('expIconOf').value='';baseEntry().then(b=>{if(b&&CH===me)$('expIconOf').value=b;});}   // the character it was made from
  skeletonFromParts();
  loadItemProps(me);}
// a character with no body slot (MagnaGuard, droids) draws its body as an attachment; that model's skeleton is the one its
// cape and other skinned parts hang from (the cape's bones are turned like the droid's, not like the minifig's)
function skeletonFromParts(){if(!CH||CH.bodyModel)return;
  const body=parts.filter(p=>p.model&&p.model.skinned&&p.model.bones&&!/cape|hair|skirt|hood|face/i.test(p.name||'')&&p.model.bones.some(b=>/^spine$/i.test(b.name)))
    .sort((a,b)=>b.model.bones.length-a.model.bones.length)[0];
  if(!body)return;CH.bodyModel=body.model;
  for(const q of parts)if(q!==body&&q.model){q.fit=boneFit(q.model);if(q.fit)q.place={x:0,y:0,z:0};}}
// ---------- the character's items, shown for reference (not exported): the first one in the right hand, the rest standing beside
// which hand holds what: the first weapon goes in the right hand, and a left/right pair (Rex's pistols, Ahsoka's sabers) in
// both hands; tools (grappling gun, datapad…) and the rest stand beside the character
const TOOL_ITEM=/grapple|datapad|binocular|hologram|scanner|telescope|tool|key|card|bread|banana|broom/i;
function itemHands(items){const hold=new Map();const weapons=items.filter(i=>!TOOL_ITEM.test(i.name));
  const r=weapons.find(i=>/_R$/i.test(i.name)),l=r&&weapons.find(i=>i.name.toLowerCase()==r.name.toLowerCase().replace(/_r$/,'_l'));
  if(r&&l){hold.set(r,'R');hold.set(l,'L');}else if(weapons.length){const right=weapons.find(i=>!/_L$/i.test(i.name))||weapons[0];hold.set(right,'R');
    const left=weapons.find(i=>i!==right&&/_L$/i.test(i.name));if(left)hold.set(left,'L');}else if(items.length)hold.set(items[0],'R');
  return hold;}
// a reload started later wins over an earlier one still loading
let propGen=0;
async function loadItemProps(me){const gen=++propGen;const out=[];if(!CH||!CH.items){props=out;return;}let k=0;
  const all=[...CH.items,...(CH.addItems||[]).map(a=>{const d=CH.donors[a.donor];const it=d&&d.items.find(x=>x.name==a.name);return it&&{...it,_src:{C:d.C,d:d.bytes}};}).filter(Boolean)];const hold=itemHands(all);
  const texs=new Map();   // one load per texture file
  const tex=(path)=>{const key=path.toLowerCase();if(!texs.has(key))texs.set(key,(async()=>{const e=findGame(path);if(!e)return null;try{return {img:await loadImage(await gameFile(e)),e};}catch(err){console.warn(err);return null;}})());return texs.get(key);};
  // an item copied whole from another character (Copy from other characters → Item) shows the donor's meshes in its hand
  const copied=(it)=>{const c=!it._src&&CH.copy&&CH.copy.items[it.path];const d=c&&CH.donors[c[0]];const ut=d&&d.items.find(x=>x.path==c[1]);return ut?{...ut,_src:{C:d.C,d:d.bytes}}:null;};
  for(const it0 of all){const hand=hold.get(it0)||null;const it=copied(it0)||it0;const ed=!it._src&&CH.itemEdits&&CH.itemEdits[it.path];
    const src=it._src||{C:CH.C,d:CH.C.d};const C=src.C;if(!C.d)C.d=src.d;
    const sc=saberOf(it);
    for(const r of it.renders){if(CH!==me||gen!==propGen)return;
      if(!r.shown||/(^|\/)loc(ator)?_[^/]*$/i.test(r.path))continue;          // locators carry a model but aren't drawn
      if(sc&&/lightsaberblade/i.test(r.model))continue;                          // the VFX blade is drawn instead
      // a model changed in the Items section (a game model, or one from your computer) shows in place of the one it replaces
      const main=r.model.toLowerCase()==it.model.toLowerCase();
      if(!main&&ed&&(ed.model||ed.custom)&&!sc)continue;                       // its other meshes go when the model is swapped (hideNodes)
      const custom=main&&ed&&ed.custom,path=main&&ed&&ed.model?ed.model.path:r.model;
      try{let bytes;if(custom)bytes=ed.custom.bytes;else{const e=findGame(path);if(!e)continue;bytes=await readGame(e);}
        const model=parseModel(bytes.slice().buffer);if(!model.pieces.length)continue;
        // colours and textures as the item's render sets them (the same overrides as an attachment's); a new model keeps them
        // only when it has the same materials, which setupMats matches by name
        const ro={overrides:r.overrides||[]};
        // with one material the item's look is its fullest override (the one with textures, else the last tinted one;
        // ID 1 is usually a plain white layer): Rex's blaster has ID 2 at 0.07 grey with its normal and BRDF maps
        const ovN=(o)=>Object.values(o.slots).filter(x=>x.path).length;
        const main1=[...ro.overrides].filter(o=>o.id>=1).sort((a,b)=>ovN(b)-ovN(a)||b.id-a.id)[0];
        const one=main1&&(!model.materials||model.materials.length<2)?{overrides:[main1]}:ro;
        const pr={item:it.name,name:custom?ed.custom.name:path.split('/').pop(),model,meshes:meshesOf(model),hand,slot:k,at:r.at||[0,0,0],surface:makeSurface(tintOf(C,one)||'#a7a9ac',model.hasUV1)};
        let mn=Infinity;for(const pc of model.pieces)mn=Math.min(mn,pc.mn[1]);pr.floor=isFinite(mn)?-mn:0;
        pr.surface.refs=refsOf(C,one);pr.surface.tinted=!!tintOf(C,one);
        pr.ovs=ro.overrides.filter(o=>o.id>=1).map(o=>({id:o.id,refs:refsOf(C,ro,[o.id]),tint:(o.tintEn!=null&&C.d[o.tintEn]===1)?hexOf(o.colour):null}));
        uvDefaults(pr.surface,model);setupMats(pr);out.push(pr);pr.itemRef=it;
        // what the colour boxes edit: each material's override, or the item's main one; a colour you set before comes back
        if(!it._src){const saved=(ed&&ed.tints)||{};const nm=path.split('/').pop().replace(/_dx11\.[^.]+$/i,'');
          pr.edit=pr.mats?pr.mats.filter(m=>m.id!=null).map(m=>({label:m.label||('#'+m.id),surface:m.surface,key:r.path+'|'+m.id}))
            :main1?[{label:nm,surface:pr.surface,key:r.path+'|'+main1.id}]:[];
          for(const e of pr.edit)if(saved[e.key]){e.surface.color=saved[e.key];e.surface.tinted=true;paintColor(e.surface);}}
        for(const s of [pr.surface,...(pr.mats||[]).map(m=>m.surface)])for(const [kk,ref] of Object.entries(s.refs||{})){
          const t=await tex(ref.path);if(t&&s.maps[kk]&&!s.maps[kk].img)setMap(s,kk,t.img,t.e.path.split('/').pop(),{game:{path:t.e.path}});}
        // pictures changed in the Items section (Textures): on the material of the override they write to
        const te=!it._src&&ed&&ed.tex&&ed.tex[r.path];
        if(te){const ov=itemTexOverride(r);const tgt=(pr.mats&&ov&&pr.mats.find(m=>m.id==ov.id))||null;const sf=tgt?tgt.surface:pr.surface;
          for(const [field,m] of Object.entries(te)){const kind=ITEM_TEX_KIND[field];if(!kind)continue;
            if(m.cleared){setMap(sf,kind,null,'',{cleared:true});continue;}
            if(m.img)setMap(sf,kind,m.img,m.src.name,{src:m.src});
            else if(m.game){const t=await tex(m.game.path);if(t)setMap(sf,kind,t.img,t.e.path.split('/').pop(),{game:{path:t.e.path}});}}}
        // no picture named in the prefab: the model's own print in its .nxg_textures (a clone grenade's, a datapad's screen)
        if(!pr.surface.maps.color.img){const nx=await companionBytes(custom?ed.custom.name:path,'nxg_textures');const pic=nx&&nxgPrint(nx);
          if(pic){const c=document.createElement('canvas');c.width=pic.w;c.height=pic.h;c.getContext('2d').putImageData(new ImageData(pic.rgba,pic.w,pic.h),0,0);
            for(const s of [pr.surface,...(pr.mats||[]).map(m=>m.surface)])if(!s.maps.color.img)setMap(s,'color',c,'own print',{});}}
      }catch(err){console.warn('item',path,err);}}
    if(sc)out.push({item:it.name,saber:it,meshes:[saberBlade()],hand,slot:k,at:[0,0,0],floor:0});
    if(!hand)k++;}
  if(gen===propGen){props=out;fillItemColours();}}
// a model's companion file: one chosen with it (From file…), else the game's beside the model
async function companionBytes(name,ext){const stem=name.split('/').pop().replace(/\.[^.]+$/,'').toLowerCase();
  const own=extraFiles.get(stem+'.'+ext);if(own)return own.data;
  if(name.includes('/')){const e=findGame(name.replace(/\.[^.]+$/,'.'+ext));if(e)try{return await readGame(e);}catch(err){}}
  return null;}
// a lightsaber's blade, as the game's VFX draws it: from the hilt's emitter (y 0.088) to the tip (0.392), a thin rod
let bladeGeom=null;
function saberBlade(){if(bladeGeom)return bladeGeom;const N=12,r=0.0075,y0=0.07,y1=0.392;const pos=[],idx=[];
  for(let i=0;i<N;i++){const a=i/N*Math.PI*2;pos.push(Math.cos(a)*r,y0,Math.sin(a)*r,Math.cos(a)*r,y1,Math.sin(a)*r);}
  pos.push(0,y1+r,0);const top=N*2;
  for(let i=0;i<N;i++){const a=i*2,b=((i+1)%N)*2;idx.push(a,b,a+1,b,b+1,a+1,a+1,b+1,top);}
  const P=new Float32Array(pos);const uv=new Float32Array(P.length/3*2);return bladeGeom=geom(P,uv,uv,new Uint16Array(idx));}
// the saber colours of an item (or null when it has no VFX blade); the colour box in Items overrides them
function saberOf(it){if(!CH)return null;CH.sabers=CH.sabers||{};const src=it._src||{C:CH.C,d:CH.C.d};const key=(it._src?src.C.baseName+':':'')+it.path;
  if(!(key in CH.sabers)){const sc=PF.saberColours(src.d,src.C,it);CH.sabers[key]=sc.colour?sc:null;}return CH.sabers[key];}
function saberRGB(it){const ed=!it._src&&CH.itemEdits&&CH.itemEdits[it.path];const sc=saberOf(it);return ed&&ed.saber?hexRGB(ed.saber):sc?sc.colour:null;}
function saberFloats(){const out=[];if(!CH)return out;for(const it of CH.items){const ed=CH.itemEdits&&CH.itemEdits[it.path];const sc=saberOf(it);if(sc&&ed&&ed.saber)out.push(...PF.saberWrites(sc,hexRGB(ed.saber)));}return out;}
function rotX(a){const c=Math.cos(a),s=Math.sin(a);return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]);}
function propMatrix(pr){
  const o=pr.at||[0,0,0];
  // held items hang from the skeleton's RightWeapon/LeftWeapon bone as in the game, turned with the hand (the item's
  // parts, a saber's hilt and blade, sit at their offsets inside it)
  if(pr.hand){const B=charBones();const w=B[pr.hand=='R'?'RightWeapon':'LeftWeapon'];
    // the item's long axis (y) is turned 270° round the bone's x axis (90° to the front, then 180° more, as asked); the left bone is the right one turned half round its x axis,
    // so the left item gets that half turn back to mirror the right one
    if(w)return M.mul(M.mul(M.mul(M.model(figRot,0,0,0),w instanceof Float32Array?w:new Float32Array(w)),rotX(pr.hand=="R"?Math.PI*1.5:Math.PI/2)),M.model(0,o[0],o[1],o[2]));
    const h=pr.hand=='R'?(HAND_R||{x:-0.112,y:0.172,z:-0.052}):(HAND_L||{x:0.112,y:0.172,z:-0.052});return M.model(figRot,h.x+o[0],h.y+o[1],h.z+o[2]);}
  // the others stand on the floor to the character's left, one after another
  return M.model(figRot,0.22+0.14*pr.slot+o[0],pr.floor+o[1],o[2]);}
// the standard minifig's own normal and BRDF maps for the plain body and the example
const STD_MAPS={head:['head_front','head_front'],body_front:['body_front','body_front'],body_back:['body_front','body_front'],arm_l:['left_arm','left_arm'],arm_r:['right_arm','right_arm'],
  hand_l:['left_hand','right_hand'],hand_r:['left_hand','right_hand'],hips:['hips','hips'],leg_l:['left_leg','left_leg'],leg_r:['right_leg','right_leg']};
async function loadStdMaps(){if(!GAME.entries.size||CH)return;const cache=new Map();let n=0;
  for(const [id,[nrm,brdf]] of Object.entries(STD_MAPS)){const s=slots[id].surface;
    for(const [kind,stem] of [['normal',nrm+'_dx11_nrm'],['brdf',brdf+'_dx11_brdf']]){if(s.maps[kind].img)continue;
      const ref='chars/super_character_texture/minifig/'+stem+'.texture';const e=findGame(ref);if(!e)continue;
      try{if(!cache.has(e.path))cache.set(e.path,await loadImage(await gameFile(e)));setMap(s,kind,cache.get(e.path),e.path.split('/').pop().toUpperCase(),{game:{path:ref}});n++;}catch(err){console.warn(err);}}}
  if(n){renderBodyRows();say('Minifig normal and BRDF maps loaded from the game.');}}

// ---------- example: the 212th airborne clone trooper
async function loadExample(){
  for(const id of Object.keys(slots))if(SAMPLE_TEX[id])setMap(slots[id].surface,'color',await imgFromURL(SAMPLE_TEX[id]),id.toUpperCase()+'_CT212 (example)');
  const helm=addPart('HAT_CT212KAMA_DX11.GSC',parseModel(b64(SAMPLE_MODELS.helmet)));
  setMap(helm.surface,'color',await imgFromURL(SAMPLE_TEX.helmet),'HAT_CT212KAMA_DIFF (example)');
  setMap(helm.surface,'normal',await imgFromURL(SAMPLE_TEX.helmet_nrm),'HAT_AIRBORNE_NRM (example)');
  setMap(helm.surface,'brdf',await imgFromURL(SAMPLE_TEX.helmet_brdf),'HAT_AIRBORNE_BRDF (example)');
  const kama=addPart('SKINNEDSKIRT_FABRIC_KAMACT212_DX11.GHG',parseModel(b64(SAMPLE_MODELS.kama)));
  setMap(kama.surface,'color',await imgFromURL(SAMPLE_TEX.kama),'KAMA_AIRBORN (example)');
  const sat=addPart('ADDITIONALMODEL_SATCHEL_DX11.GHG',parseModel(b64(SAMPLE_MODELS.satchel)),{color:'#582a12'});paintColor(sat.surface);
  setMap(sat.surface,'normal',await imgFromURL(SAMPLE_TEX.satchel_nrm),'ADDITIONALMODEL_SATCHEL_NRM (example)');
  setMap(sat.surface,'brdf',await imgFromURL(SAMPLE_TEX.satchel_brdf),'ADDITIONALMODEL_SATCHEL_BRDF (example)');
  expanded.clear();renderBodyRows();renderParts();}
function resetAll(){parts.length=0;props=[];target=null;expanded.clear();CH=null;bodyMeshes=STD_BODY;extraFiles.clear();$('bodySec').hidden=false;$('ownBodyNote').hidden=true;
  for(const [id] of SLOT_INFO){const s=slots[id].surface;s.refs=null;for(const [k] of MAPS){Object.assign(s.maps[k],{img:null,name:'',dirty:true,src:null,game:null,cleared:false});}s.color=slots[id].defColor;paintColor(s);}
  renderCharacter();}
$('clearAll').onclick=()=>{resetAll();setHead('normal');renderBodyRows();renderParts();say('Plain minifig. Load textures, parts or a character prefab.');loadStdMaps();};
renderBodyRows();renderParts();requestAnimationFrame(frame);
if(self.MM)MM.start();
else if(typeof SAMPLE_TEX!='undefined')loadExample().catch(e=>say('The example could not load: '+e.message,true));

// folding: each section of the side panel (and its sub-boxes) folds from its title, like a tree; remembered per viewer
(function(){const KEY='cm-folded';let folded={};try{folded=JSON.parse(localStorage.getItem(KEY)||'{}')||{};}catch(e){}
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(folded));}catch(e){}};
  const wire=(box,title)=>{if(box.dataset.foldWired)return;box.dataset.foldWired=1;const key=title.textContent.trim().toLowerCase();
    if(folded[key])box.classList.add('folded');
    title.setAttribute('role','button');title.tabIndex=0;title.title='Click to fold or open';
    const flip=()=>{box.classList.toggle('folded');folded[key]=box.classList.contains('folded');save();};
    title.addEventListener('click',flip);title.addEventListener('keydown',(e)=>{if(e.key=='Enter'||e.key==' '){e.preventDefault();flip();}});};
  self.wireFolds=()=>{for(const sec of document.querySelectorAll('aside section')){const h=sec.querySelector(':scope>h2');if(h)wire(sec,h);}
    for(const f of document.querySelectorAll('.fold')){const h=f.querySelector(':scope>h3');if(h)wire(f,h);}};
  wireFolds();})();
</script>
