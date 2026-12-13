import * as THREE from 'three';

// ============ 《曙光家園》 Dawn Home ============
// 3D co-op life sim: build / fish / hunt / cook / drive.
// Co-op transport: real cross-device rooms on this game's OWN server
// (SSE down + POST up, /api/room/:code/*; see config.js serverUrl).
// Opened as a local file with no server configured, falls back to
// BroadcastChannel (same device tabs).

const $ = id => document.getElementById(id);
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const rand = (a,b)=>a+Math.random()*(b-a);
const dist2D = (a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const WORLD_R = 108;
const LAKE = {x:42,z:30,r:21};
const SAVE_KEY = 'dawn-home-save-v1'; // key kept across versions: updates never wipe it
const SAVE_VERSION = 2;
const AUTH_KEY = 'dawn-home-auth-v1';

// ---------- state ----------
const S = {
  started:false, name:'云卿', room:'HOME417',
  hp:100, hunger:100, day:1, time:8, // time = hour 0-24
  inv:{wood:12,stone:6,fish:0,meat:0,grilledFish:0,stew:0,berry:2,hide:0},
  weapon:'bow', buildMode:false, buildSel:'floor', buildRot:0,
  vehicle:null, fishing:false, muted:false, partnerAI:true,
};
// ---- save data (local always; cloud when logged in) ----
// Local save is written immediately on every change and is NEVER deleted
// by logout/offline/update. Cloud save mirrors it per account; on login
// the newest wins and houses/inventory are merged (union/max) so progress
// from two devices can never erase each other.
let localSave = null;      // last known save object (local or merged)
let suppressSave = false;  // while applying a save / restoring at boot
let cloudDirty = false, cloudTimer = null, lastCloudUpload = 0, cloudSyncing = false;
let auth = null;
try{ auth = JSON.parse(localStorage.getItem(AUTH_KEY)||'null'); }catch(e){ auth = null; }
if(auth && !auth.token) auth = null;
try{
  const sv = JSON.parse(localStorage.getItem(SAVE_KEY)||'null');
  if(sv){
    // v1 saves had no version/updatedAt: migrate in place, keep everything.
    localSave = { version:SAVE_VERSION, updatedAt:sv.updatedAt||0, name:sv.name||'',
      room:sv.room||'', inv:sv.inv||{}, hp:sv.hp??100, hunger:sv.hunger??100,
      day:sv.day||1, time:sv.time??8, weapon:sv.weapon||'bow',
      builds:sv.builds||[], pos:sv.pos||null };
    Object.assign(S.inv, localSave.inv); S.hp=localSave.hp; S.hunger=localSave.hunger;
    S.day=localSave.day; S.time=localSave.time; S.weapon=localSave.weapon;
    if(localSave.name) S.name=localSave.name;
    if(localSave.room) S.room=localSave.room;
    S.savedBuilds=localSave.builds; S.savedPos=localSave.pos;
  }
}catch(e){ S.savedBuilds=[]; }
function collectSave(updatedAt=Date.now()){
  return { version:SAVE_VERSION, updatedAt, name:S.name, room:S.room,
    inv:{...S.inv}, hp:S.hp, hunger:S.hunger, day:S.day, time:S.time, weapon:S.weapon,
    builds:(typeof placed!=='undefined'?placed:[]).map(p=>({type:p.type,
      x:+p.group.position.x.toFixed(2),z:+p.group.position.z.toFixed(2),rot:p.rot})),
    pos:(typeof player!=='undefined'&&player)
      ? {x:+player.position.x.toFixed(2),z:+player.position.z.toFixed(2)}
      : (S.savedPos||{x:0,z:2}) };
}
function writeLocal(obj){
  localSave = obj;
  try{ localStorage.setItem(SAVE_KEY, JSON.stringify(obj)); }catch(e){}
}
function save(urgent=false){
  if(suppressSave) return;
  writeLocal(collectSave());
  cloudDirty = true;
  scheduleCloudSave(urgent);
}
function mergeSaves(a,b){
  if(!a) return b; if(!b) return a;
  const newest = (a.updatedAt||0)>=(b.updatedAt||0)?a:b;
  const key=x=>`${x.type??x.piece}|${x.x}|${x.z}|${x.rot||0}`;
  const builds=[...new Map([...(a.builds||[]),...(b.builds||[])]
    .map(x=>({type:x.type??x.piece,x:x.x,z:x.z,rot:x.rot||0}))
    .map(x=>[key(x),x])).values()].slice(0,500);
  const inv={};
  for(const k of Object.keys(S.inv)) inv[k]=Math.max(a.inv?.[k]||0,b.inv?.[k]||0);
  return { ...newest, version:SAVE_VERSION, inv, builds,
    day:Math.max(a.day||1,b.day||1),
    updatedAt:Math.max(a.updatedAt||0,b.updatedAt||0) };
}
function applySaveData(sv){
  if(!sv) return;
  suppressSave = true;
  try{
    Object.assign(S.inv, sv.inv||{});
    S.hp=sv.hp??100; S.hunger=sv.hunger??100; S.day=sv.day||1;
    S.time=sv.time??8; S.weapon=sv.weapon||'bow';
    if(sv.name){ S.name=sv.name; const el=$('playerName'); if(el) el.value=sv.name; }
    if(sv.room){ S.room=sv.room; const el=$('roomCode'); if(el) el.value=sv.room; }
    if(typeof placed!=='undefined'){
      for(const p of placed) scene.remove(p.group);
      placed.length = 0;
      for(const b of sv.builds||[]) if(BUILD_DEFS[b.type]) addPlaced(b.type,b.x,b.z,b.rot||0,false);
    }
    if(sv.pos && typeof player!=='undefined' && player) player.position.set(sv.pos.x,0,sv.pos.z);
    S.savedBuilds = sv.builds||[]; S.savedPos = sv.pos||null;
    writeLocal({ ...sv, version:SAVE_VERSION });
    if(S.started) refreshHUD();
  } finally { suppressSave = false; }
}

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbfd9ea, 70, 230);
const camera = new THREE.PerspectiveCamera(58, innerWidth/innerHeight, .1, 600);

const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x4a6b3a, .85); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe3b3, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048,2048);
sun.shadow.camera.left=-70; sun.shadow.camera.right=70; sun.shadow.camera.top=70; sun.shadow.camera.bottom=-70;
sun.shadow.camera.far=320; sun.shadow.bias=-0.0006;
scene.add(sun); scene.add(sun.target);
const moonLight = new THREE.DirectionalLight(0x8fb4ff,.0); scene.add(moonLight);

// sky dome
const skyMat = new THREE.ShaderMaterial({
  side:THREE.BackSide, depthWrite:false, fog:false,
  uniforms:{top:{value:new THREE.Color(0x3d7dc4)},mid:{value:new THREE.Color(0xa8d4f0)},bot:{value:new THREE.Color(0xffe0b8)}},
  vertexShader:'varying vec3 vP; void main(){vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  fragmentShader:'uniform vec3 top;uniform vec3 mid;uniform vec3 bot;varying vec3 vP;void main(){float h=normalize(vP).y;vec3 c=h>0.18?mix(mid,top,smoothstep(0.18,0.65,h)):mix(bot,mid,smoothstep(-0.08,0.18,h));gl_FragColor=vec4(c,1.0);}'
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(420,24,16), skyMat));
// sun disc + stars
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(16,32), new THREE.MeshBasicMaterial({color:0xfff2c0,fog:false,transparent:true,opacity:.95}));
scene.add(sunDisc);
const starGeo = new THREE.BufferGeometry(); { const pts=[]; for(let i=0;i<900;i++){const a=rand(0,Math.PI*2),e=rand(.05,1.4),r=400;pts.push(Math.cos(a)*Math.cos(e)*r,Math.sin(e)*r,Math.sin(a)*Math.cos(e)*r);} starGeo.setAttribute('position',new THREE.Float32BufferAttribute(pts,3)); }
const stars = new THREE.Points(starGeo,new THREE.PointsMaterial({color:0xffffff,size:1.6,fog:false,transparent:true,opacity:0}));
scene.add(stars);
// clouds
const clouds=[];
{ const cm=new THREE.MeshStandardMaterial({color:0xffffff,transparent:true,opacity:.82,roughness:1});
  for(let i=0;i<16;i++){ const g=new THREE.Group(); const n=3+(Math.random()*3|0);
    for(let j=0;j<n;j++){ const s=new THREE.Mesh(new THREE.SphereGeometry(rand(3,7),10,8),cm); s.position.set(j*rand(3,5)-n*2,rand(-.6,.6),rand(-2,2)); s.scale.y=.45; g.add(s);}
    g.position.set(rand(-180,180),rand(46,72),rand(-180,180)); scene.add(g); clouds.push(g);} }

// ---------- terrain ----------
function groundH(x,z){
  const dLake = Math.hypot(x-LAKE.x,z-LAKE.z);
  let h = Math.sin(x*.045)*Math.cos(z*.05)*2.2 + Math.sin(x*.013+2)*Math.cos(z*.017)*4.5;
  const dCenter = Math.hypot(x,z);
  h *= clamp((dCenter-14)/40,.12,1);                       // flat home meadow
  if(dLake<LAKE.r+9) h = THREE.MathUtils.lerp(-2.4,h,clamp((dLake-LAKE.r+4)/13,0,1)); // lake bowl
  const edge = clamp((Math.hypot(x,z)-95)/35,0,1); h += edge*edge*13; // rim hills
  return h;
}
{
  const geo = new THREE.PlaneGeometry(300,300,110,110); geo.rotateX(-Math.PI/2);
  const pos = geo.attributes.position, colors=[];
  const cGrass=new THREE.Color(0x5d9c46),cGrass2=new THREE.Color(0x7cb45a),cSand=new THREE.Color(0xd9c08a),
        cRock=new THREE.Color(0x8a8d90),cDeep=new THREE.Color(0x3f6b35), tmp=new THREE.Color();
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i),h=groundH(x,z); pos.setY(i,h);
    const dLake=Math.hypot(x-LAKE.x,z-LAKE.z);
    if(h<.35&&dLake<LAKE.r+7) tmp.copy(cSand);
    else if(h>10.5) tmp.copy(cRock);
    else tmp.copy(cGrass).lerp(cGrass2, (Math.sin(x*1.7+z*2.3)+1)/2).lerp(cDeep,clamp(h/8,0,.5));
    colors.push(tmp.r,tmp.g,tmp.b);
  }
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3)); geo.computeVertexNormals();
  const ground=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,map:grassTex,roughness:.95,metalness:0}));
  ground.receiveShadow=true; scene.add(ground);
}
// lake water
const water = new THREE.Mesh(new THREE.CircleGeometry(LAKE.r+3.5,48),
  new THREE.MeshPhysicalMaterial({color:0x2e7fb8,transparent:true,opacity:.72,roughness:.12,metalness:.1}));
water.rotation.x=-Math.PI/2; water.position.set(LAKE.x,.12,LAKE.z); water.receiveShadow=true; scene.add(water);
// road: oval loop of asphalt segments
const roadPts=[];
for(let i=0;i<72;i++){ const a=i/72*Math.PI*2; roadPts.push(new THREE.Vector3(Math.cos(a)*62,0,Math.sin(a)*52)); }
{
  const roadMat=new THREE.MeshStandardMaterial({color:0x3c4046,roughness:.9});
  const lineMat=new THREE.MeshBasicMaterial({color:0xf5d76e});
  for(let i=0;i<roadPts.length;i++){
    const p=roadPts[i], q=roadPts[(i+1)%roadPts.length];
    const len=p.distanceTo(q), mid=p.clone().add(q).multiplyScalar(.5);
    const seg=new THREE.Mesh(new THREE.BoxGeometry(5.4,.08,len+.4),roadMat);
    seg.position.set(mid.x,groundH(mid.x,mid.z)+.07,mid.z); seg.lookAt(q.x,seg.position.y,q.z); seg.receiveShadow=true; scene.add(seg);
    if(i%2===0){ const dash=new THREE.Mesh(new THREE.BoxGeometry(.28,.1,1.6),lineMat);
      dash.position.copy(seg.position); dash.position.y+=.02; dash.rotation.copy(seg.rotation); scene.add(dash); }
  }
}
function nearRoad(x,z){ return roadPts.some(p=>Math.hypot(p.x-x,p.z-z)<5); }

// ---------- materials / builders ----------
function noiseTexture(base,speck,n=2600,stripes=false){
  const c=document.createElement('canvas'); c.width=c.height=256; const x=c.getContext('2d');
  x.fillStyle=base; x.fillRect(0,0,256,256);
  for(let i=0;i<n;i++){ x.fillStyle=speck[i%speck.length]; x.globalAlpha=.16+Math.random()*.3;
    x.fillRect(Math.random()*256,Math.random()*256,1+Math.random()*3,1+Math.random()*3); }
  if(stripes){ x.globalAlpha=.35; x.fillStyle='#5d3d22';
    for(let y=0;y<256;y+=42) x.fillRect(0,y,256,3);
    x.globalAlpha=.18; for(let i=0;i<60;i++){ x.fillRect(Math.random()*256,Math.random()*256,30+Math.random()*70,1.4); } }
  const t=new THREE.CanvasTexture(c); t.wrapS=t.wrapT=THREE.RepeatWrapping; t.colorSpace=THREE.SRGBColorSpace; return t;
}
const grassTex=noiseTexture('#ffffff',['#cfe8c0','#9cc98a','#e8f2d8','#7fae6d']); grassTex.repeat.set(46,46);
const woodTex=noiseTexture('#c99a63',['#a97a45','#e0b47e','#8a5f33'],1500,true);
const M = {
  wood:new THREE.MeshStandardMaterial({color:0xb98a58,map:woodTex,roughness:.85}),
  woodDark:new THREE.MeshStandardMaterial({color:0x5d3d22,roughness:.9}),
  plank:new THREE.MeshStandardMaterial({color:0xd8b083,map:woodTex,roughness:.8}),
  stone:new THREE.MeshStandardMaterial({color:0x8d9299,roughness:.95}),
  roof:new THREE.MeshStandardMaterial({color:0x9c4038,roughness:.75}),
  leaf:new THREE.MeshStandardMaterial({color:0x2f7a3d,roughness:.9}),
  leaf2:new THREE.MeshStandardMaterial({color:0x3f9c4f,roughness:.9}),
  trunk:new THREE.MeshStandardMaterial({color:0x6b4423,roughness:.95}),
  glass:new THREE.MeshPhysicalMaterial({color:0xbfe6ff,transparent:true,opacity:.45,roughness:.08,metalness:.2}),
  white:new THREE.MeshStandardMaterial({color:0xf2f0ea,roughness:.7}),
};
function box(w,h,d,mat,x=0,y=0,z=0){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat); m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; return m; }
function cyl(rt,rb,h,mat,x=0,y=0,z=0,seg=10){ const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg),mat); m.position.set(x,y,z); m.castShadow=true; return m; }
function sph(r,mat,x=0,y=0,z=0){ const m=new THREE.Mesh(new THREE.SphereGeometry(r,14,12),mat); m.position.set(x,y,z); m.castShadow=true; return m; }

// trees & rocks (harvestable)
const harvestables=[];
function makeTree(x,z){
  const g=new THREE.Group(); const s=rand(.85,1.5);
  g.add(cyl(.16*s,.26*s,2.2*s,M.trunk,0,1.1*s,0));
  const lm=Math.random()<.5?M.leaf:M.leaf2;
  if(Math.random()<.55){ for(let i=0;i<3;i++){ const c=new THREE.Mesh(new THREE.ConeGeometry((1.7-i*.42)*s,2.1*s,9),lm); c.position.y=(2.5+i*1.15)*s; c.castShadow=true; g.add(c);} }
  else { g.add(sph(1.55*s,lm,0,3.4*s,0)); g.add(sph(1.05*s,lm,.9*s,2.7*s,.3*s)); g.add(sph(1*s,lm,-.9*s,2.8*s,-.2*s)); }
  g.position.set(x,groundH(x,z),z); g.rotation.y=rand(0,6.28); scene.add(g);
  harvestables.push({kind:'tree',group:g,hp:3,r:1.1});
}
function makeRock(x,z){
  const g=new THREE.Group(); const s=rand(.7,1.6);
  const r=new THREE.Mesh(new THREE.DodecahedronGeometry(s,0),M.stone); r.position.y=s*.55; r.rotation.set(rand(0,3),rand(0,3),0); r.castShadow=true; r.receiveShadow=true; g.add(r);
  g.position.set(x,groundH(x,z),z); scene.add(g);
  harvestables.push({kind:'rock',group:g,hp:3,r:1.2*s});
}
for(let i=0;i<170;i++){
  const a=rand(0,Math.PI*2), d=rand(18,104), x=Math.cos(a)*d, z=Math.sin(a)*d;
  if(Math.hypot(x-LAKE.x,z-LAKE.z)<LAKE.r+5||nearRoad(x,z)) continue;
  makeTree(x,z);
}
for(let i=0;i<46;i++){
  const a=rand(0,Math.PI*2), d=rand(15,102), x=Math.cos(a)*d, z=Math.sin(a)*d;
  if(Math.hypot(x-LAKE.x,z-LAKE.z)<LAKE.r+2||nearRoad(x,z)) continue;
  makeRock(x,z);
}
// grass tufts + flowers
{
  const gm=new THREE.MeshStandardMaterial({color:0x69b84e,roughness:1});
  const inst=new THREE.InstancedMesh(new THREE.ConeGeometry(.13,.34,5),gm,700);
  const m4=new THREE.Matrix4(); let n=0;
  while(n<700){ const a=rand(0,6.28),d=rand(4,100),x=Math.cos(a)*d,z=Math.sin(a)*d;
    if(Math.hypot(x-LAKE.x,z-LAKE.z)<LAKE.r) continue;
    m4.makeRotationY(rand(0,6)); m4.setPosition(x,groundH(x,z)+.22,z); inst.setMatrixAt(n++,m4); }
  scene.add(inst);
  const fm=[0xff7eb6,0xffd166,0xffffff,0xc39bff].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.6}));
  for(let i=0;i<90;i++){ const a=rand(0,6.28),d=rand(5,70),x=Math.cos(a)*d,z=Math.sin(a)*d;
    if(Math.hypot(x-LAKE.x,z-LAKE.z)<LAKE.r+2) continue;
    const f=sph(.07,fm[i%4],x,groundH(x,z)+.32,z); f.castShadow=false; scene.add(f); }
}

// campfire + tent + dock
const campfirePos = new THREE.Vector3(4,0,6);
let fireLight, flames=[];
{
  const g=new THREE.Group(); g.position.set(campfirePos.x,groundH(campfirePos.x,campfirePos.z),campfirePos.z);
  for(let i=0;i<9;i++){ const a=i/9*6.28; const st=new THREE.Mesh(new THREE.DodecahedronGeometry(.24,0),M.stone); st.position.set(Math.cos(a)*.85,.14,Math.sin(a)*.85); st.castShadow=true; g.add(st); }
  for(let i=0;i<5;i++){ const log=cyl(.09,.09,1.15,M.woodDark,0,.16,0,7); log.rotation.z=Math.PI/2.4; log.rotation.y=i/5*6.28; g.add(log); }
  const fm=[0xff7b2e,0xffb03a,0xffe08a].map(c=>new THREE.MeshBasicMaterial({color:c,transparent:true,opacity:.9}));
  for(let i=0;i<3;i++){ const f=new THREE.Mesh(new THREE.ConeGeometry(.34-i*.08,.95-i*.16,8),fm[i]); f.position.y=.55+i*.12; g.add(f); flames.push(f); }
  fireLight=new THREE.PointLight(0xff9a3c,14,17,1.8); fireLight.position.y=1.1; g.add(fireLight);
  scene.add(g); campfirePos.y=g.position.y;
  // log seats
  [[-2,0],[2.1,.6],[0,2.2]].forEach(([x,z])=>{ const l=cyl(.26,.26,2.2,M.trunk,campfirePos.x+x,groundH(campfirePos.x+x,campfirePos.z+z)+.26,campfirePos.z+z,9); l.rotation.z=Math.PI/2; scene.add(l); });
  // tent
  const tent=new THREE.Group(); tent.position.set(-6,groundH(-6,-4),-4); tent.rotation.y=.6;
  const tm=new THREE.MeshStandardMaterial({color:0x3e7d5a,roughness:.85,side:THREE.DoubleSide});
  const prism=new THREE.Mesh(new THREE.CylinderGeometry(1.9,1.9,3.6,3,1),tm);
  prism.rotation.z=Math.PI/2; prism.rotation.y=Math.PI/2; prism.position.y=1.05; prism.castShadow=true; tent.add(prism);
  tent.add(box(2.6,.08,3.4,M.woodDark,0,.04,0)); scene.add(tent);
  // dock into lake
  const dock=new THREE.Group(); const dx=LAKE.x-LAKE.r+2, dz=LAKE.z-6;
  for(let i=0;i<7;i++) dock.add(box(2,.14,1.05,M.plank,dx+i*1.02,.42,dz));
  [[dx,dz-.8],[dx+6,dz-.8],[dx,dz+.8],[dx+6,dz+.8]].forEach(([x,z])=>dock.add(cyl(.11,.11,1.4,M.woodDark,x,-.1,z,7)));
  scene.add(dock);
}

// ---------- characters ----------
function makePerson({skin=0xf2c49b,shirt=0x2e6fb7,pants=0x33415c,hair=0x2b2118,longHair=false}={}){
  const g=new THREE.Group();
  const mSkin=new THREE.MeshStandardMaterial({color:skin,roughness:.65});
  const mShirt=new THREE.MeshStandardMaterial({color:shirt,roughness:.8});
  const mPants=new THREE.MeshStandardMaterial({color:pants,roughness:.85});
  const mHair=new THREE.MeshStandardMaterial({color:hair,roughness:.9});
  const torso=box(.52,.72,.3,mShirt,0,1.12,0); torso.geometry.translate(0,0,0); g.add(torso);
  g.add(sph(.27,mSkin,0,1.78,0));
  const hairTop=sph(.285,mHair,0,1.86,-.04); hairTop.scale.set(1,.82,1); g.add(hairTop);
  if(longHair) g.add(box(.42,.72,.14,mHair,0,1.42,-.24));
  const mkLimb=(x,y,mat,len,r)=>{ const pivot=new THREE.Group(); pivot.position.set(x,y,0);
    const limb=cyl(r,r*.85,len,mat,0,-len/2,0,8); pivot.add(limb); g.add(pivot); return pivot; };
  const armL=mkLimb(-.34,1.42,mShirt,.68,.09), armR=mkLimb(.34,1.42,mShirt,.68,.09);
  armL.add(sph(.09,mSkin,0,-.7,0)); armR.add(sph(.09,mSkin,0,-.7,0));
  const legL=mkLimb(-.15,.78,mPants,.78,.11), legR=mkLimb(.15,.78,mPants,.78,.11);
  // held weapon (bow / gun toggled)
  const bow=new THREE.Group();
  const arc=new THREE.Mesh(new THREE.TorusGeometry(.42,.028,6,20,Math.PI*1.15),M.woodDark);
  arc.rotation.z=Math.PI*.92; bow.add(arc);
  const string=new THREE.Mesh(new THREE.CylinderGeometry(.006,.006,.78,4),M.white); string.position.x=.1; bow.add(string);
  bow.position.set(0,-.68,.12); bow.rotation.x=.4; armR.add(bow);
  const gun=new THREE.Group();
  gun.add(box(.07,.11,.72,new THREE.MeshStandardMaterial({color:0x2b2f36,roughness:.4,metalness:.6}),0,0,.2));
  gun.add(box(.06,.16,.3,M.woodDark,0,-.08,-.12));
  gun.position.set(0,-.68,.1); gun.rotation.x=Math.PI/2.15; gun.visible=false; armR.add(gun);
  g.userData={armL,armR,legL,legR,bow,gun,walkPhase:0};
  return g;
}
function animatePerson(g,speed,dt,aiming=false){
  const u=g.userData; u.walkPhase+=dt*(2+speed*1.7);
  const sw=clamp(speed/4,0,1)*.75, p=u.walkPhase;
  u.legL.rotation.x=Math.sin(p)*sw; u.legR.rotation.x=-Math.sin(p)*sw;
  u.armL.rotation.x=aiming?-.9:-Math.sin(p)*sw*.8;
  u.armR.rotation.x=aiming?-1.35:Math.sin(p)*sw*.8;
}
const player = makePerson({});
player.position.set(S.savedPos?.x??0,0,S.savedPos?.z??2);
scene.add(player);
const partner = makePerson({shirt:0xe56b9a,pants:0x6b4a8a,hair:0x1d1410,longHair:true});
partner.position.set(2.5,0,3.5); scene.add(partner);
// name sprites
function nameSprite(text,color='#ffd98a'){
  const c=document.createElement('canvas'); c.width=256;c.height=64; const x=c.getContext('2d');
  x.font='bold 34px "Noto Sans TC",sans-serif'; x.textAlign='center';
  x.shadowColor='rgba(0,0,0,.8)'; x.shadowBlur=6; x.fillStyle=color; x.fillText(text,128,42);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false}));
  sp.scale.set(1.9,.48,1); sp.position.y=2.45; return sp;
}
let partnerName = nameSprite('夥伴 💗','#ffb3d1'); partner.add(partnerName);

// ---------- animals ----------
const animals=[];
function makeDeer(x,z){
  const g=new THREE.Group();
  const fur=new THREE.MeshStandardMaterial({color:0xa9743f,roughness:.9});
  const cream=new THREE.MeshStandardMaterial({color:0xe8d3ae,roughness:.9});
  const body=sph(.62,fur,0,1.05,0); body.scale.set(.85,.9,1.45); g.add(body);
  g.add(sph(.3,cream,0,.92,.1)).children;
  const neck=cyl(.16,.22,.7,fur,0,1.5,.78,8); neck.rotation.x=.6; g.add(neck);
  const head=sph(.27,fur,0,1.86,1.05); head.scale.set(.85,.9,1.25); g.add(head);
  g.add(sph(.1,new THREE.MeshStandardMaterial({color:0x33241a}),0,1.78,1.34));
  [-1,1].forEach(s=>{ const ear=sph(.11,fur,s*.24,2.02,.95); ear.scale.set(1.3,.5,.7); g.add(ear);
    const ant=cyl(.02,.035,.62,cream,s*.16,2.3,.92,5); ant.rotation.z=-s*.5; g.add(ant);
    const ant2=cyl(.015,.025,.4,cream,s*.34,2.48,.9,5); ant2.rotation.z=-s*1.05; g.add(ant2); });
  const legs=[];
  [[-.3,.55],[.3,.55],[-.3,-.55],[.3,-.55]].forEach(([lx,lz])=>{
    const pivot=new THREE.Group(); pivot.position.set(lx,.85,lz);
    pivot.add(cyl(.07,.05,.85,fur,0,-.42,0,7)); g.add(pivot); legs.push(pivot); });
  const tail=sph(.14,cream,0,1.25,-.92); g.add(tail);
  g.position.set(x,groundH(x,z),z); scene.add(g);
  return {kind:'deer',name:'鹿',group:g,hp:3,legs,dir:rand(0,6.28),speed:0,state:'graze',timer:rand(2,6),phase:rand(0,9)};
}
function makeRabbit(x,z){
  const g=new THREE.Group();
  const fur=new THREE.MeshStandardMaterial({color:0xcfc4b8,roughness:.95});
  const body=sph(.26,fur,0,.3,0); body.scale.set(.9,.85,1.25); g.add(body);
  g.add(sph(.19,fur,0,.48,.3));
  [-1,1].forEach(s=>{ const ear=sph(.07,fur,s*.09,.82,.26); ear.scale.set(.7,2.6,.45); ear.rotation.x=-.18; g.add(ear); });
  g.add(sph(.1,M.white,0,.38,-.34));
  g.position.set(x,groundH(x,z),z); scene.add(g);
  return {kind:'rabbit',name:'兔子',group:g,hp:1,legs:[],dir:rand(0,6.28),speed:0,state:'graze',timer:rand(1,4),phase:rand(0,9)};
}
function animalSpawn(minD,maxD){ for(let t=0;t<40;t++){ const a=rand(0,6.28),d=rand(minD,maxD),x=Math.cos(a)*d,z=Math.sin(a)*d;
  if(Math.hypot(x-LAKE.x,z-LAKE.z)>LAKE.r+6) return [x,z]; } return [-60,-40]; }
for(let i=0;i<7;i++){ const [x,z]=animalSpawn(30,88); animals.push(makeDeer(x,z)); }
for(let i=0;i<9;i++){ const [x,z]=animalSpawn(20,80); animals.push(makeRabbit(x,z)); }

// ---------- vehicles ----------
function makeCar(color=0xc23b3b){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.25,metalness:.55,clearcoat:.7});
  const body=box(1.85,.55,4.3,paint,0,.62,0); g.add(body);
  const nose=box(1.8,.34,1.1,paint,0,.5,2.35); nose.rotation.x=.1; g.add(nose);
  const cabin=box(1.66,.62,2.15,M.glass,0,1.18,-.15); g.add(cabin);
  g.add(box(1.72,.09,2.25,paint,0,1.52,-.15));
  const wheelMat=new THREE.MeshStandardMaterial({color:0x181a1d,roughness:.9});
  const hubMat=new THREE.MeshStandardMaterial({color:0xc9ced6,roughness:.3,metalness:.8});
  const wheels=[];
  [[-.86,1.45],[.86,1.45],[-.86,-1.45],[.86,-1.45]].forEach(([x,z])=>{
    const w=new THREE.Group(); w.position.set(x,.38,z);
    const tire=cyl(.38,.38,.28,wheelMat,0,0,0,18); tire.rotation.z=Math.PI/2; w.add(tire);
    const hub=cyl(.2,.2,.3,hubMat,0,0,0,12); hub.rotation.z=Math.PI/2; w.add(hub);
    g.add(w); wheels.push(w); });
  [-.62,.62].forEach(x=>{ const hl=sph(.13,new THREE.MeshBasicMaterial({color:0xfff3b0}),x,.66,2.16); hl.scale.z=.5; g.add(hl);
    const tl=box(.34,.12,.06,new THREE.MeshBasicMaterial({color:0xff3b30}),x,.72,-2.16); g.add(tl); });
  const head=new THREE.SpotLight(0xffe9b0,0,42,.5,.45); head.position.set(0,.8,2.1);
  head.target.position.set(0,0,16); g.add(head); g.add(head.target);
  g.userData={wheels,head};
  return g;
}
function makeMotorcycle(color=0x2456a8){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.3,metalness:.5,clearcoat:.6});
  const chrome=new THREE.MeshStandardMaterial({color:0xd6dbe2,roughness:.25,metalness:.85});
  const tank=sph(.3,paint,0,.86,.18); tank.scale.set(.85,.75,1.7); g.add(tank);
  g.add(box(.34,.13,.85,new THREE.MeshStandardMaterial({color:0x22252b,roughness:.8}),0,.88,-.55)); // seat
  const fork=cyl(.035,.035,1.05,chrome,0,.68,.86,7); fork.rotation.x=.42; g.add(fork);
  const bar=cyl(.03,.03,.72,chrome,0,1.14,.68,7); bar.rotation.z=Math.PI/2; g.add(bar);
  g.add(sph(.11,new THREE.MeshBasicMaterial({color:0xfff3b0}),0,.94,.94));
  g.add(box(.4,.3,.55,new THREE.MeshStandardMaterial({color:0x3a3f47,roughness:.5,metalness:.6}),0,.5,-.05)); // engine
  const exhaust=cyl(.06,.075,.95,chrome,.24,.42,-.55,9); exhaust.rotation.x=Math.PI/2; g.add(exhaust);
  const wheels=[];
  [.92,-.88].forEach(z=>{ const w=new THREE.Group(); w.position.set(0,.36,z);
    const tire=new THREE.Mesh(new THREE.TorusGeometry(.3,.09,10,22),new THREE.MeshStandardMaterial({color:0x16181b,roughness:.9}));
    tire.rotation.y=Math.PI/2; tire.castShadow=true; w.add(tire);
    for(let i=0;i<3;i++){ const spoke=box(.035,.56,.035,chrome); spoke.rotation.x=i*Math.PI/3; w.add(spoke); }
    g.add(w); wheels.push(w); });
  const head=new THREE.SpotLight(0xffe9b0,0,36,.45,.45); head.position.set(0,.95,.95);
  head.target.position.set(0,0,14); g.add(head); g.add(head.target);
  g.userData={wheels,head};
  return g;
}
const vehicles=[
  {kind:'car',name:'小汽車',group:makeCar(),speed:0,steer:0,maxSpeed:26,accel:13},
  {kind:'moto',name:'機車',group:makeMotorcycle(),speed:0,steer:0,maxSpeed:30,accel:16},
];
vehicles[0].group.position.set(10,groundH(10,-8),-8); vehicles[0].group.rotation.y=.8;
vehicles[1].group.position.set(-9,groundH(-9,7),7); vehicles[1].group.rotation.y=-1.9;
vehicles.forEach(v=>scene.add(v.group));

// ---------- building ----------
const BUILD_DEFS={
  floor:{name:'地板',icon:'🟫',cost:{wood:2}},
  wall:{name:'牆壁',icon:'🧱',cost:{wood:3}},
  window:{name:'窗牆',icon:'🪟',cost:{wood:3,stone:1}},
  door:{name:'門',icon:'🚪',cost:{wood:4}},
  roof:{name:'屋頂',icon:'🏠',cost:{wood:4,stone:1}},
  table:{name:'桌子',icon:'🪑',cost:{wood:2}},
  bed:{name:'床',icon:'🛏️',cost:{wood:4,hide:1}},
  lamp:{name:'燈',icon:'🏮',cost:{wood:1,stone:1}},
};
function makePiece(type,ghost=false){
  const g=new THREE.Group();
  const mat=m=>ghost?new THREE.MeshStandardMaterial({color:0x7dffb0,transparent:true,opacity:.45,roughness:.8}):m;
  if(type==='floor'){ g.add(box(3,.18,3,mat(M.plank),0,.09,0));
    for(let i=-1;i<=1;i++) g.add(box(3,.2,.06,mat(M.woodDark),0,.1,i*1)); }
  else if(type==='wall'){ g.add(box(3,2.7,.18,mat(M.plank),0,1.35,0));
    [-1.4,0,1.4].forEach(x=>g.add(box(.16,2.7,.24,mat(M.woodDark),x,1.35,0)));
    g.add(box(3,.18,.24,mat(M.woodDark),0,2.62,0)); }
  else if(type==='window'){ g.add(box(3,.9,.18,mat(M.plank),0,.45,0)); g.add(box(3,.55,.18,mat(M.plank),0,2.42,0));
    [-1.32,1.32].forEach(x=>g.add(box(.36,2.7,.2,mat(M.plank),x,1.35,0)));
    const gl=box(2.3,1.25,.06,ghost?mat(M.glass):M.glass,0,1.52,0); g.add(gl);
    g.add(box(.08,1.25,.1,mat(M.woodDark),0,1.52,0)); g.add(box(2.3,.08,.1,mat(M.woodDark),0,1.52,0)); }
  else if(type==='door'){ [-1.32,1.32].forEach(x=>g.add(box(.36,2.7,.2,mat(M.plank),x,1.35,0)));
    g.add(box(3,.55,.18,mat(M.plank),0,2.42,0));
    const door=box(1.15,2.1,.1,mat(M.wood),-.55,1.06,.16); door.rotation.y=-.5; g.add(door);
    g.add(sph(.06,mat(M.stone),-.08,1.05,.3)); }
  else if(type==='roof'){ const r=new THREE.Mesh(new THREE.CylinderGeometry(2.25,2.25,3.5,3,1),mat(M.roof));
    r.rotation.z=Math.PI/2; r.rotation.y=Math.PI/2; r.scale.set(1,1,.62); r.position.y=1.0; r.castShadow=true; g.add(r); }
  else if(type==='table'){ g.add(box(1.7,.1,1.05,mat(M.plank),0,.78,0));
    [[-.75,-.42],[.75,-.42],[-.75,.42],[.75,.42]].forEach(([x,z])=>g.add(box(.1,.78,.1,mat(M.woodDark),x,.39,z)));
    g.add(box(.55,.5,.08,mat(M.wood),0,.5,.78)); }
  else if(type==='bed'){ g.add(box(1.5,.34,2.5,mat(M.wood),0,.3,0));
    g.add(box(1.4,.22,2.35,ghost?mat(M.white):new THREE.MeshStandardMaterial({color:0x7fb2e5,roughness:.9}),0,.56,0));
    g.add(box(1.05,.16,.55,mat(M.white),0,.68,-.85)); g.add(box(1.5,1,.12,mat(M.woodDark),0,.7,-1.28)); }
  else if(type==='lamp'){ g.add(cyl(.07,.09,1.7,mat(M.woodDark),0,.85,0,7));
    const bulb=sph(.24,ghost?mat(M.white):new THREE.MeshBasicMaterial({color:0xffd98a}),0,1.86,0); g.add(bulb);
    if(!ghost){ const pl=new THREE.PointLight(0xffc978,7,11,1.8); pl.position.y=1.9; g.add(pl); } }
  return g;
}
const placed=[];
let ghost=null;
function refreshGhost(){
  if(ghost){ scene.remove(ghost); ghost=null; }
  if(S.buildMode){ ghost=makePiece(S.buildSel,true); scene.add(ghost); }
}
function addPlaced(type,x,z,rot,announce=true){
  const g=makePiece(type); g.position.set(x,groundH(x,z)+(type==='roof'?2.55:0),z); g.rotation.y=rot;
  scene.add(g); placed.push({type,group:g,rot});
  if(announce) netSend({type:'build',piece:type,x:+x.toFixed(2),z:+z.toFixed(2),rot:+rot.toFixed(3),
    text:`${S.name} 蓋了${BUILD_DEFS[type].name}`});
  save(true); // building: local now, cloud right away
}
function addRemoteBuild(b){
  if(!b||!BUILD_DEFS[b.piece]) return false;
  const dup=placed.some(p=>p.type===b.piece
    &&Math.abs(p.group.position.x-b.x)<.05&&Math.abs(p.group.position.z-b.z)<.05
    &&Math.abs((p.rot||0)-(b.rot||0))<.05);
  if(dup) return false;
  addPlaced(b.piece,b.x,b.z,b.rot||0,false);
  return true;
}
suppressSave = true;
(S.savedBuilds||[]).forEach(b=>{ if(BUILD_DEFS[b.type]) addPlaced(b.type,b.x,b.z,b.rot||0,false); });
suppressSave = false;

// ---------- audio (tiny synth) ----------
let audioCtx=null;
function beep(freq=660,dur=.09,type='sine',vol=.06){
  if(S.muted) return;
  try{ audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)();
    const o=audioCtx.createOscillator(),g=audioCtx.createGain();
    o.type=type;o.frequency.value=freq;g.gain.setValueAtTime(vol,audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(.0001,audioCtx.currentTime+dur);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime+dur);
  }catch(e){}
}

// ---------- UI ----------
const INV_LABELS={wood:'🪵 木材',stone:'🪨 石頭',fish:'🐟 生魚',meat:'🍖 生肉',grilledFish:'🍽️ 烤魚',stew:'🍲 燉肉',berry:'🫐 野莓',hide:'🧶 皮革'};
let toastTimer=null;
function toast(msg,ms=2600){ const t=$('toast'); t.textContent=msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.add('hidden'),ms); }
function refreshHUD(){
  $('hpFill').style.width=clamp(S.hp,0,100)+'%'; $('hpText').textContent=Math.round(S.hp);
  $('hungerFill').style.width=clamp(S.hunger,0,100)+'%'; $('hungerText').textContent=Math.round(S.hunger);
  $('inventory').innerHTML=Object.entries(INV_LABELS).map(([k,label])=>
    `<div class="invItem">${label} <b>${S.inv[k]}</b></div>`).join('');
  $('weaponLabel').textContent=S.weapon==='bow'?'🏹 獵弓（按 7 切換獵槍）':'🔫 獵槍（按 7 切換獵弓）';
}
function costText(cost){ return Object.entries(cost).map(([k,v])=>`${INV_LABELS[k].split(' ')[0]}×${v}`).join(' '); }
function canAfford(cost){ return Object.entries(cost).every(([k,v])=>S.inv[k]>=v); }
function payCost(cost){ Object.entries(cost).forEach(([k,v])=>S.inv[k]-=v); }
function buildBarRender(){
  $('buildBar').innerHTML=Object.entries(BUILD_DEFS).map(([k,d],i)=>
    `<button class="buildBtn ${S.buildSel===k?'sel':''}" data-build="${k}">${i+1} ${d.icon} ${d.name}<br><small>${costText(d.cost)}</small></button>`).join('')
    +`<button class="buildBtn" id="rotateBtn">R 旋轉</button><button class="buildBtn" id="exitBuildBtn">完成</button>`;
  document.querySelectorAll('[data-build]').forEach(b=>b.onclick=()=>{ S.buildSel=b.dataset.build; refreshGhost(); buildBarRender(); });
  $('rotateBtn').onclick=()=>{ S.buildRot+=Math.PI/4; };
  $('exitBuildBtn').onclick=()=>toggleBuild(false);
}
function toggleBuild(force){
  S.buildMode=force!==undefined?force:!S.buildMode;
  $('buildBar').classList.toggle('hidden',!S.buildMode);
  $('btnPlace').classList.toggle('hidden',!S.buildMode);
  if(S.buildMode) buildBarRender();
  refreshGhost();
  if(S.buildMode) toast('🔨 建造模式：選建材，移到想要的位置放置（R 旋轉）');
}
const RECIPES=[
  {id:'grilledFish',name:'🍽️ 香烤湖魚',need:{fish:1},desc:'飽食 +45'},
  {id:'stew',name:'🍲 野味燉肉',need:{meat:1,berry:1},desc:'飽食 +70、生命 +15'},
  {id:'grilledFish',name:'🍢 烤肉串',need:{meat:1},desc:'飽食 +50（成品計入烤魚欄）'},
];
function cookRender(){
  $('recipes').innerHTML=RECIPES.map((r,i)=>
    `<div class="recipe"><div>${r.name}<small>需要 ${costText(r.need)}・${r.desc}</small></div>
     <button class="cookBtn" data-cook="${i}" ${canAfford(r.need)?'':'disabled'}>烹飪</button></div>`).join('');
  document.querySelectorAll('[data-cook]').forEach(b=>b.onclick=()=>{
    const r=RECIPES[+b.dataset.cook]; if(!canAfford(r.need)) return;
    payCost(r.need); S.inv[r.id]++; beep(880,.15,'triangle',.08);
    toast(`🔥 做好了 ${r.name}！按 Q 吃掉`); refreshHUD(); cookRender(); save();
    netSend({type:'action',text:`${S.name} 煮了${r.name}`});
  });
}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{ $(b.dataset.close).classList.add('hidden'); if(b.dataset.close==='fishPanel') S.fishing=false; });

// ---------- input ----------
const keys={}; let camYaw=.6, camPitch=.34, camDist=10.5;
addEventListener('keydown',e=>{
  if(!S.started) return;
  const k=e.key.toLowerCase(); keys[k]=true;
  if(k==='e') interact();
  if(k==='f') shoot();
  if(k==='q') eat();
  if(k==='b') toggleBuild();
  if(k==='r'&&S.buildMode) S.buildRot+=Math.PI/4;
  if(k==='7'){ S.weapon=S.weapon==='bow'?'gun':'bow';
    player.userData.bow.visible=S.weapon==='bow'; player.userData.gun.visible=S.weapon==='gun';
    toast(S.weapon==='bow'?'🏹 換上獵弓':'🔫 換上獵槍'); refreshHUD(); }
  if(k==='h') $('helpPanel').classList.toggle('hidden');
  if(k==='m'){ S.muted=!S.muted; toast(S.muted?'🔇 已靜音':'🔊 音效開啟'); }
  const bi=parseInt(k)-1, bkeys=Object.keys(BUILD_DEFS);
  if(S.buildMode&&bi>=0&&bi<bkeys.length){ S.buildSel=bkeys[bi]; refreshGhost(); buildBarRender(); }
  if(['arrowup','arrowdown',' '].includes(k)) e.preventDefault();
});
addEventListener('keyup',e=>keys[e.key.toLowerCase()]=false);
let dragging=false,lastPX=0,lastPY=0,dragMoved=0;
renderer.domElement.addEventListener('pointerdown',e=>{ dragging=true; lastPX=e.clientX; lastPY=e.clientY; dragMoved=0; });
addEventListener('pointermove',e=>{
  if(!dragging) return;
  const dx=e.clientX-lastPX, dy=e.clientY-lastPY; lastPX=e.clientX; lastPY=e.clientY;
  dragMoved+=Math.abs(dx)+Math.abs(dy);
  camYaw-=dx*.0052; camPitch=clamp(camPitch+dy*.004,-.08,1.15);
});
addEventListener('pointerup',e=>{
  if(dragging&&S.buildMode&&dragMoved<6&&e.target===renderer.domElement) placePiece();
  dragging=false;
});
addEventListener('wheel',e=>{ camDist=clamp(camDist+e.deltaY*.01,5,17); },{passive:true});
// joystick
const joy={x:0,y:0,active:false};
{ const el=$('joystick'), stick=$('stick'); let pid=null;
  const setStick=(dx,dy)=>{ stick.style.transform=`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px))`; };
  el.addEventListener('pointerdown',e=>{ pid=e.pointerId; joy.active=true; el.setPointerCapture(pid); });
  el.addEventListener('pointermove',e=>{ if(e.pointerId!==pid) return;
    const r=el.getBoundingClientRect(), cx=r.left+r.width/2, cy=r.top+r.height/2;
    let dx=e.clientX-cx, dy=e.clientY-cy; const len=Math.hypot(dx,dy), max=42;
    if(len>max){ dx*=max/len; dy*=max/len; }
    joy.x=dx/max; joy.y=dy/max; setStick(dx,dy); });
  const end=e=>{ if(e.pointerId!==pid) return; pid=null; joy.active=false; joy.x=joy.y=0; setStick(0,0); };
  el.addEventListener('pointerup',end); el.addEventListener('pointercancel',end);
}
$('btnInteract').onclick=()=>interact();
$('btnShoot').onclick=()=>shoot();
$('btnBuild').onclick=()=>toggleBuild();
$('btnEat').onclick=()=>eat();
$('btnPlace').onclick=()=>placePiece();
$('btnHelp').onclick=()=>$('helpPanel').classList.toggle('hidden');

// ---------- actions ----------
function gain(item,n,msg){ S.inv[item]+=n; refreshHUD(); save(); if(msg) toast(msg); }
function eat(){
  if(S.inv.stew>0){ S.inv.stew--; S.hunger=clamp(S.hunger+70,0,100); S.hp=clamp(S.hp+15,0,100); toast('🍲 燉肉真香，整個人都暖了'); }
  else if(S.inv.grilledFish>0){ S.inv.grilledFish--; S.hunger=clamp(S.hunger+48,0,100); toast('🍽️ 烤魚外酥內嫩'); }
  else if(S.inv.berry>0){ S.inv.berry--; S.hunger=clamp(S.hunger+14,0,100); toast('🫐 野莓酸酸甜甜'); }
  else if(S.inv.fish>0){ S.inv.fish--; S.hunger=clamp(S.hunger+16,0,100); S.hp=clamp(S.hp-4,0,100); toast('🤢 生魚…還是煮熟比較好'); }
  else if(S.inv.meat>0){ S.inv.meat--; S.hunger=clamp(S.hunger+18,0,100); S.hp=clamp(S.hp-6,0,100); toast('🤢 生肉下肚，肚子怪怪的'); }
  else { toast('🎒 沒東西可吃，去釣魚打獵吧'); return; }
  beep(520,.12,'triangle',.07); refreshHUD(); save();
}
function nearestInteract(){
  const p=player.position;
  if(S.vehicle) return {kind:'exitVehicle',label:`E 下${S.vehicle.name}`};
  for(const v of vehicles) if(dist2D(p,v.group.position)<3.4)
    return {kind:'vehicle',v,label:`E 駕駛${v.name} 🚗`};
  if(dist2D(p,campfirePos)<3.2) return {kind:'cook',label:'E 營火烹飪 🔥'};
  const dLake=Math.hypot(p.x-LAKE.x,p.z-LAKE.z);
  if(dLake<LAKE.r+4.5) return {kind:'fish',label:'E 釣魚 🎣'};
  let best=null,bd=3.2;
  for(const h of harvestables){ if(h.hp<=0) continue; const d=dist2D(p,h.group.position); if(d<bd){bd=d;best=h;} }
  if(best) return {kind:'harvest',h:best,label:best.kind==='tree'?'E 砍樹 🪓':'E 挖礦 ⛏️'};
  return null;
}
function interact(){
  if(!S.started||S.fishing) return;
  const it=nearestInteract(); if(!it) return;
  if(it.kind==='exitVehicle'){
    const v=S.vehicle; S.vehicle=null;
    player.visible=true;
    const side=new THREE.Vector3(1.6,0,0).applyAxisAngle(new THREE.Vector3(0,1,0),v.group.rotation.y);
    player.position.copy(v.group.position).add(side);
    toast(`下車了，兜風愉快 🌤️`); return;
  }
  if(it.kind==='vehicle'){
    S.vehicle=it.v; player.visible=false; toggleBuild(false);
    toast(`🚗 駕駛${it.v.name}：WASD／搖桿行駛，E 下車`); beep(330,.18,'sawtooth',.05); return;
  }
  if(it.kind==='cook'){ cookRender(); $('cookPanel').classList.remove('hidden'); return; }
  if(it.kind==='fish'){ startFishing(); return; }
  if(it.kind==='harvest'){
    const h=it.h; h.hp--; beep(h.kind==='tree'?180:240,.08,'square',.05);
    h.group.rotation.z=rand(-.05,.05);
    if(h.kind==='tree'){ gain('wood',1); if(Math.random()<.3) gain('berry',1,'🫐 樹上掉下野莓'); }
    else gain('stone',1);
    toast(h.kind==='tree'?'🪵 木材 +1':'🪨 石頭 +1',1100);
    if(h.hp<=0){ scene.remove(h.group); toast(h.kind==='tree'?'🌲 樹倒下了':'⛰️ 石頭挖完了'); }
  }
}
// fishing minigame
let fishT=0, fishDir=1, fishZoneStart=.55;
function startFishing(){
  S.fishing=true; fishT=0; fishDir=1; fishZoneStart=rand(.35,.75);
  $('fishZone').style.left=(fishZoneStart*100)+'%'; $('fishZone').style.width='18%';
  $('fishHint').textContent='等魚咬餌，浮標下沉時在綠色區收竿！';
  $('fishPanel').classList.remove('hidden'); beep(740,.1);
}
$('reelBtn').onclick=()=>{
  if(!S.fishing) return;
  const inZone=fishT>=fishZoneStart&&fishT<=fishZoneStart+.18;
  S.fishing=false; $('fishPanel').classList.add('hidden');
  if(inZone){
    const roll=Math.random();
    if(roll<.12){ gain('fish',2); toast('🎣 大豐收！釣到 2 條魚 🐟🐟'); }
    else { gain('fish',1); toast(['🎣 釣到鱸魚！','🎣 釣到鯽魚！','🎣 釣到肥美的湖魚！'][Math.random()*3|0]); }
    beep(980,.2,'triangle',.09);
    netSend({type:'action',text:`${S.name} 釣到魚了 🎣`});
  } else { toast('💦 魚跑掉了…再試一次'); beep(220,.18,'sine',.06); }
};
// shooting / hunting
let shootCooldown=0, aimingUntil=0;
const projectiles=[];
function shoot(){
  if(!S.started||S.vehicle||S.fishing||shootCooldown>0) return;
  shootCooldown=S.weapon==='gun'?.55:.9; aimingUntil=performance.now()+900;
  const origin=player.position.clone(); origin.y+=1.45;
  // face camera direction
  const fwd=new THREE.Vector3(-Math.sin(camYaw),0,-Math.cos(camYaw));
  player.rotation.y=Math.atan2(fwd.x,fwd.z);
  beep(S.weapon==='gun'?140:900,S.weapon==='gun'?.16:.07,S.weapon==='gun'?'square':'sine',.07);
  // projectile visual
  const pr=new THREE.Mesh(new THREE.SphereGeometry(S.weapon==='gun'?.05:.07,8,8),
    new THREE.MeshBasicMaterial({color:S.weapon==='gun'?0xffd166:0xffffff}));
  pr.position.copy(origin); scene.add(pr);
  projectiles.push({mesh:pr,vel:fwd.multiplyScalar(S.weapon==='gun'?70:38),life:1.4});
  // hit test: animal near aim line
  let hit=null,bestScore=1e9;
  for(const a of animals){ if(a.hp<=0) continue;
    const to=a.group.position.clone().sub(player.position); to.y=0;
    const d=to.length(); if(d>42) continue;
    const dot=to.normalize().dot(new THREE.Vector3(Math.sin(player.rotation.y),0,Math.cos(player.rotation.y)));
    if(dot>.965&&d<bestScore){ bestScore=d; hit=a; } }
  if(hit){
    hit.hp-=S.weapon==='gun'?2:1; hit.state='flee'; hit.timer=3.5;
    hit.dir=Math.atan2(hit.group.position.x-player.position.x,hit.group.position.z-player.position.z);
    if(hit.hp<=0){
      scene.remove(hit.group);
      if(hit.kind==='deer'){ gain('meat',2); gain('hide',1); toast('🦌 獵到鹿！生肉 +2、皮革 +1'); }
      else { gain('meat',1); toast('🐰 獵到兔子！生肉 +1'); }
      netSend({type:'action',text:`${S.name} 打獵成功 🏹`});
      setTimeout(()=>{ // respawn elsewhere
        const [sx,sz]=animalSpawn(45,90);
        const na=hit.kind==='deer'?makeDeer(sx,sz):makeRabbit(sx,sz);
        animals[animals.indexOf(hit)]=na;
      },20000);
    } else toast(`🎯 命中${hit.name}！牠逃跑了，快追`);
  }
}
function placePiece(){
  if(!S.buildMode||!ghost) return;
  const def=BUILD_DEFS[S.buildSel];
  if(!canAfford(def.cost)){ toast(`材料不夠：需要 ${costText(def.cost)}（砍樹挖礦收集）`); beep(200,.15); return; }
  payCost(def.cost);
  addPlaced(S.buildSel,ghost.position.x,ghost.position.z,S.buildRot);
  beep(440,.12,'triangle',.08);
  toast(`${def.icon} ${def.name} 蓋好了！`,1500);
  refreshHUD(); buildBarRender();
}

// ---------- co-op (server SSE+POST online; BroadcastChannel local) ----------
let net=null, netOnline=false, lastNetSend=0;
const remotes=new Map(); // playerId -> avatar
const myId=Math.random().toString(36).slice(2,10);
function serverOrigin(){
  const fromUrl=new URLSearchParams(location.search).get('server');
  const raw=(fromUrl||window.DAWN_HOME_CONFIG?.serverUrl
    ||localStorage.getItem('dawn-home-server')||'').trim().replace(/\/+$/,'');
  return /^https?:\/\/[^\s]+$/.test(raw)?raw:'';
}
const netBase=()=>`${serverOrigin()}/api/room/${encodeURIComponent(S.room)}`;
function netSend(msg){
  const payload={from:myId,name:S.name,...msg};
  try{
    if(netOnline){
      fetch(netBase()+'/state',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),keepalive:true}).catch(()=>{});
    } else if(net) net.postMessage(payload);
  }catch(e){}
}
function ensureRemote(m){
  let av=remotes.get(m.from);
  if(!av){
    av=makePerson({shirt:0x37b6a2,pants:0x44475a,longHair:true});
    av.add(nameSprite((m.name||'隊友')+' 💚','#a7f3d0'));
    av.position.set(m.x||0,m.y||0,m.z||0);
    av.userData.target=new THREE.Vector3(m.x||0,m.y||0,m.z||0);
    av.userData.netSpeed=0; av.userData.remoteName=m.name||'隊友';
    scene.add(av); remotes.set(m.from,av);
  }
  return av;
}
function removeRemote(id,name){
  const av=remotes.get(id); if(!av) return;
  scene.remove(av); remotes.delete(id);
  toast(`👋 ${name||av.userData.remoteName||'隊友'} 離開房間了`,3000);
}
function handleNetMessage(m){
  if(!m||m.from===myId) return;
  if(m.type==='snapshot'){
    (m.players||[]).forEach(p=>handleNetMessage({type:'state',...p}));
    let added=0; (m.builds||[]).forEach(b=>{ if(addRemoteBuild(b)) added++; });
    if(added) toast(`🏠 同步了房間裡的 ${added} 個建築`,3200);
  }
  else if(m.type==='join'){ ensureRemote(m); toast(`💚 ${m.name||'隊友'} 加入房間 ${S.room}`,3400);
    netSend({type:'state',x:+player.position.x.toFixed(2),y:+player.position.y.toFixed(2),
      z:+player.position.z.toFixed(2),rot:+player.rotation.y.toFixed(3),speed:0}); }
  else if(m.type==='leave') removeRemote(m.from,m.name);
  else if(m.type==='state'){
    const av=ensureRemote(m);
    av.userData.target.set(m.x,m.y,m.z); av.rotation.y=m.rot;
    av.userData.netSpeed=m.speed||0;
  }
  else if(m.type==='build'){ if(addRemoteBuild(m)) toast('💬 '+(m.text||`${m.name||'隊友'} 蓋了東西`),3200); }
  else if(m.type==='builds'){ let n=0; (m.builds||[]).forEach(b=>{ if(addRemoteBuild(b)) n++; });
    if(n) toast(`🏠 ${m.name||'隊友'} 的房子同步過來了（${n} 個建築）`,3400); }
  else if(m.type==='action') toast('💬 '+m.text,3200);
  else if(m.type==='hello') netSend({type:'action',text:`${S.name} 也在房間裡 👋`});
}
function seedBuilds(){
  if(!placed.length) return;
  netSend({type:'builds',builds:placed.slice(0,200).map(p=>({piece:p.type,
    x:+p.group.position.x.toFixed(2),z:+p.group.position.z.toFixed(2),rot:+(p.rot||0).toFixed(3)}))});
}
function setupBroadcast(){
  try{
    netOnline=false;
    net=new BroadcastChannel('dawn-home-'+S.room);
    net.onmessage=e=>handleNetMessage(e.data);
    netSend({type:'hello'}); seedBuilds();
  }catch(e){ /* no transport: solo + AI partner */ }
}
function setupNet(){
  const canOnline=typeof EventSource!=='undefined'
    &&(/^https?:$/.test(location.protocol)||serverOrigin());
  if(!canOnline){ setupBroadcast(); return; }
  netOnline=true;
  let errors=0, opened=false;
  const es=new EventSource(`${netBase()}/events?playerId=${myId}&name=${encodeURIComponent(S.name)}`);
  net=es;
  es.onopen=()=>{ opened=true; errors=0; netSend({type:'hello'}); seedBuilds(); };
  es.onmessage=e=>{ try{ handleNetMessage(JSON.parse(e.data)); }catch(err){} };
  es.onerror=()=>{
    errors++;
    // Static-only host (no room API): give up on SSE, same-device tabs only.
    if(!opened&&errors>=3){ es.close(); setupBroadcast();
      toast('⚠️ 連不上連線伺服器，先用同裝置分頁模式',3600); }
  };
  addEventListener('beforeunload',()=>{
    try{ navigator.sendBeacon(netBase()+'/state',
      new Blob([JSON.stringify({from:myId,name:S.name,type:'leave'})],{type:'application/json'})); }catch(e){}
  });
}

// ---------- day/night ----------
const skyStops=[
  {h:0, top:0x0a1830,mid:0x16294d,bot:0x2a3a5e,sun:0,fog:0x16233c,hemi:.28},
  {h:5.5,top:0x2a4a7d,mid:0x7d9cc4,bot:0xffb37a,sun:.7,fog:0xc4b49a,hemi:.55},
  {h:8, top:0x3d7dc4,mid:0xa8d4f0,bot:0xffe0b8,sun:2.4,fog:0xbfd9ea,hemi:.85},
  {h:16.5,top:0x3a76b8,mid:0xa5cfee,bot:0xffe3ba,sun:2.2,fog:0xbcd6e8,hemi:.82},
  {h:18.8,top:0x35477d,mid:0xc47a6b,bot:0xff9a56,sun:.8,fog:0xd9a37e,hemi:.5},
  {h:20.5,top:0x0d1c38,mid:0x1d3157,bot:0x3a3f63,sun:0,fog:0x1a2742,hemi:.3},
  {h:24, top:0x0a1830,mid:0x16294d,bot:0x2a3a5e,sun:0,fog:0x16233c,hemi:.28},
].map(s=>({...s,top:new THREE.Color(s.top),mid:new THREE.Color(s.mid),bot:new THREE.Color(s.bot),fog:new THREE.Color(s.fog)}));
function applySky(){
  const t=S.time;
  let a=skyStops[0],b=skyStops[skyStops.length-1];
  for(let i=0;i<skyStops.length-1;i++) if(t>=skyStops[i].h&&t<=skyStops[i+1].h){a=skyStops[i];b=skyStops[i+1];break;}
  const f=(t-a.h)/Math.max(.001,b.h-a.h);
  skyMat.uniforms.top.value.copy(a.top).lerp(b.top,f);
  skyMat.uniforms.mid.value.copy(a.mid).lerp(b.mid,f);
  skyMat.uniforms.bot.value.copy(a.bot).lerp(b.bot,f);
  scene.fog.color.copy(a.fog).lerp(b.fog,f);
  const sunI=THREE.MathUtils.lerp(a.sun,b.sun,f);
  sun.intensity=sunI; hemi.intensity=THREE.MathUtils.lerp(a.hemi,b.hemi,f);
  const ang=(t-6)/12*Math.PI; // sunrise 6h, sunset 18h
  const sp=new THREE.Vector3(Math.cos(ang)*160,Math.sin(ang)*150+8,60);
  sun.position.copy(player.position).add(sp); sun.target.position.copy(player.position);
  sunDisc.position.copy(camera.position).add(sp.clone().normalize().multiplyScalar(380));
  sunDisc.lookAt(camera.position); sunDisc.material.opacity=clamp(Math.sin(ang)*1.6,0,.95);
  moonLight.intensity=t<5.5||t>19.5?.5:0;
  moonLight.position.copy(player.position).add(new THREE.Vector3(-60,110,-40));
  stars.material.opacity=clamp(1-sunI,0,.95);
  const night=sunI<.45;
  vehicles.forEach(v=>v.group.userData.head.intensity=night&&S.vehicle===v?260:0);
  fireLight.intensity=night?22:13;
  const hh=Math.floor(t), mm=Math.floor((t-hh)*60);
  $('clock').textContent=`${night?'🌙':'☀️'} 第 ${S.day} 天 ${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
}

// ---------- minimap ----------
function drawMinimap(){
  const c=$('minimap'),x=c.getContext('2d'),W=c.width,C=W/2,scale=C/115;
  x.clearRect(0,0,W,W);
  x.fillStyle='rgba(46,110,60,.85)'; x.beginPath(); x.arc(C,C,C-2,0,6.29); x.fill();
  x.strokeStyle='rgba(70,70,78,.9)'; x.lineWidth=4; x.beginPath();
  roadPts.forEach((p,i)=>{ const px=C+p.x*scale,py=C+p.z*scale; i?x.lineTo(px,py):x.moveTo(px,py); });
  x.closePath(); x.stroke();
  x.fillStyle='#3d8fc4'; x.beginPath(); x.arc(C+LAKE.x*scale,C+LAKE.z*scale,LAKE.r*scale,0,6.29); x.fill();
  x.fillStyle='#ffb03a'; x.beginPath(); x.arc(C+campfirePos.x*scale,C+campfirePos.z*scale,3.4,0,6.29); x.fill();
  vehicles.forEach(v=>{ x.fillStyle='#ff5f6d'; x.fillRect(C+v.group.position.x*scale-3,C+v.group.position.z*scale-3,6,6); });
  if(S.partnerAI&&partner.visible){ x.fillStyle='#ff9ec7'; x.beginPath(); x.arc(C+partner.position.x*scale,C+partner.position.z*scale,3.6,0,6.29); x.fill(); }
  x.fillStyle='#5ff2c0';
  remotes.forEach(av=>{ x.beginPath(); x.arc(C+av.position.x*scale,C+av.position.z*scale,3.6,0,6.29); x.fill(); });
  const px=C+player.position.x*scale,py=C+player.position.z*scale;
  x.save(); x.translate(px,py); x.rotate(Math.atan2(Math.sin(player.rotation.y),Math.cos(player.rotation.y))+Math.PI);
  x.fillStyle='#ffd98a'; x.beginPath(); x.moveTo(0,-6); x.lineTo(4.4,5); x.lineTo(-4.4,5); x.closePath(); x.fill(); x.restore();
}

// ---------- main loop ----------
const clock=new THREE.Clock();
let saveTimer=0, partnerState={timer:0,tx:3,tz:4,mode:'follow'};
function update(dt){
  const t=clock.elapsedTime;
  // time: full day = 8 real minutes
  S.time+=dt*(24/480);
  if(S.time>=24){ S.time-=24; S.day++; toast(`🌅 第 ${S.day} 天，新的開始`); save(); }
  // survival
  S.hunger=clamp(S.hunger-dt*.22,0,100);
  if(S.hunger<=0) S.hp=clamp(S.hp-dt*1.1,0,100);
  else if(S.hunger>55) S.hp=clamp(S.hp+dt*.55,0,100);
  if(S.hp<=0){ S.hp=55; S.hunger=55; player.position.set(0,0,2); S.vehicle=null; player.visible=true;
    toast('😵 你昏倒了，夥伴把你拖回營火旁…'); }
  shootCooldown=Math.max(0,shootCooldown-dt);

  // ---- movement input ----
  let ix=0,iz=0;
  if(keys['w']||keys['arrowup']) iz-=1;
  if(keys['s']||keys['arrowdown']) iz+=1;
  if(keys['a']||keys['arrowleft']) ix-=1;
  if(keys['d']||keys['arrowright']) ix+=1;
  if(joy.active){ ix+=joy.x; iz+=joy.y; }
  const inputLen=Math.min(1,Math.hypot(ix,iz));
  let playerSpeed=0;

  if(S.vehicle){
    const v=S.vehicle, g=v.group;
    const throttle=-iz, steerIn=-ix;
    v.speed+=throttle*v.accel*dt;
    v.speed-=v.speed*(throttle===0?.9:.22)*dt;               // drag / engine brake
    if(keys[' ']) v.speed-=v.speed*3.2*dt;                    // hand brake
    v.speed=clamp(v.speed,-v.maxSpeed*.38,v.maxSpeed);
    v.steer=THREE.MathUtils.lerp(v.steer,steerIn,.12);
    const turnRate=(v.kind==='moto'?.95:.72)*clamp(Math.abs(v.speed)/7,0,1)*Math.sign(v.speed||1);
    g.rotation.y+=v.steer*turnRate*dt;
    if(v.kind==='moto') g.rotation.z=THREE.MathUtils.lerp(g.rotation.z,-v.steer*clamp(Math.abs(v.speed)/26,0,1)*.42,.1);
    g.position.x+=Math.sin(g.rotation.y)*v.speed*dt;
    g.position.z+=Math.cos(g.rotation.y)*v.speed*dt;
    const dC=Math.hypot(g.position.x,g.position.z);
    if(dC>WORLD_R){ g.position.multiplyScalar(WORLD_R/dC); v.speed*=.4; }
    g.position.y=groundH(g.position.x,g.position.z)+(v.kind==='car'?.02:0);
    // pitch on slopes
    const ahead=groundH(g.position.x+Math.sin(g.rotation.y)*2,g.position.z+Math.cos(g.rotation.y)*2);
    g.rotation.x=THREE.MathUtils.lerp(g.rotation.x,clamp((g.position.y-ahead)*.22,-.3,.3),.1);
    g.userData.wheels.forEach((w,i)=>{ w.rotation.x+=v.speed*dt/(v.kind==='car'?.38:.36);
      if(v.kind==='car'&&i<2) w.rotation.y=v.steer*.42; });
    player.position.copy(g.position); player.rotation.y=g.rotation.y;
    playerSpeed=Math.abs(v.speed);
    $('speedo').classList.remove('hidden');
    $('speedo').textContent=Math.round(Math.abs(v.speed)*3.6)+' km/h';
    camYaw=THREE.MathUtils.lerp(camYaw,g.rotation.y+Math.PI,1-Math.pow(.12,dt)); // chase cam settles behind
  } else {
    $('speedo').classList.add('hidden');
    if(inputLen>.08&&!S.fishing){
      const run=keys['shift']?1.65:1;
      const speed=4.6*run*inputLen;
      const moveAng=Math.atan2(ix,-iz)+camYaw+Math.PI;
      // move relative to camera
      const fwd=new THREE.Vector3(-Math.sin(camYaw),0,-Math.cos(camYaw));
      const right=new THREE.Vector3(-fwd.z,0,fwd.x);
      const mv=fwd.multiplyScalar(-iz).add(right.multiplyScalar(ix));
      if(mv.lengthSq()>0){ mv.normalize();
        player.position.addScaledVector(mv,speed*dt);
        const targetRot=Math.atan2(mv.x,mv.z);
        let dr=targetRot-player.rotation.y;
        while(dr>Math.PI)dr-=Math.PI*2; while(dr<-Math.PI)dr+=Math.PI*2;
        player.rotation.y+=dr*Math.min(1,dt*11);
        playerSpeed=speed;
      }
    }
    const dC=Math.hypot(player.position.x,player.position.z);
    if(dC>WORLD_R) player.position.multiplyScalar(WORLD_R/dC);
    // wading slows you
    player.position.y=groundH(player.position.x,player.position.z);
  }
  animatePerson(player,playerSpeed,dt,performance.now()<aimingUntil);

  // ---- partner AI ----
  partner.visible=S.partnerAI;
  if(partner.visible&&S.vehicle){
    // partner rides along: car passenger seat / motorcycle pillion
    const v=S.vehicle,g=v.group;
    const side=new THREE.Vector3(v.kind==='car'?.48:0,0,v.kind==='car'?.1:-.72)
      .applyAxisAngle(new THREE.Vector3(0,1,0),g.rotation.y);
    partner.position.copy(g.position).add(side);
    partner.position.y=g.position.y+(v.kind==='car'?-.28:.62);
    partner.rotation.y=g.rotation.y;
    partner.userData.legL.rotation.x=-1.25; partner.userData.legR.rotation.x=-1.25;
    partner.userData.armL.rotation.x=-.5; partner.userData.armR.rotation.x=-.5;
  } else if(partner.visible){
    partnerState.timer-=dt;
    const dP=dist2D(partner.position,player.position);
    if(partnerState.timer<=0){ partnerState.timer=rand(3,7);
      partnerState.mode=Math.random()<.62?'follow':'wander'; }
    let tx,tz,sp=3.4;
    if(partnerState.mode==='follow'||dP>16){ tx=player.position.x+2.1; tz=player.position.z+1.4; sp=dP>9?6.4:3.6; }
    else { if(!partnerState.wx||dist2D(partner.position,{x:partnerState.wx,z:partnerState.wz})<1.4){
        partnerState.wx=clamp(player.position.x+rand(-14,14),-95,95);
        partnerState.wz=clamp(player.position.z+rand(-14,14),-95,95); }
      tx=partnerState.wx; tz=partnerState.wz; }
    const dx=tx-partner.position.x,dz=tz-partner.position.z,dd=Math.hypot(dx,dz);
    let pSpeed=0;
    if(dd>1.5){ partner.position.x+=dx/dd*sp*dt; partner.position.z+=dz/dd*sp*dt;
      partner.rotation.y=Math.atan2(dx,dz); pSpeed=sp; }
    partner.position.y=groundH(partner.position.x,partner.position.z);
    animatePerson(partner,pSpeed,dt,false);
  }
  remotes.forEach(av=>{ // smooth toward last synced position (~8Hz updates)
    av.position.lerp(av.userData.target,1-Math.pow(.001,dt));
    animatePerson(av,av.userData.netSpeed||0,dt,false); });

  // ---- animals ----
  for(const a of animals){
    if(a.hp<=0) continue;
    a.timer-=dt;
    const dP=dist2D(a.group.position,player.position);
    if(a.state!=='flee'&&dP<(a.kind==='deer'?11:7)){ a.state='flee'; a.timer=rand(1.6,2.8);
      a.dir=Math.atan2(a.group.position.x-player.position.x,a.group.position.z-player.position.z)+rand(-.5,.5); }
    if(a.timer<=0){ a.state=Math.random()<.55?'graze':'walk'; a.timer=rand(2.5,6); a.dir=rand(0,6.28); }
    const targetSpeed=a.state==='flee'?(a.kind==='deer'?8.6:6.8):a.state==='walk'?1.5:0;
    a.speed=THREE.MathUtils.lerp(a.speed,targetSpeed,dt*2.2);
    if(a.speed>.05){
      a.group.position.x+=Math.sin(a.dir)*a.speed*dt;
      a.group.position.z+=Math.cos(a.dir)*a.speed*dt;
      const dC=Math.hypot(a.group.position.x,a.group.position.z);
      if(dC>100){ a.dir+=Math.PI; a.group.position.multiplyScalar(100/dC); }
      if(Math.hypot(a.group.position.x-LAKE.x,a.group.position.z-LAKE.z)<LAKE.r-2) a.dir+=dt*2.4;
      a.group.rotation.y=a.dir;
    }
    a.phase+=dt*(2+a.speed*1.6);
    a.group.position.y=groundH(a.group.position.x,a.group.position.z)
      +(a.kind==='rabbit'?Math.abs(Math.sin(a.phase*1.7))*.16*clamp(a.speed/3,0,1):0);
    a.legs.forEach((leg,i)=>leg.rotation.x=Math.sin(a.phase+(i%2?Math.PI:0)+(i>1?Math.PI:0))*clamp(a.speed/6,0,1)*.8);
    if(a.state==='graze'&&a.kind==='deer') a.group.rotation.x=Math.sin(t*.7+a.phase)*.05+.06;
    else a.group.rotation.x=0;
  }

  // ---- projectiles ----
  for(let i=projectiles.length-1;i>=0;i--){ const p=projectiles[i];
    p.life-=dt; p.vel.y-=3.5*dt; p.mesh.position.addScaledVector(p.vel,dt);
    if(p.life<=0||p.mesh.position.y<groundH(p.mesh.position.x,p.mesh.position.z)){
      scene.remove(p.mesh); projectiles.splice(i,1); } }

  // ---- fishing ----
  if(S.fishing){
    fishT+=fishDir*dt*.85;
    if(fishT>1){fishT=1;fishDir=-1;} if(fishT<0){fishT=0;fishDir=1;}
    $('fishMarker').style.left=`calc(${(fishT*100).toFixed(1)}% - 3px)`;
  }

  // ---- build ghost follows in front of player ----
  if(S.buildMode&&ghost){
    const fwd=new THREE.Vector3(Math.sin(player.rotation.y),0,Math.cos(player.rotation.y));
    const gx=Math.round((player.position.x+fwd.x*4.6)/1.5)*1.5;
    const gz=Math.round((player.position.z+fwd.z*4.6)/1.5)*1.5;
    ghost.position.set(gx,groundH(gx,gz)+(S.buildSel==='roof'?2.55:0),gz);
    ghost.rotation.y=S.buildRot;
    const ok=canAfford(BUILD_DEFS[S.buildSel].cost);
    ghost.traverse(o=>{ if(o.isMesh) o.material.color.set(ok?0x7dffb0:0xff7d7d); });
  }

  // ---- prompt ----
  const it=S.started?nearestInteract():null;
  const pr=$('prompt');
  if(it&&!S.fishing){ pr.textContent=it.label; pr.classList.remove('hidden'); }
  else pr.classList.add('hidden');

  // ---- ambient animation ----
  flames.forEach((f,i)=>{ const s=1+Math.sin(t*11+i*2.1)*.16; f.scale.set(s,1+Math.sin(t*13+i)*.22,s); f.rotation.y=t*(1.4+i*.5); });
  fireLight.intensity=(sun.intensity<.45?22:13)+Math.sin(t*12)*2.4;
  water.position.y=.12+Math.sin(t*.8)*.03;
  clouds.forEach((c,i)=>{ c.position.x+=dt*(.7+i%3*.25); if(c.position.x>210)c.position.x=-210; });

  // ---- camera ----
  const focus=S.vehicle?S.vehicle.group.position:player.position;
  const camTarget=new THREE.Vector3(focus.x,focus.y+1.9,focus.z);
  const dist=S.vehicle?camDist+3.5:camDist;
  const desired=new THREE.Vector3(
    focus.x+Math.sin(camYaw)*Math.cos(camPitch)*dist,
    focus.y+1.9+Math.sin(camPitch)*dist,
    focus.z+Math.cos(camYaw)*Math.cos(camPitch)*dist);
  desired.y=Math.max(desired.y,groundH(desired.x,desired.z)+.7);
  camera.position.lerp(desired,1-Math.pow(.0001,dt));
  camera.lookAt(camTarget);

  applySky();
  if(S.started&&(t*10|0)!==((t-dt)*10|0)){ refreshHUD(); drawMinimap(); }

  // ---- net sync ~8Hz ----
  if(S.started&&performance.now()-lastNetSend>125){
    lastNetSend=performance.now();
    netSend({type:'state',x:+player.position.x.toFixed(2),y:+player.position.y.toFixed(2),
      z:+player.position.z.toFixed(2),rot:+player.rotation.y.toFixed(3),speed:+playerSpeed.toFixed(2),
      veh:S.vehicle?S.vehicle.kind:null});
  }
  saveTimer+=dt; if(saveTimer>9){ saveTimer=0; if(S.started) save(); }
}
function loop(){
  requestAnimationFrame(loop);
  const dt=Math.min(clock.getDelta(),.05);
  if(S.started) update(dt);
  else { // menu orbit
    const t=performance.now()*.00006;
    camera.position.set(Math.sin(t)*34,13,Math.cos(t)*34);
    camera.lookAt(0,2,0); applySky();
    flames.forEach((f,i)=>{ f.scale.y=1+Math.sin(performance.now()*.012+i)*.2; });
  }
  renderer.render(scene,camera);
}
addEventListener('resize',()=>{
  camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
});


// ---------- account + cloud save ----------
// Guest play always works (local save only). Logged in: progress mirrors
// to the account on this game's own server, so updating the app, going
// offline, logging out or switching devices never loses the save.
const canCloud = () => !!serverOrigin() || /^https?:$/.test(location.protocol);
const apiUrl = (path) => `${serverOrigin()}${path}`;
function setSaveLabel(text){ const el=$('saveLabel'); if(el) el.textContent=text; }
function setAccountMsg(text, isErr=false){
  const el=$('accountMsg'); if(!el) return;
  el.textContent=text; el.classList.toggle('err',isErr);
}
function updateAccountUI(){
  const status=$('accountStatus'), form=$('accountForm'), out=$('logoutBtn');
  if(!status) return;
  if(auth){
    status.textContent=`☁️ 已登入：${auth.user?.displayName||auth.user?.username||''}（進度自動存雲端）`;
    form.classList.add('hidden'); out.classList.remove('hidden');
    setSaveLabel(cloudDirty?'☁️ 雲端存檔待上傳…':'☁️ 雲端存檔已同步');
  } else {
    status.textContent='☁️ 登入帳號，進度存雲端：換手機、更新 App、下線都不會消失。';
    form.classList.remove('hidden'); out.classList.add('hidden');
    setSaveLabel('💾 訪客模式（只存這台裝置）');
  }
}
async function authFetch(path, options={}){
  const res = await fetch(apiUrl(path), { ...options,
    headers:{ 'Content-Type':'application/json',
      ...(auth?{Authorization:`Bearer ${auth.token}`}:{}), ...(options.headers||{}) } });
  const data = await res.json().catch(()=>({}));
  return { res, data };
}
function scheduleCloudSave(urgent=false){
  if(!auth || !canCloud()) return;
  clearTimeout(cloudTimer);
  const wait = urgent ? 400 : Math.max(2500, 15000-(Date.now()-lastCloudUpload));
  cloudTimer = setTimeout(()=>uploadCloud(), wait);
}
async function uploadCloud(keepalive=false){
  if(!auth || !canCloud() || cloudSyncing) return false;
  cloudSyncing = true;
  try{
    const obj = collectSave();
    writeLocal(obj);
    const { res, data } = await authFetch('/api/save', {
      method:'PUT', body:JSON.stringify({ save:obj }), keepalive });
    if(res.status===401){ onAuthExpired(); return false; }
    if(!res.ok) throw new Error(data.error||res.status);
    lastCloudUpload = Date.now();
    if(data.conflict && data.save){
      // Another device saved something newer: merge (never lose either
      // side's house/inventory), apply, then upload the merged save.
      const merged = mergeSaves(obj, data.save);
      merged.updatedAt = Date.now();
      applySaveData(merged);
      cloudDirty = true;
      cloudSyncing = false;
      return uploadCloud(keepalive);
    }
    cloudDirty = false;
    setSaveLabel('☁️ 雲端存檔已同步');
    updateAccountUI();
    return true;
  }catch(e){
    cloudDirty = true; // stays on device; retried when back online
    setSaveLabel('☁️ 離線中：進度先存本機，連上自動上傳');
    return false;
  } finally { cloudSyncing = false; }
}
async function syncCloudOnLogin(){
  if(!auth || !canCloud()) return;
  try{
    const { res, data } = await authFetch('/api/save');
    if(res.status===401){ onAuthExpired(); return; }
    if(!res.ok) throw new Error(data.error||res.status);
    const cloud = data.save;
    if(!cloud){
      cloudDirty = true;
      await uploadCloud(); // first login: this device's progress becomes the cloud save
      setAccountMsg('☁️ 已把這台裝置的進度存上雲端');
      return;
    }
    const local = localSave;
    if(!local || (cloud.updatedAt||0) > (local.updatedAt||0)){
      const merged = mergeSaves(local, cloud);
      applySaveData(merged);
      if(JSON.stringify(merged.builds)!==JSON.stringify(cloud.builds)
        || JSON.stringify(merged.inv)!==JSON.stringify(cloud.inv)){
        cloudDirty = true; await uploadCloud();
      } else { cloudDirty=false; }
      setAccountMsg('☁️ 已載入雲端進度');
    } else if((local.updatedAt||0) > (cloud.updatedAt||0)){
      cloudDirty = true;
      await uploadCloud();
      setAccountMsg('☁️ 已把本機較新的進度上傳雲端');
    } else {
      setAccountMsg('☁️ 雲端進度已同步');
    }
    updateAccountUI();
  }catch(e){
    setAccountMsg('⚠️ 連不上伺服器，先用本機進度玩，連上會自動同步', true);
  }
}
function onAuthExpired(){
  auth = null;
  try{ localStorage.removeItem(AUTH_KEY); }catch(e){}
  updateAccountUI();
  setAccountMsg('登入已過期，請重新登入（本機進度還在，不會消失）', true);
}
async function doAuth(kind){
  const username=$('accountUser').value.trim();
  const password=$('accountPass').value;
  if(!canCloud()){ setAccountMsg('⚠️ 目前連不到伺服器，請用線上版/App 登入', true); return; }
  if(username.length<3){ setAccountMsg('帳號至少 3 個字', true); return; }
  if(password.length<6){ setAccountMsg('密碼至少 6 個字', true); return; }
  $('loginBtn').disabled = $('registerBtn').disabled = true;
  setAccountMsg(kind==='register'?'註冊中…（伺服器喚醒可能要等一下）':'登入中…（伺服器喚醒可能要等一下）');
  try{
    const { res, data } = await authFetch(`/api/auth/${kind}`, {
      method:'POST',
      body:JSON.stringify({ username, password,
        displayName:$('playerName').value.trim()||username }) });
    if(!res.ok) throw new Error(data.error||'登入失敗');
    auth = { token:data.token, user:data.user };
    try{ localStorage.setItem(AUTH_KEY, JSON.stringify(auth)); }catch(e){}
    $('accountPass').value='';
    if(data.user?.displayName) $('playerName').value=data.user.displayName;
    updateAccountUI();
    setAccountMsg(kind==='register'?'🎉 註冊成功，進度開始存雲端':'🎉 登入成功');
    await syncCloudOnLogin();
  }catch(e){
    setAccountMsg('⚠️ '+(e.message||'連不上伺服器，請稍後再試'), true);
  } finally {
    $('loginBtn').disabled = $('registerBtn').disabled = false;
  }
}
$('loginBtn').onclick=()=>doAuth('login');
$('registerBtn').onclick=()=>doAuth('register');
$('accountPass').addEventListener('keydown',e=>{ if(e.key==='Enter') doAuth('login'); });
$('logoutBtn').onclick=async()=>{
  await uploadCloud(); // flush first: logout never loses progress
  try{ await authFetch('/api/auth/logout',{method:'POST',body:'{}'}); }catch(e){}
  auth = null;
  try{ localStorage.removeItem(AUTH_KEY); }catch(e){}
  // Local save intentionally kept: guest play continues from same progress.
  updateAccountUI();
  setAccountMsg('已登出。進度在雲端和本機都還在，重新登入就會同步回來。');
};
// Flush + retry hooks: closing/backgrounding/offline never loses progress.
addEventListener('pagehide',()=>{ if(cloudDirty) uploadCloud(true); });
addEventListener('beforeunload',()=>{ if(S.started){ writeLocal(collectSave()); cloudDirty=true; uploadCloud(true); } });
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden' && cloudDirty) uploadCloud(true);
});
addEventListener('online',()=>{ if(cloudDirty) uploadCloud(); });
setInterval(()=>{ if(auth && cloudDirty && !cloudSyncing) uploadCloud(); }, 20000);
if(localSave?.name) $('playerName').value = localSave.name;
if(localSave?.room) $('roomCode').value = localSave.room;
updateAccountUI();
if(auth) syncCloudOnLogin();

// ---------- start ----------
$('startBtn').onclick=()=>{
  S.name=$('playerName').value.trim()||'云卿';
  S.room=($('roomCode').value.trim()||'HOME417').toUpperCase();
  S.partnerAI=$('partnerToggle').checked;
  save(true);
  partner.visible=S.partnerAI;
  player.add(nameSprite(S.name));
  $('roomLabel').textContent=`🏠 房間 ${S.room}（兩人輸入同代碼一起玩）`;
  $('startScreen').classList.add('hidden');
  $('hud').classList.remove('hidden');
  S.started=true;
  setupNet(); refreshHUD(); drawMinimap();
  camYaw=player.rotation.y+Math.PI;
  toast(`🌅 歡迎來到曙光家園，${S.name}！先砍樹蓋間小屋，或去湖邊釣魚`,4200);
  beep(660,.15,'triangle',.07); setTimeout(()=>beep(880,.18,'triangle',.07),160);
};
window.__dawnHome={S,player,partner,vehicles,animals,placed,interact,shoot,eat,toggleBuild,placePiece};
refreshHUD();
loop();
