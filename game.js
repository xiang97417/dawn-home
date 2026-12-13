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
const WORLD_R = 520; // 1.8.0: radius ~2x (area ~4x) — old coords/saves unchanged, new outer ring
const LAKE = {x:42,z:30,r:21};
const POND = {x:-168,z:128,r:24}; // 第二個湖（西邊）
const SEA = {x:218,z:52,r:62}; // 東邊海灣：大遊艇出海
const DOCK_POS={x:166,z:52}; // 海灣碼頭
const RUNWAY={x:-30,z:216,len:150,wid:14,ang:0}; // 南邊小機場跑道（東西向）
const HANGAR_POS={x:-86,z:196};
const ZONES = [
  {id:'home',  name:'🏠 湖邊家園', x:0,    z:0,    r:58,  color:'rgba(124,180,90,.55)'},
  {id:'lake',  name:'🎣 明鏡湖',   x:42,   z:30,   r:34,  color:'rgba(61,143,196,.55)'},
  {id:'forest',name:'🌲 霧松森林', x:-150, z:-46,  r:74,  color:'rgba(38,96,52,.62)'},
  {id:'flower',name:'🌸 花海草原', x:158,  z:-96,  r:70,  color:'rgba(232,140,180,.42)'},
  {id:'hills', name:'⛰️ 曙光丘陵', x:-52,  z:-182, r:78,  color:'rgba(150,140,120,.55)'},
  {id:'town',  name:'🏘️ 小鎮遺跡', x:152,  z:142,  r:62,  color:'rgba(190,160,110,.55)'},
  {id:'pond',  name:'🦆 蘆葦湖',   x:-168, z:128,  r:58,  color:'rgba(80,160,190,.5)'},
  {id:'meadow',name:'🌾 南邊牧場', x:-38,  z:168,  r:66,  color:'rgba(190,200,110,.45)'},
  {id:'sea',   name:'⛵ 曙光海灣', x:218,  z:52,   r:62,  color:'rgba(40,120,190,.55)'},
  {id:'airport',name:'🛩️ 小機場',  x:-30,  z:210,  r:52,  color:'rgba(160,170,190,.45)'},
  // ---- 1.8.0 outer ring (new land beyond the old rim) ----
  {id:'snow',  name:'🏔️ 雪峰山',   x:-336, z:-268, r:96,  color:'rgba(235,242,250,.72)'},
  {id:'desert',name:'🏜️ 沙漠綠洲', x:338,  z:-298, r:92,  color:'rgba(232,196,120,.62)'},
  {id:'onsen', name:'♨️ 溫泉谷',   x:72,   z:-428, r:82,  color:'rgba(140,220,205,.5)'},
  {id:'bamboo',name:'🎋 竹林溪谷', x:-398, z:150,  r:88,  color:'rgba(70,170,110,.55)'},
  {id:'port',  name:'⚓ 漁村港口', x:428,  z:176,  r:88,  color:'rgba(90,160,210,.5)'},
  {id:'maple', name:'🍁 楓葉谷',   x:306,  z:372,  r:90,  color:'rgba(232,130,80,.52)'},
  {id:'ruins', name:'🏛️ 古城遺跡', x:-286, z:392,  r:92,  color:'rgba(196,178,140,.58)'},
  {id:'prairie',name:'🦬 大草原',  x:36,   z:448,  r:86,  color:'rgba(190,205,105,.5)'},
];
const BENCHES = [{x:7.5,z:9.5,name:'家園工作台'},{x:146,z:136,name:'小鎮工作台'},{x:420,z:168,name:'漁村工作台'},{x:-278,z:384,name:'古城工作台'}];
const SAVE_KEY = 'dawn-home-save-v1'; // key kept across versions: updates never wipe it
const SAVE_VERSION = 7;
const AUTH_KEY = 'dawn-home-auth-v1';
// __PURE_BUILD_START__ (no DOM/THREE: extracted by tests/build-demolish.test.mjs)
// 1.9.4: every placed piece gets a stable id + owner, demolished ids are
// kept as tombstones so save-merge / co-op re-seed can never resurrect them.
const BUILD_ID_RE=/^[A-Za-z0-9_-]{4,48}$/;
function cleanBuildIds(raw){
  const out=[]; const seen=new Set();
  for(const id of Array.isArray(raw)?raw:[]){
    const v=String(id||'');
    if(!BUILD_ID_RE.test(v)||seen.has(v)) continue;
    seen.add(v); out.push(v); if(out.length>=500) break;
  }
  return out;
}
function buildIdFor(type,x,z,rot){ // deterministic id for pre-1.9.4 pieces
  const enc=v=>String(Math.round(v*100)).replace('-','m');
  return `b_${type}_${enc(x)}_${enc(z)}_${enc(rot||0)}`.slice(0,48);
}
function newBuildId(){
  return 'b_'+Date.now().toString(36)+Math.random().toString(36).slice(2,9);
}
// Demolish refund: half the materials back, rounded up (never zero).
function demolishRefund(cost){
  const out={};
  for(const [k,v] of Object.entries(cost||{})) out[k]=Math.max(1,Math.ceil(v/2));
  return out;
}
// Own pieces and legacy/shared pieces (no owner) can be demolished;
// a partner's named pieces cannot.
function canDemolishPiece(owner,myName){ return !owner||owner===myName; }
// __PURE_BUILD_END__


// __PURE_ROAD_START__ (no DOM/THREE: extracted by tests/roads.test.mjs)
// 2.0.0 roads: centreline paths are smoothed (Catmull-Rom), resampled at a
// fixed step, given a smoothed bed profile, and built as terrain-conforming
// ribbons (every cross-section vertex samples the ground). The old flat
// boxes sat at midpoint height, so on any slope they floated or sank.
function roadSamplePath(points,{closed=false,step=3,smooth=true}={}){
  const pts=points.map(p=>({x:p[0],z:p[1]}));
  let dense=[];
  if(smooth&&pts.length>2){
    const at=i=>closed?pts[(i%pts.length+pts.length)%pts.length]
      :pts[Math.max(0,Math.min(pts.length-1,i))];
    const spans=closed?pts.length:pts.length-1;
    for(let i=0;i<spans;i++){
      const p0=at(i-1),p1=at(i),p2=at(i+1),p3=at(i+2);
      const n=Math.max(4,Math.ceil(Math.hypot(p2.x-p1.x,p2.z-p1.z)/1.2));
      for(let j=0;j<n;j++){ const t=j/n,t2=t*t,t3=t2*t;
        dense.push({x:.5*((2*p1.x)+(-p0.x+p2.x)*t+(2*p0.x-5*p1.x+4*p2.x-p3.x)*t2
                        +(-p0.x+3*p1.x-3*p2.x+p3.x)*t3),
                    z:.5*((2*p1.z)+(-p0.z+p2.z)*t+(2*p0.z-5*p1.z+4*p2.z-p3.z)*t2
                        +(-p0.z+3*p1.z-3*p2.z+p3.z)*t3)}); }
    }
    if(!closed) dense.push({...pts[pts.length-1]});
  } else dense=pts.slice();
  const out=[{...dense[0],s:0}]; let acc=0,next=step;
  const segCount=closed?dense.length:dense.length-1;
  for(let i=0;i<segCount;i++){
    const a=dense[i],b=dense[(i+1)%dense.length];
    const len=Math.hypot(b.x-a.x,b.z-a.z); if(len<1e-6) continue;
    while(next<=acc+len){ const t=(next-acc)/len;
      out.push({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,s:next}); next+=step; }
    acc+=len;
  }
  if(!closed){ const last=dense[dense.length-1];
    if(Math.hypot(last.x-out[out.length-1].x,last.z-out[out.length-1].z)>.4)
      out.push({...last,s:acc}); }
  out.totalLength=acc;
  return out;
}
// Smoothed bed profile: moving-average passes over the raw terrain height,
// deviation capped so the road cuts/fills like a real graded bed instead of
// copying every bump (or floating metres above a dip).
function roadProfileHeights(samples,heightFn,{closed=false,window=4,passes=3,maxDev=1.8}={}){
  const raw=samples.map(p=>heightFn(p.x,p.z));
  let h=raw.slice();
  for(let pass=0;pass<passes;pass++){
    const src=h.slice();
    h=src.map((_,i)=>{ let sum=0,n=0;
      for(let k=-window;k<=window;k++){ const j=i+k;
        if(closed){ sum+=src[(j%src.length+src.length)%src.length]; n++; }
        else if(j>=0&&j<src.length){ sum+=src[j]; n++; } }
      return sum/n; });
  }
  return h.map((v,i)=>Math.max(raw[i]-maxDev,Math.min(raw[i]+maxDev,v)));
}
// Limit longitudinal grade so the bed never steps/cliffs between samples
// (steep hills, causeway edges): forward+backward relaxation passes.
function roadGradeLimit(samples,beds,{closed=false,maxGrade=.17}={}){
  const h=beds.slice(),n=h.length;
  const dist=(i,j)=>Math.hypot(samples[j].x-samples[i].x,samples[j].z-samples[i].z)||3;
  for(let pass=0;pass<3;pass++){
    for(let i=1;i<n;i++){ const lim=maxGrade*dist(i-1,i);
      h[i]=Math.max(h[i-1]-lim,Math.min(h[i-1]+lim,h[i])); }
    for(let i=n-2;i>=0;i--){ const lim=maxGrade*dist(i,i+1);
      h[i]=Math.max(h[i+1]-lim,Math.min(h[i+1]+lim,h[i])); }
    if(closed&&n>2){ const lim=maxGrade*dist(n-1,0);
      h[0]=Math.max(h[n-1]-lim,Math.min(h[n-1]+lim,h[0])); }
  }
  return h;
}
function roadTangent(samples,i,closed){
  const n=samples.length;
  const a=samples[closed?(i-1+n)%n:Math.max(0,i-1)];
  const b=samples[closed?(i+1)%n:Math.min(n-1,i+1)];
  const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)||1;
  return {tx:dx/len,tz:dz/len,nx:dz/len,nz:-dx/len};
}
// Terrain-conforming ribbon. cross = normalised offsets in [-.5,.5];
// every vertex y = max(longitudinally-smoothed profile, ground+minLift)
// so the surface never sinks under the terrain it crosses.
function roadRibbonData(samples,width,heightFn,{closed=false,lift=.1,crown=.04,
    cross=[-.5,-.25,0,.25,.5],crossColors=null,centerOffset=0,minLift=.05,
    uScale=1/6,vScale=1/6,smoothWindow=2}={}){
  const n=samples.length, rows=n+(closed?1:0), cols=cross.length;
  const positions=[],uvs=[],colors=[],indices=[],rawY=[],groundY=[];
  for(let r=0;r<rows;r++){
    const i=r%n, sm=samples[i], tg=roadTangent(samples,i,closed);
    const sDist=r<n?sm.s:(samples.totalLength||sm.s);
    for(let c=0;c<cols;c++){
      const off=centerOffset+cross[c]*width;
      const x=sm.x+tg.nx*off, z=sm.z+tg.nz*off, g=heightFn(x,z);
      const crownY=crown*(1-Math.pow(cross[c]*2,2));
      positions.push(x,0,z); groundY.push(g); rawY.push(g+lift+crownY);
      uvs.push((cross[c]+.5)*width*uScale,sDist*vScale);
      const cc=crossColors?crossColors[c]:1; colors.push(cc,cc,cc);
    }
  }
  for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
    let sum=0,cnt=0;
    for(let k=-smoothWindow;k<=smoothWindow;k++){
      let rr=r+k;
      if(closed) rr=((rr%n)+n)%n;
      else if(rr<0||rr>=rows) continue;
      sum+=rawY[rr*cols+c]; cnt++;
    }
    const idx=r*cols+c;
    positions[idx*3+1]=Math.max(Math.min(sum/cnt,rawY[idx]+.16),groundY[idx]+minLift);
  }
  for(let r=0;r<rows-1;r++) for(let c=0;c<cols-1;c++){
    const a=r*cols+c,b=a+cols;
    indices.push(a,b,a+1,b,b+1,a+1);
  }
  return {positions,uvs,colors,indices};
}
// Centre-line dashes as conforming quads laid along arc length.
function roadDashData(samples,width,heightFn,{closed=false,lift=.16,
    dashLen=2.4,gap=3.2}={}){
  const positions=[],uvs=[],colors=[],indices=[];
  const total=samples.totalLength||samples[samples.length-1].s;
  const pointAt=s=>{
    const ss=closed?((s%total)+total)%total:Math.max(0,Math.min(total,s));
    let lo=0,hi=samples.length-1;
    while(lo<hi){ const mid=(lo+hi)>>1;
      if(samples[mid].s<ss) lo=mid+1; else hi=mid; }
    const b=samples[lo],a=samples[Math.max(0,lo-1)];
    const span=(b.s-a.s)||1,t=clamp((ss-a.s)/span,0,1);
    const tg=roadTangent(samples,lo,closed);
    return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,nx:tg.nx,nz:tg.nz};
  };
  for(let s=1;s+dashLen<total;s+=dashLen+gap){
    const base=positions.length/3;
    for(const ds of [0,dashLen]) for(const side of [-1,1]){
      const p=pointAt(s+ds),x=p.x+p.nx*side*width/2,z=p.z+p.nz*side*width/2;
      positions.push(x,heightFn(x,z)+lift,z);
      uvs.push(side*.5+.5,(s+ds)/6); colors.push(1,1,1);
    }
    indices.push(base,base+2,base+1,base+2,base+3,base+1);
  }
  return {positions,uvs,colors,indices};
}
// Surface segments for player/vehicle height on the road deck.
function roadSurfaceSegments(samples,width,lift,crown,closed){
  const segs=[],n=samples.length,count=closed?n:n-1;
  for(let i=0;i<count;i++){ const a=samples[i],b=samples[(i+1)%n];
    segs.push({ax:a.x,az:a.z,bx:b.x,bz:b.z,
      ha:(a.bed!=null?a.bed:0)+lift+crown,hb:(b.bed!=null?b.bed:0)+lift+crown,
      bedA:a.bed!=null?a.bed:0,bedB:b.bed!=null?b.bed:0,
      width}); }
  return segs;
}
function roadSurfaceAtSegments(segs,x,z,groundFn){
  let best=null;
  for(const sg of segs){
    const dx=sg.bx-sg.ax,dz=sg.bz-sg.az,len2=dx*dx+dz*dz||1;
    const t=clamp(((x-sg.ax)*dx+(z-sg.az)*dz)/len2,0,1);
    const px=sg.ax+dx*t,pz=sg.az+dz*t,lat=Math.hypot(x-px,z-pz);
    if(lat>sg.width/2) continue;
    const crownDrop=.045*Math.pow(2*lat/sg.width,2);
    const y=sg.ha+(sg.hb-sg.ha)*t-crownDrop;
    if(!best||lat<best.lat) best={y,lat,width:sg.width};
  }
  if(!best) return null;
  return groundFn?Math.max(best.y,groundFn(x,z)+.07):best.y;
}
// __PURE_ROAD_END__

// ---------- weapons (造槍: materials are deliberately cheap/abundant) ----------
const WEAPONS = {
  bow:    {name:'獵弓',   icon:'🏹', dmg:1, cd:.85, range:40,  ammo:0, mag:null, reload:0,   desc:'安靜好用，箭不用錢、不用換彈'},
  crossbow:{name:'複合弓',icon:'🎯', dmg:3, cd:.8,  range:55,  ammo:0, mag:1,    reload:1.1, cost:{wood:4,iron:2}, desc:'弓的升級版，一發一裝填'},
  pistol: {name:'手槍',   icon:'🔫', dmg:2, cd:.34, range:48,  ammo:1, mag:12,   reload:1.1, cost:{iron:3,wood:1}, desc:'射速快，隨身好帶（副武器）'},
  shotgun:{name:'霰彈槍', icon:'💥', dmg:5, cd:1.05,range:30,  ammo:1, mag:6,    reload:2.0, cost:{iron:5,wood:3}, desc:'近距離一槍超痛'},
  rifle:  {name:'步槍',   icon:'🪖', dmg:3, cd:.62, range:78,  ammo:1, mag:30,   reload:1.8, cost:{iron:6,wood:2}, desc:'中遠距離穩定好打獵'},
  sniper: {name:'狙擊槍', icon:'🔭', dmg:7, cd:1.5, range:125, ammo:1, mag:5,    reload:2.4, cost:{iron:8,stone:3,wood:2}, desc:'超遠距離，一槍放倒鹿'},
  melee:  {name:'近戰刀', icon:'🔪', dmg:2, cd:.45, range:2.7, ammo:0, mag:null, reload:0,   desc:'隨身近戰，不用彈藥（武器槽 3）'},
};
// __PURE_SHOOTER_START__ (no DOM/THREE: extracted by the Node stub test)
// ---- 自訂控制配置 / 畫質 / 彈匣：純函式，client 與 server 同一套規則 ----
const CONTROL_IDS=['joystick','fire','ads','jump','crouch','prone','sprint',
  'interact','reload','build','eat','place','weapons'];
const CONTROL_LABELS={joystick:'搖桿',fire:'開火',ads:'瞄準',jump:'跳躍',
  crouch:'蹲下',prone:'趴下',sprint:'衝刺',interact:'互動',reload:'換彈',
  build:'建造',eat:'吃',place:'放置',weapons:'武器槽'};
const LAYOUT_IDS=['default','shooter','custom1','custom2'];
const LAYOUT_LABELS={default:'預設',shooter:'射擊',custom1:'自訂1',custom2:'自訂2'};
// 1.9.0 minimal HUD: default positions are EDGE-ANCHORED in px (not %),
// so buttons stay small and glued to corners at any resolution. Only
// user-dragged entries (c:1) use % positions. Layouts saved before
// v2 are discarded once (they were the huge overlapping ones).
const CONTROL_PRESETS={
  default:{joystick:[10,80],sprint:[22,88],fire:[94,86],ads:[94,64],
    jump:[84,86],crouch:[84,66],prone:[34,88],interact:[74,86],
    reload:[28,88],build:[40,88],eat:[46,88],place:[52,88],weapons:[88,42]},
  shooter:{joystick:[10,80],sprint:[22,88],fire:[94,84],ads:[94,62],
    jump:[84,86],crouch:[84,66],prone:[34,88],interact:[74,86],
    reload:[28,88],build:[40,88],eat:[46,88],place:[52,88],weapons:[88,42]},
};
const CONTROL_SIZES={joystick:[104,104],fire:[64,64],ads:[52,52],jump:[52,52],
  crouch:[52,52],interact:[52,52],sprint:[48,48],reload:[48,48],prone:[48,48],
  build:[48,48],eat:[48,48],place:[48,48],weapons:[148,58]};
// centre px of each control in the default minimal layout
function defaultControlPos(cid,W,H){
  const portrait=H>W;
  const sec=['sprint','reload','prone','build','eat','place'];
  if(sec.includes(cid)){
    const i=sec.indexOf(cid);
    if(portrait) return [42+(i%3)*54, H-150-Math.floor(i/3)*54];
    return [150+i*52, H-42];
  }
  switch(cid){
    case 'joystick': return [70,H-70];
    case 'fire': return [W-50,H-50];
    case 'jump': return [W-124,H-44];
    case 'ads': return [W-44,H-124];
    case 'crouch': return [W-124,H-112];
    case 'interact': return portrait?[W-124,H-180]:[W-196,H-44];
    case 'weapons': return portrait?[W/2,H-268]:[W-92,H-180];
    default: return [W/2,H/2];
  }
}
// bounding boxes of every always-visible HUD element (audit + tests)
function hudBoxes(W,H){
  const portrait=H>W, boxes={};
  const put=(id,cx,cy,w,h)=>{boxes[id]={x:cx-w/2,y:cy-h/2,w,h};};
  boxes.status={x:10,y:10,w:portrait?150:172,h:66};
  const mm=portrait?64:72;
  boxes.minimap={x:W-10-mm,y:10,w:mm,h:mm+20};
  boxes.topIcons={x:W-10-132,y:10+mm+26,w:132,h:40};
  if(portrait) boxes.topCenter={x:W/2-Math.min(W*.7,300)/2,y:148,w:Math.min(W*.7,300),h:52};
  else { const w=Math.min(W*.34,300); boxes.topCenter={x:W/2-w/2,y:10,w,h:52}; }
  if(!portrait&&W>=700) boxes.activity={x:10,y:84,w:220,h:54};
  for(const cid of ['joystick','fire','ads','jump','crouch','interact','weapons']){
    const [cx,cy]=defaultControlPos(cid,W,H), [w,h]=CONTROL_SIZES[cid];
    put(cid,cx,cy,w,h);
  }
  put('more',W-196,H-112,44,44);
  if(portrait) boxes.more={x:W-44-22,y:H-268-22,w:44,h:44};
  return boxes;
}
function cleanControlEntry(raw,presetXY){
  const n=(v,lo,hi,d)=>{ const x=Number(v);
    return Number.isFinite(x)?Math.max(lo,Math.min(hi,x)):d; };
  const e=(raw&&typeof raw==='object'&&!Array.isArray(raw))?raw:{};
  const out={x:+n(e.x,0,100,presetXY[0]).toFixed(2),
    y:+n(e.y,0,100,presetXY[1]).toFixed(2),
    scale:+n(e.scale,.7,1.3,1).toFixed(2),
    opacity:+n(e.opacity,.25,1,.92).toFixed(2)};
  if(e.c) out.c=1;
  return out;
}
function cleanControlLayouts(raw){
  const src=(raw&&typeof raw==='object'&&!Array.isArray(raw))?raw:{};
  const fresh=src.v!==2; // pre-1.9 layouts reset to minimal defaults
  const layouts={};
  for(const lid of LAYOUT_IDS){
    const preset=CONTROL_PRESETS[lid==='shooter'?'shooter':'default'];
    const given=(!fresh&&src.layouts&&typeof src.layouts==='object')?src.layouts[lid]:null;
    const out={};
    for(const cid of CONTROL_IDS)
      out[cid]=cleanControlEntry(given?given[cid]:null,preset[cid]);
    layouts[lid]=out;
  }
  return {v:2,active:LAYOUT_IDS.includes(src.active)?src.active:'default',layouts};
}
const QUALITY_IDS=['auto','ultra','high','medium','low'];
const QUALITY_LABELS={auto:'自動',ultra:'極致',high:'高',medium:'中',low:'低'};
function cleanQuality(raw){ return QUALITY_IDS.includes(raw)?raw:'auto'; }
function cleanMags(raw,weaponsDef){
  const out={};
  for(const [id,w] of Object.entries(weaponsDef||{})){
    if(!w||!w.mag) continue;
    const v=raw?raw[id]:undefined, n=Number(v);
    out[id]=(v!=null&&Number.isFinite(n))
      ?Math.max(0,Math.min(w.mag,Math.floor(n))):w.mag;
  }
  return out;
}
// rounds moved from reserve into the magazine on a completed reload
function reloadAmount(mag,magSize,reserve,usesReserve){
  if(!magSize||mag>=magSize) return 0;
  const need=magSize-Math.max(0,mag|0);
  return usesReserve?Math.min(need,Math.max(0,reserve|0)):need;
}
function cleanWeaponSlots(raw,owned,weaponsDef){
  const has=id=>!!(weaponsDef&&weaponsDef[id])&&(owned||[]).includes(id);
  const primary=has(raw&&raw.primary)&&raw.primary!=='pistol'&&raw.primary!=='melee'
    ?raw.primary:(['sniper','rifle','shotgun','crossbow','bow'].find(has)||'bow');
  const secondary=has(raw&&raw.secondary)&&raw.secondary!=='melee'
    ?raw.secondary:(has('pistol')?'pistol':null);
  return {primary,secondary,melee:'melee'};
}

// ---- 1.9.1 big-map view math (pure: pan/zoom/tap, unit-tested) ----
const MAP_ZOOM_MIN=1, MAP_ZOOM_MAX=7;
function mapBaseScale(w,h,worldR){ return Math.min(w,h)/(2*worldR+28); }
function mapClampView(v,w,h,worldR){
  const zoom=clamp(v.zoom||1,MAP_ZOOM_MIN,MAP_ZOOM_MAX);
  const scale=mapBaseScale(w,h,worldR)*zoom;
  const maxCx=Math.max(0,worldR+34-(w/2)/scale);
  const maxCz=Math.max(0,worldR+34-(h/2)/scale);
  return {cx:clamp(v.cx||0,-maxCx,maxCx),cz:clamp(v.cz||0,-maxCz,maxCz),zoom,scale};
}
function mapWorldToScreen(v,w,h,worldR,wx,wz){
  const view=mapClampView(v,w,h,worldR);
  return [w/2+(wx-view.cx)*view.scale, h/2+(wz-view.cz)*view.scale];
}
function mapScreenToWorld(v,w,h,worldR,sx,sy){
  const view=mapClampView(v,w,h,worldR);
  return {x:view.cx+(sx-w/2)/view.scale, z:view.cz+(sy-h/2)/view.scale};
}
function mapZoomAt(v,w,h,worldR,sx,sy,factor){
  const before=mapScreenToWorld(v,w,h,worldR,sx,sy);
  const zoom=clamp((v.zoom||1)*factor,MAP_ZOOM_MIN,MAP_ZOOM_MAX);
  const scale=mapBaseScale(w,h,worldR)*zoom;
  return mapClampView({cx:before.x-(sx-w/2)/scale,cz:before.z-(sy-h/2)/scale,zoom},w,h,worldR);
}
function mapPanBy(v,w,h,worldR,dx,dy){
  const view=mapClampView(v,w,h,worldR);
  return mapClampView({cx:view.cx-dx/view.scale,cz:view.cz-dy/view.scale,zoom:view.zoom},w,h,worldR);
}
function isTapGesture(dx,dy,ms){ return Math.hypot(dx,dy)<8&&ms<500; }
function mapScaleBar(scale){
  const target=96/scale;
  const nice=[10,20,50,100,200,500,1000];
  let meters=nice[0];
  for(const n of nice) if(Math.abs(n-target)<Math.abs(meters-target)) meters=n;
  return {meters,px:meters*scale};
}
// __PURE_SHOOTER_END__
const WEAPON_ORDER = Object.keys(WEAPONS);
const AMMO_RECIPE = {name:'子彈 ×24', icon:'🧨', cost:{iron:1,stone:1}, gain:24,
  desc:'一鐵一石做 24 發，便宜到不用省'};

// ---------- backpack / vehicle storage ----------
// Grid backpack: stackable items occupy ceil(count/stack) slots, each
// owned weapon 1 slot. Start 20 slots; cheap workbench upgrades to
// 30/40/60. Vehicle trunk slots: 機車 40 < 汽車 100 < 卡車 240.
// Existing saves keep overflow items (never deleted); adding is blocked
// until used slots drop below the (smaller) capacity.
const ITEM_DEFS = {
  wood:{name:'木材',icon:'🪵',cat:'材料',stack:50,desc:'蓋房和製作的基本材料'},
  stone:{name:'石頭',icon:'🪨',cat:'材料',stack:50,desc:'挖礦取得，蓋房和做子彈都用得到'},
  iron:{name:'鐵料',icon:'🔩',cat:'材料',stack:50,desc:'挖石頭或撿廢鐵取得，造槍用'},
  hide:{name:'皮革',icon:'🧶',cat:'材料',stack:20,desc:'打獵取得，做床和大背包用'},
  ammo:{name:'子彈',icon:'🧨',cat:'材料',stack:100,desc:'槍械彈藥，工作台便宜製作'},
  fish:{name:'生魚',icon:'🐟',cat:'食物',stack:20,desc:'釣魚取得，煮熟更好吃',food:{hunger:16,hp:-4}},
  meat:{name:'生肉',icon:'🍖',cat:'食物',stack:20,desc:'打獵取得，煮熟更好吃',food:{hunger:18,hp:-6}},
  berry:{name:'野莓',icon:'🫐',cat:'食物',stack:20,desc:'酸酸甜甜，可以直接吃',food:{hunger:14}},
  grilledFish:{name:'烤魚',icon:'🍽️',cat:'食物',stack:20,desc:'香噴噴的熟食',food:{hunger:48}},
  stew:{name:'燉肉',icon:'🍲',cat:'食物',stack:20,desc:'暖胃又補生命',food:{hunger:70,hp:15}},
  seed:{name:'種子',icon:'🌱',cat:'材料',stack:50,desc:'在家園菜園種植蔬菜；撿箱子、收成也會掉'},
  part:{name:'改裝零件',icon:'⚙️',cat:'材料',stack:50,desc:'地圖隨機補給箱掉落，改裝和修車都很好用'},
  repairKit:{name:'維修包',icon:'🧰',cat:'材料',stack:10,desc:'路上應急修車：引擎、輪胎、電瓶、煞車都能先處理'},
  waterBottle:{name:'水瓶',icon:'💧',cat:'食物',stack:10,desc:'喝水解渴；湖邊、洗手台可免費裝滿'},
  bandage:{name:'繃帶',icon:'🩹',cat:'醫療',stack:10,desc:'止血：治療流血傷口'},
  splint:{name:'夾板',icon:'🦴',cat:'醫療',stack:5,desc:'固定骨折，恢復走路速度'},
  medicine:{name:'藥膏藥丸',icon:'💊',cat:'醫療',stack:10,desc:'治燒傷、回血止痛'},
  tomato:{name:'番茄',icon:'🍅',cat:'食物',stack:20,desc:'菜園收成，可直接吃或煮蔬菜湯',food:{hunger:20,hp:4}},
  cabbage:{name:'高麗菜',icon:'🥬',cat:'食物',stack:20,desc:'菜園收成，可直接吃或煮蔬菜湯',food:{hunger:22}},
  carrot:{name:'紅蘿蔔',icon:'🥕',cat:'食物',stack:20,desc:'菜園收成，脆甜好吃',food:{hunger:18,hp:3}},
  corn:{name:'玉米',icon:'🌽',cat:'食物',stack:20,desc:'菜園收成，烤過更香',food:{hunger:24}},
  pumpkin:{name:'南瓜',icon:'🎃',cat:'食物',stack:20,desc:'菜園收成，煮南瓜燉肉很補',food:{hunger:26}},
  vegSoup:{name:'蔬菜湯',icon:'🥣',cat:'食物',stack:20,desc:'番茄高麗菜煮的暖湯',food:{hunger:65,hp:18}},
  grilledCorn:{name:'烤玉米',icon:'🍢',cat:'食物',stack:20,desc:'營火烤的玉米，香甜飽足',food:{hunger:55}},
  pumpkinStew:{name:'南瓜燉肉',icon:'🍛',cat:'食物',stack:20,desc:'南瓜加野味，超補',food:{hunger:85,hp:25}},
};
const ITEM_KEYS = Object.keys(ITEM_DEFS);
const BACKPACK_TIERS = [
  {name:'背包',slots:20},
  {name:'登山背包',slots:30,cost:{wood:6,hide:1}},
  {name:'遠征大背包',slots:40,cost:{wood:12,iron:3,hide:2}},
  {name:'家園巨型背包',slots:60,cost:{wood:20,iron:6,hide:4}},
];
const VEHICLE_STORAGE_SLOTS = {moto:40,car:100,truck:240,boat:180,plane:60};
const VEHICLE_STORAGE_BONUS = [0,20,50,100]; // 改裝儲物擴充 lv0-3
// ---------- 選車 / 改裝 ----------
const VEHICLE_MODELS = {
  car:[
    {id:'hatch',name:'小掀背',icon:'🚗',color:0xc23b3b,desc:'靈活好停，家園代步',style:'hatch'},
    {id:'sedan',name:'舒適房車',icon:'🚙',color:0x2e6fb7,desc:'穩重舒服，兜風剛好',cost:{wood:8,iron:4},style:'sedan'},
    {id:'suv',name:'越野休旅',icon:'🛻',color:0x3e7d5a,desc:'底盤高，跑草原丘陵',cost:{wood:10,iron:8,part:2},style:'suv'},
    {id:'pickup',name:'小貨卡',icon:'🛻',color:0xd97706,desc:'後斗能載菜和木材',cost:{wood:12,iron:6},style:'pickup'},
    {id:'sports',name:'跑車',icon:'🏎️',color:0x8e2a5c,desc:'低趴帥氣，高速公路爽開',cost:{iron:14,part:6},style:'sports',speed:1.18},
    {id:'van',name:'露營廂型車',icon:'🚐',color:0xe8e2d4,desc:'空間大，湖邊露營風',cost:{wood:14,hide:3,iron:6},style:'van'},
  ],
  moto:[
    {id:'scooter',name:'小綿羊',icon:'🛵',color:0x2456a8,desc:'輕巧好騎，買菜兜風',style:'scooter'},
    {id:'street',name:'街車',icon:'🏍️',color:0x23262e,desc:'帥氣街頭風',cost:{iron:6,part:1},style:'street',speed:1.08},
    {id:'cruiser',name:'美式巡航',icon:'🏍️',color:0x7a2e2e,desc:'鍍鉻低座，慢慢巡航',cost:{iron:10,hide:2,part:2},style:'cruiser'},
    {id:'dirt',name:'越野機車',icon:'🏍️',color:0x2e9e5b,desc:'高擋泥板，山路不怕',cost:{iron:8,part:3},style:'dirt'},
  ],
  boat:[
    {id:'yacht',name:'大遊艇',icon:'🛥️',color:0xf2f0ea,desc:'雙層甲板，海灣兜風釣魚',style:'yacht'},
    {id:'sailboat',name:'帆船遊艇',icon:'⛵',color:0x2e6fb7,desc:'白帆浪漫，慢慢巡航',cost:{wood:16,hide:4,part:2},style:'sail'},
    {id:'fishingBoat',name:'漁船',icon:'🎣',color:0x3e7d5a,desc:'甲板釣魚超方便',cost:{wood:12,iron:6},style:'fishing'},
  ],
  plane:[
    {id:'cessna',name:'小飛機',icon:'🛩️',color:0xf2f0ea,desc:'高翼小飛機，好飛好降落',style:'cessna'},
    {id:'seaplane',name:'水上飛機',icon:'✈️',color:0xffd166,desc:'浮筒帥氣，跑道水面都能降',cost:{iron:12,part:4},style:'seaplane'},
    {id:'biplane',name:'雙翼復古機',icon:'🛫',color:0xc23b3b,desc:'復古雙翼，兜風拍照',cost:{wood:14,hide:3,part:3},style:'biplane'},
  ],
  truck:[
    {id:'box',name:'廂型貨車',icon:'🚛',color:0x2e7d6b,desc:'經典大貨櫃，載好載滿',style:'box'},
    {id:'flatbed',name:'平板卡車',icon:'🚚',color:0xb5651d,desc:'平板載木材圓木',cost:{wood:16,iron:8},style:'flatbed'},
    {id:'tanker',name:'油罐車',icon:'🚛',color:0xd8dee6,desc:'亮晶晶油罐，歐卡味十足',cost:{iron:16,part:4},style:'tanker'},
    {id:'dump',name:'自卸卡車',icon:'🚚',color:0xd9a441,desc:'工程風大車斗',cost:{iron:14,stone:10,part:3},style:'dump'},
  ],
};
const VEHICLE_MODEL_IDS = new Set(Object.values(VEHICLE_MODELS).flat().map(m=>m.id));
const vehicleModel=(kind,id)=>VEHICLE_MODELS[kind]?.find(m=>m.id===id)||VEHICLE_MODELS[kind][0];
const PAINTS=[0xc23b3b,0x2e6fb7,0x3e7d5a,0xd97706,0x8e2a5c,0xf2f0ea,0x23262e,0xffd166,0x37b6a2,0xff8fab,0x7a4fa3,0x8a5f33];
const MOD_DEFS=[
 {id:'wheels',name:'改裝輪圈',icon:'🛞',type:'toggle',cost:{iron:3},desc:'金色大輪圈，好看'},
 {id:'spoiler',name:'尾翼',icon:'🪽',type:'toggle',cost:{wood:3,iron:2},desc:'跑格尾翼（機車變小擋風翼）'},
 {id:'roof',name:'車頂架＋探照燈',icon:'💡',type:'toggle',cost:{wood:4,iron:2},desc:'夜間兜風超有感'},
 {id:'bullbar',name:'防撞桿',icon:'🛡️',type:'toggle',cost:{iron:4},desc:'車頭粗壯防撞桿'},
 {id:'exhaust',name:'雙出排氣管',icon:'💨',type:'toggle',cost:{iron:3,part:1},desc:'鍍鉻雙管，聲浪更厚'},
 {id:'decal',name:'賽車條紋',icon:'🎨',type:'toggle',cost:{wood:1},desc:'車身雙條紋拉花'},
 {id:'engine',name:'引擎升級',icon:'🔥',type:'level',max:3,cost:{iron:6,part:2},desc:'每級加速與極速提升'},
 {id:'tires',name:'越野輪胎',icon:'⛰️',type:'level',max:2,cost:{iron:4,hide:1},desc:'草地山路不減速'},
 {id:'storage',name:'儲物擴充',icon:'📦',type:'level',max:3,cost:{wood:6,iron:3},desc:'車上空間 +20/+50/+100 格'},
];
const defaultMods=()=>({paint:null,wheels:false,spoiler:false,roof:false,bullbar:false,exhaust:false,decal:false,engine:0,tires:0,storage:0});
function cleanMods(raw){
  const out={};
  if(raw&&typeof raw==='object') for(const id of VEHICLE_MODEL_IDS){
    const m=raw[id]; if(!m||typeof m!=='object') continue;
    const d=defaultMods();
    d.paint=PAINTS.includes(m.paint)?m.paint:null;
    for(const k of ['wheels','spoiler','roof','bullbar','exhaust','decal']) d[k]=!!m[k];
    d.engine=Math.max(0,Math.min(3,Math.floor(m.engine)||0));
    d.tires=Math.max(0,Math.min(2,Math.floor(m.tires)||0));
    d.storage=Math.max(0,Math.min(3,Math.floor(m.storage)||0));
    out[id]=d;
  }
  return out;
}
const cleanVehicleSel=raw=>({car:vehicleModel('car',raw?.car).id,
  moto:vehicleModel('moto',raw?.moto).id,truck:vehicleModel('truck',raw?.truck).id,
  boat:vehicleModel('boat',raw?.boat).id,plane:vehicleModel('plane',raw?.plane).id});
const cleanOwnedVehicles=raw=>[...new Set(['hatch','scooter','box','yacht','cessna',
  ...(Array.isArray(raw)?raw.filter(id=>VEHICLE_MODEL_IDS.has(id)):[])])];
// ---------- 車輛故障 / 保養（比照現實，但材料便宜、不硬核） ----------
// health 0-100 per component, saved per vehicle model (cloud + local).
const VEHICLE_PARTS=[
  {id:'engine',name:'引擎',icon:'🔥',desc:'沒力、熄火、冒煙多半是它'},
  {id:'oil',name:'機油',icon:'🛢️',desc:'太少會傷引擎又容易過熱'},
  {id:'coolant',name:'水箱冷卻',icon:'🌡️',desc:'太差會水溫高、冒蒸氣'},
  {id:'tires',name:'輪胎',icon:'🛞',desc:'磨損會跑偏，太差會爆胎'},
  {id:'brakes',name:'煞車',icon:'🛑',desc:'太差煞車距離變很長'},
  {id:'battery',name:'電瓶',icon:'🔋',desc:'太差會發不動車'},
  {id:'body',name:'車身',icon:'🚗',desc:'撞擊損傷，太差可能漏油'},
];
const defaultVehicleHealth=()=>({engine:100,oil:100,coolant:100,tires:100,
  brakes:100,battery:100,body:100,odometer:0,trip:0,fuelLeak:false});
function cleanVehicleHealth(raw){
  const out={};
  if(raw&&typeof raw==='object') for(const id of VEHICLE_MODEL_IDS){
    const h=raw[id]; if(!h||typeof h!=='object') continue;
    const d=defaultVehicleHealth();
    for(const part of VEHICLE_PARTS)
      d[part.id]=Math.max(0,Math.min(100,Number(h[part.id])||0));
    // A save that predates health (or a fresh entry) should not read as
    // a totally wrecked car: all-zero means "never recorded".
    if(VEHICLE_PARTS.every(part=>d[part.id]===0))
      for(const part of VEHICLE_PARTS) d[part.id]=100;
    d.odometer=Math.max(0,Math.min(999999,Number(h.odometer)||0));
    d.trip=Math.max(0,Math.min(99999,Number(h.trip)||0));
    d.fuelLeak=!!h.fuelLeak;
    out[id]=d;
  }
  return out;
}
// ---------- 菜園 ----------
const CROPS={
  tomato:{name:'番茄',icon:'🍅',hours:10,yield:3,color:0xe5484d},
  cabbage:{name:'高麗菜',icon:'🥬',hours:14,yield:2,color:0x7cb45a},
  carrot:{name:'紅蘿蔔',icon:'🥕',hours:8,yield:3,color:0xf08c2e},
  corn:{name:'玉米',icon:'🌽',hours:16,yield:3,color:0xffd166},
  pumpkin:{name:'南瓜',icon:'🎃',hours:24,yield:2,color:0xd97706},
};
const GARDEN_POS={x:-15,z:17}, PARKING_POS={x:19,z:-13};
const emptyGarden=()=>({plots:Array.from({length:12},()=>({crop:null,plantedAt:0,watered:false})),
  expanded:0,fence:false});
function cleanGarden(raw){
  const g=emptyGarden(); if(!raw||typeof raw!=='object') return g;
  g.expanded=Math.max(0,Math.min(4,Math.floor(raw.expanded)||0));
  g.fence=!!raw.fence;
  if(Array.isArray(raw.plots)) raw.plots.slice(0,12).forEach((pl,i)=>{
    if(pl&&CROPS[pl.crop]) g.plots[i]={crop:pl.crop,
      plantedAt:Math.max(0,Math.min(1e7,Number(pl.plantedAt)||0)),watered:!!pl.watered};
  });
  return g;
}
const gardenPlotCount=()=>8+(S.garden?.expanded||0);
const emptyVehicleStorage = () => ({moto:{},car:{},truck:{},boat:{},plane:{}});
function cleanItemCounts(raw){
  const out={};
  if(!raw||typeof raw!=='object') return out;
  for(const k of ITEM_KEYS){
    const n=Math.floor(Number(raw[k])||0);
    if(n>0) out[k]=Math.min(n,999999);
  }
  for(const w of WEAPON_ORDER){
    if(w==='bow'||w==='melee') continue; // always carried, never stashed
    const n=Math.floor(Number(raw['weapon_'+w])||0);
    if(n>0) out['weapon_'+w]=Math.min(n,99);
  }
  return out;
}
function cleanVehicleStorage(raw){
  const out=emptyVehicleStorage();
  for(const kind of Object.keys(out)) out[kind]=cleanItemCounts(raw?.[kind]);
  return out;
}
function storageSlotsUsed(store){
  let used=0;
  for(const [k,n] of Object.entries(store||{})){
    if(!n) continue;
    used += k.startsWith('weapon_') ? n : Math.ceil(n/(ITEM_DEFS[k]?.stack||50));
  }
  return used;
}

// ---------- outfits (衣櫃: 西式 / 中式 / 休閒, free, change anytime) ----------
// shape: dress|robe|skirt|coat|none ; hat: cap|cowboy|helmet|bun|hood|straw|none
const OUTFITS = [
  // 休閒
  {id:'tee',     cat:'休閒', name:'T恤牛仔褲', icon:'👕', shirt:0x2e6fb7, pants:0x33415c, accent:0xffd166},
  {id:'hoodie',  cat:'休閒', name:'連帽衛衣',   icon:'🧥', shirt:0x7a4fa3, pants:0x2b2f36, accent:0xffd166, hat:'hood'},
  {id:'sport',   cat:'休閒', name:'運動服',     icon:'🏃', shirt:0xe5484d, pants:0x1d3557, accent:0xffffff, hat:'cap'},
  {id:'denim',   cat:'休閒', name:'牛仔外套',   icon:'🧢', shirt:0x3a6ea5, pants:0x274060, accent:0xd9a441, hat:'cap'},
  {id:'pajama',  cat:'休閒', name:'睡衣',       icon:'🌙', shirt:0xf6c6d8, pants:0xf6c6d8, accent:0xffffff, shape:'robe'},
  {id:'swim',    cat:'休閒', name:'夏日泳裝',   icon:'🏖️', shirt:0xff8c42, pants:0x118ab2, accent:0xffffff, hat:'straw'},
  {id:'sundress',cat:'休閒', name:'碎花洋裝',   icon:'🌻', shirt:0xffb3c6, pants:0xffb3c6, accent:0xffffff, shape:'dress', hat:'straw', longHair:true},
  // 西式
  {id:'suit',    cat:'西式', name:'西裝',       icon:'🤵', shirt:0x23262e, pants:0x23262e, accent:0xffffff, shape:'coat', tie:true},
  {id:'gown',    cat:'西式', name:'晚禮服',     icon:'👗', shirt:0x8e2a5c, pants:0x8e2a5c, accent:0xffd98a, shape:'dress', longHair:true},
  {id:'cowboy',  cat:'西式', name:'牛仔裝',     icon:'🤠', shirt:0xb5651d, pants:0x3a5a8c, accent:0x6b4423, hat:'cowboy'},
  {id:'knight',  cat:'西式', name:'騎士鎧甲',   icon:'🛡️', shirt:0xb9c2cc, pants:0x8d99a6, accent:0xc23b3b, hat:'helmet', shape:'coat', metal:true},
  {id:'pirate',  cat:'西式', name:'海盜船長',   icon:'🏴‍☠️', shirt:0x5c2e2e, pants:0x2b2118, accent:0xffd166, shape:'coat', hat:'cowboy'},
  {id:'maid',    cat:'西式', name:'女僕裝',     icon:'🎀', shirt:0x2b2f36, pants:0x2b2f36, accent:0xffffff, shape:'dress', longHair:true},
  // 中式
  {id:'hanfu',   cat:'中式', name:'漢服',       icon:'🏮', shirt:0xf3e5c8, pants:0xc9a86a, accent:0xa83226, shape:'robe', hat:'bun', longHair:true},
  {id:'hanfu2',  cat:'中式', name:'青衫漢服',   icon:'🎋', shirt:0x7fb69e, pants:0x4a7a63, accent:0xffffff, shape:'robe', hat:'bun', longHair:true},
  {id:'tang',    cat:'中式', name:'唐裝',       icon:'🧧', shirt:0xa83226, pants:0x3a2a1c, accent:0xffd166, shape:'coat'},
  {id:'qipao',   cat:'中式', name:'旗袍',       icon:'🌺', shirt:0x14665a, pants:0x14665a, accent:0xffd98a, shape:'dress', hat:'bun', longHair:true},
  {id:'wuxia',   cat:'中式', name:'武俠勁裝',   icon:'⚔️', shirt:0xe8e4da, pants:0x4a4a55, accent:0x2b2f36, shape:'robe', hat:'bun'},
  {id:'emperor', cat:'中式', name:'龍袍',       icon:'🐉', shirt:0xd9a441, pants:0xa83226, accent:0xa83226, shape:'robe', hat:'bun'},
];
const OUTFIT_IDS = new Set(OUTFITS.map(o=>o.id));
const outfitById = id => OUTFITS.find(o=>o.id===id) || OUTFITS[0];

// ---------- state ----------
const S = {
  started:false, name:'云卿', room:'HOME417',
  hp:100, hunger:100, thirst:100, toiletNeed:100, hygiene:100, energy:100, fitness:0, stamina:100, injuries:{bleeding:0,fracture:0,burn:0}, dropBag:null, day:1, time:8, // time = hour 0-24
  inv:{wood:20,stone:10,iron:6,ammo:24,fish:0,meat:0,grilledFish:0,stew:0,berry:2,hide:0,seed:6,part:0,repairKit:1,waterBottle:2,bandage:2,medicine:1,tomato:0,cabbage:0,carrot:0,corn:0,pumpkin:0,vegSoup:0,grilledCorn:0,pumpkinStew:0},
  weapon:'bow', weapons:['bow','melee'], outfit:'tee',
  weaponSlots:{primary:'bow',secondary:null,melee:'melee'},
  mags:cleanMags(null,WEAPONS),
  controls:cleanControlLayouts(null), quality:'auto',
  buildMode:false, buildSel:'floor', buildRot:0, demolishMode:false, demolishedBuilds:[],
  vehicle:null, fishing:false, muted:false, partnerAI:true,
  camMode:'third', fuel:100, headlights:null, indicator:0,
  backpackTier:0, vehicleStorage:emptyVehicleStorage(), tutorialDone:false,
  vehicleSel:{car:'hatch',moto:'scooter',truck:'box',boat:'yacht',plane:'cessna'},
  ownedVehicles:['hatch','scooter','box','yacht','cessna'], vehicleMods:{}, garden:emptyGarden(),
  vehicleHealth:{}, seatbelt:false, hazard:false,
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
      thirst:sv.thirst??100, toiletNeed:sv.toiletNeed??100, hygiene:sv.hygiene??100,
      energy:sv.energy??100, fitness:sv.fitness??0, injuries:sv.injuries||{bleeding:0,fracture:0,burn:0}, dropBag:sv.dropBag||null,
      day:sv.day||1, time:sv.time??8,
      weapon:sv.weapon==='gun'?'rifle':(WEAPONS[sv.weapon]?sv.weapon:'bow'),
      weapons:Array.isArray(sv.weapons)?sv.weapons.filter(w=>WEAPONS[w]):[],
      outfit:OUTFIT_IDS.has(sv.outfit)?sv.outfit:'tee',
      camMode:sv.camMode==='first'?'first':'third', fuel:sv.fuel??100,
      backpackTier:Math.max(0,Math.min(BACKPACK_TIERS.length-1,Math.floor(sv.backpackTier)||0)),
      vehicleStorage:cleanVehicleStorage(sv.vehicleStorage),
      // Existing players already know the game: don't force tutorial on update.
      tutorialDone:sv.tutorialDone!==undefined?!!sv.tutorialDone:true,
      vehicleSel:cleanVehicleSel(sv.vehicleSel),
      ownedVehicles:cleanOwnedVehicles(sv.ownedVehicles),
      vehicleMods:cleanMods(sv.vehicleMods), garden:cleanGarden(sv.garden),
      vehicleHealth:cleanVehicleHealth(sv.vehicleHealth),
      controls:cleanControlLayouts(sv.controls), quality:cleanQuality(sv.quality),
      mags:cleanMags(sv.mags,WEAPONS),
      weaponSlots:cleanWeaponSlots(sv.weaponSlots,
        Array.isArray(sv.weapons)?sv.weapons:[],WEAPONS),
      builds:sv.builds||[], demolishedBuilds:cleanBuildIds(sv.demolishedBuilds), pos:sv.pos||null };
    if(sv.weapon==='gun'&&!localSave.weapons.includes('rifle')) localSave.weapons.push('rifle');
    if(!localSave.weapons.includes('bow')) localSave.weapons.unshift('bow');
    if(!localSave.weapons.includes('melee')) localSave.weapons.push('melee');
    localSave.weaponSlots=cleanWeaponSlots(localSave.weaponSlots,localSave.weapons,WEAPONS);
    if(!localSave.weapons.includes(localSave.weapon)) localSave.weapons.push(localSave.weapon);
    Object.assign(S.inv, localSave.inv); S.hp=localSave.hp; S.hunger=localSave.hunger;
    S.thirst=localSave.thirst; S.toiletNeed=localSave.toiletNeed; S.hygiene=localSave.hygiene;
    S.energy=localSave.energy; S.fitness=localSave.fitness; S.injuries=localSave.injuries; S.dropBag=localSave.dropBag;
    S.day=localSave.day; S.time=localSave.time; S.weapon=localSave.weapon;
    S.weapons=localSave.weapons; S.outfit=localSave.outfit;
    S.camMode=localSave.camMode; S.fuel=localSave.fuel;
    S.backpackTier=localSave.backpackTier; S.vehicleStorage=localSave.vehicleStorage;
    S.tutorialDone=localSave.tutorialDone;
    S.vehicleSel=localSave.vehicleSel; S.ownedVehicles=localSave.ownedVehicles;
    S.vehicleMods=localSave.vehicleMods; S.garden=localSave.garden;
    S.vehicleHealth=localSave.vehicleHealth;
    S.controls=localSave.controls; S.quality=localSave.quality;
    S.mags=localSave.mags; S.weaponSlots=localSave.weaponSlots;
    if(localSave.name) S.name=localSave.name;
    if(localSave.room) S.room=localSave.room;
    S.savedBuilds=localSave.builds; S.savedPos=localSave.pos;
    S.demolishedBuilds=localSave.demolishedBuilds;
  }
}catch(e){ S.savedBuilds=[]; }
function collectSave(updatedAt=Date.now()){
  return { version:SAVE_VERSION, updatedAt, name:S.name, room:S.room,
    inv:{...S.inv}, hp:S.hp, hunger:S.hunger, thirst:Math.round(S.thirst),
    toiletNeed:Math.round(S.toiletNeed), hygiene:Math.round(S.hygiene),
    energy:Math.round(S.energy), fitness:Math.round(S.fitness*10)/10,
    injuries:{...S.injuries}, dropBag:S.dropBag?{...S.dropBag,items:{...S.dropBag.items}}:null,
    day:S.day, time:S.time, weapon:S.weapon,
    weapons:[...S.weapons], outfit:S.outfit, camMode:S.camMode, fuel:Math.round(S.fuel),
    backpackTier:S.backpackTier, vehicleStorage:cleanVehicleStorage(S.vehicleStorage),
    tutorialDone:!!S.tutorialDone,
    vehicleSel:cleanVehicleSel(S.vehicleSel), ownedVehicles:cleanOwnedVehicles(S.ownedVehicles),
    vehicleMods:cleanMods(S.vehicleMods), garden:cleanGarden(S.garden),
    vehicleHealth:cleanVehicleHealth(S.vehicleHealth),
    controls:cleanControlLayouts(S.controls), quality:cleanQuality(S.quality),
    mags:cleanMags(S.mags,WEAPONS),
    weaponSlots:cleanWeaponSlots(S.weaponSlots,S.weapons,WEAPONS),
    builds:(typeof placed!=='undefined'?placed:[]).map(p=>({type:p.type,id:p.id,owner:p.owner||'',
      x:+p.group.position.x.toFixed(2),z:+p.group.position.z.toFixed(2),rot:p.rot})),
    demolishedBuilds:cleanBuildIds(S.demolishedBuilds),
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
  const demolishedBuilds=cleanBuildIds([...(a.demolishedBuilds||[]),...(b.demolishedBuilds||[])]);
  const tomb=new Set(demolishedBuilds);
  const key=x=>x.id||`${x.type??x.piece}|${x.x}|${x.z}|${x.rot||0}`;
  const builds=[...new Map([...(a.builds||[]),...(b.builds||[])]
    .map(x=>({type:x.type??x.piece,id:BUILD_ID_RE.test(x.id||'')?x.id:buildIdFor(x.type??x.piece,x.x,x.z,x.rot||0),
      owner:String(x.owner||'').slice(0,24),x:x.x,z:x.z,rot:x.rot||0}))
    .filter(x=>!tomb.has(x.id))
    .map(x=>[key(x),x])).values()].slice(0,500);
  const inv={};
  for(const k of Object.keys(S.inv)) inv[k]=Math.max(a.inv?.[k]||0,b.inv?.[k]||0);
  const weapons=[...new Set([...(a.weapons||[]),...(b.weapons||[]),'bow','melee'])]
    .filter(w=>WEAPONS[w]);
  const vehicleStorage=emptyVehicleStorage();
  for(const kind of Object.keys(vehicleStorage)){
    const keys=new Set([...Object.keys(a.vehicleStorage?.[kind]||{}),
      ...Object.keys(b.vehicleStorage?.[kind]||{})]);
    for(const k of keys) vehicleStorage[kind][k]=Math.max(
      a.vehicleStorage?.[kind]?.[k]||0,b.vehicleStorage?.[kind]?.[k]||0);
    vehicleStorage[kind]=cleanItemCounts(vehicleStorage[kind]);
  }
  const vehicleMods=cleanMods(newest.vehicleMods);
  for(const src of [a.vehicleMods,b.vehicleMods]) for(const [id,m] of Object.entries(cleanMods(src))){
    const cur=vehicleMods[id]||defaultMods();
    for(const k of ['wheels','spoiler','roof','bullbar','exhaust','decal']) cur[k]=cur[k]||m[k];
    cur.engine=Math.max(cur.engine,m.engine); cur.tires=Math.max(cur.tires,m.tires);
    cur.storage=Math.max(cur.storage,m.storage); if(cur.paint==null) cur.paint=m.paint;
    vehicleMods[id]=cur;
  }
  const garden=cleanGarden(newest.garden), gOther=cleanGarden((newest===a?b:a).garden);
  garden.expanded=Math.max(garden.expanded,gOther.expanded); garden.fence=garden.fence||gOther.fence;
  garden.plots=garden.plots.map((pl,i)=>pl.crop?pl:gOther.plots[i]);
  const vehicleHealth=cleanVehicleHealth(newest.vehicleHealth);
  for(const src of [a.vehicleHealth,b.vehicleHealth])
    for(const [id,h] of Object.entries(cleanVehicleHealth(src))){
      const cur=vehicleHealth[id];
      if(!cur){ vehicleHealth[id]=h; continue; }
      // Keep the more-driven odometer and the worse wear, so merging two
      // devices never magically repairs a car for free.
      for(const part of VEHICLE_PARTS) cur[part.id]=Math.min(cur[part.id],h[part.id]);
      cur.odometer=Math.max(cur.odometer,h.odometer);
      cur.trip=Math.max(cur.trip,h.trip);
      cur.fuelLeak=cur.fuelLeak||h.fuelLeak;
    }
  const other=newest===a?b:a;
  return { ...newest, version:SAVE_VERSION, inv, builds, demolishedBuilds, weapons, vehicleStorage, vehicleHealth,
    controls:cleanControlLayouts(newest.controls||other.controls),
    quality:cleanQuality(newest.quality||other.quality),
    mags:cleanMags(newest.mags||other.mags,WEAPONS),
    weaponSlots:cleanWeaponSlots(newest.weaponSlots||other.weaponSlots,weapons,WEAPONS),
    vehicleSel:cleanVehicleSel(newest.vehicleSel),
    ownedVehicles:cleanOwnedVehicles([...(a.ownedVehicles||[]),...(b.ownedVehicles||[])]),
    vehicleMods, garden,
    backpackTier:Math.max(a.backpackTier||0,b.backpackTier||0),
    tutorialDone:!!(a.tutorialDone||b.tutorialDone),
    outfit:OUTFIT_IDS.has(newest.outfit)?newest.outfit:'tee',
    fitness:Math.max(a.fitness||0,b.fitness||0),
    day:Math.max(a.day||1,b.day||1),
    updatedAt:Math.max(a.updatedAt||0,b.updatedAt||0) };
}
function applySaveData(sv){
  if(!sv) return;
  suppressSave = true;
  try{
    Object.assign(S.inv, sv.inv||{});
    S.hp=sv.hp??100; S.hunger=sv.hunger??100; S.thirst=sv.thirst??100;
    S.toiletNeed=sv.toiletNeed??100; S.hygiene=sv.hygiene??100;
    S.energy=sv.energy??100; S.fitness=Math.max(S.fitness||0,sv.fitness||0);
    if(sv.injuries) S.injuries={bleeding:sv.injuries.bleeding||0,fracture:sv.injuries.fracture||0,burn:sv.injuries.burn||0};
    if(sv.dropBag!==undefined){ S.dropBag=sv.dropBag; refreshDropBagVisual(); }
    S.day=sv.day||1;
    S.time=sv.time??8;
    S.weapon=sv.weapon==='gun'?'rifle':(WEAPONS[sv.weapon]?sv.weapon:'bow');
    S.weapons=[...new Set([...(sv.weapons||[]),'bow','melee',S.weapon])].filter(w=>WEAPONS[w]);
    S.controls=cleanControlLayouts(sv.controls);
    S.quality=cleanQuality(sv.quality);
    S.mags=cleanMags(sv.mags,WEAPONS);
    S.weaponSlots=cleanWeaponSlots(sv.weaponSlots,S.weapons,WEAPONS);
    if(typeof applyControlLayout==='function') applyControlLayout();
    if(typeof applyQualityChoice==='function') applyQualityChoice(S.quality,false);
    S.outfit=OUTFIT_IDS.has(sv.outfit)?sv.outfit:'tee';
    S.camMode=sv.camMode==='first'?'first':'third'; S.fuel=sv.fuel??100;
    S.backpackTier=Math.max(0,Math.min(BACKPACK_TIERS.length-1,Math.floor(sv.backpackTier)||0));
    S.vehicleStorage=cleanVehicleStorage(sv.vehicleStorage);
    if(sv.tutorialDone!==undefined) S.tutorialDone=!!sv.tutorialDone;
    S.vehicleSel=cleanVehicleSel(sv.vehicleSel);
    S.ownedVehicles=cleanOwnedVehicles(sv.ownedVehicles);
    S.vehicleMods=cleanMods(sv.vehicleMods); S.garden=cleanGarden(sv.garden);
    S.vehicleHealth=cleanVehicleHealth(sv.vehicleHealth);
    if(typeof refreshAllVehicles==='function') refreshAllVehicles();
    if(typeof refreshGardenVisuals==='function') refreshGardenVisuals();
    if(typeof player!=='undefined'&&player){ applyOutfit(player,S.outfit); setHeldWeapon(player,S.weapon); }
    if(sv.name){ S.name=sv.name; const el=$('playerName'); if(el) el.value=sv.name; }
    if(sv.room){ S.room=sv.room; const el=$('roomCode'); if(el) el.value=sv.room; }
    S.demolishedBuilds=cleanBuildIds(sv.demolishedBuilds);
    if(typeof placed!=='undefined'){
      for(const p of placed) scene.remove(p.group);
      placed.length = 0;
      for(const b of sv.builds||[]) if(BUILD_DEFS[b.type])
        addPlaced(b.type,b.x,b.z,b.rot||0,false,{id:b.id,owner:b.owner});
    }
    if(sv.pos && typeof player!=='undefined' && player){ const sy=typeof surfaceH==='function'?surfaceH(sv.pos.x,sv.pos.z):0; player.position.set(sv.pos.x,sy,sv.pos.z); }
    S.savedBuilds = sv.builds||[]; S.savedPos = sv.pos||null;
    writeLocal({ ...sv, version:SAVE_VERSION });
    if(S.started) refreshHUD();
  } finally { suppressSave = false; }
}

// ---------- renderer / scene ----------
let renderer;
try { renderer = new THREE.WebGLRenderer({antialias:true, powerPreference:'high-performance'}); }
catch(e) { renderer = new THREE.WebGLRenderer({antialias:false, powerPreference:'low-power'}); }
renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap; // soft shadows, no pixel look
renderer.toneMapping = THREE.ACESFilmicToneMapping;
let dawnExposureBase = 1.07; // applyGraphicsQuality() may retune this
renderer.toneMappingExposure = dawnExposureBase;
if('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xc8d2d4, 120, 880); // 大地圖: fog hides far LOD pop-in
// Graphics-quality registry: filled in as decor is built, consumed by
// applyGraphicsQuality() (defined after the props section) and exposed as
// window.__dawnQualityObjects for the parent UI / auto-FPS scaler.
const dawnQualityObjects = { grass:null, flowers:null, bushes:null, decorRocks:null,
  decorTrees:{}, foamRings:[], water:[], props:null, clouds:[] };
const camera = new THREE.PerspectiveCamera(58, innerWidth/innerHeight, .1, 1400);

const hemi = new THREE.HemisphereLight(0xcfe0ea, 0x4c5a3c, .62); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe9c4, 2.65);
sun.castShadow = true;
sun.shadow.mapSize.set(2048,2048); // quality tiers retune
sun.shadow.camera.left=-56; sun.shadow.camera.right=56; sun.shadow.camera.top=56; sun.shadow.camera.bottom=-56;
sun.shadow.camera.far=340; sun.shadow.bias=-0.00035; sun.shadow.normalBias=.055;
sun.shadow.radius=6; // soft edge (PCFSoft)
const dawnSunWarm=new THREE.Color(0xff9a56), dawnSunNoon=new THREE.Color(0xfff1d6);
scene.add(sun); scene.add(sun.target);
const moonLight = new THREE.DirectionalLight(0x8fb4ff,.0); scene.add(moonLight);

// sky dome
const skyMat = new THREE.ShaderMaterial({
  side:THREE.BackSide, depthWrite:false, fog:false,
  uniforms:{top:{value:new THREE.Color(0x3d7dc4)},mid:{value:new THREE.Color(0xa8d4f0)},
    bot:{value:new THREE.Color(0xffe0b8)},sunDir:{value:new THREE.Vector3(0,1,0)},
    sunGlow:{value:new THREE.Color(0xffd9a0)}},
  vertexShader:'varying vec3 vP; void main(){vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  // smooth gradient + warm horizon haze + soft sun halo (no banding steps)
  fragmentShader:`uniform vec3 top;uniform vec3 mid;uniform vec3 bot;
    uniform vec3 sunDir;uniform vec3 sunGlow;varying vec3 vP;
    void main(){vec3 d=normalize(vP);float h=d.y;
      vec3 c=h>0.16?mix(mid,top,smoothstep(0.16,0.68,h)):mix(bot,mid,smoothstep(-0.10,0.16,h));
      c=mix(c,bot*1.04,pow(1.0-abs(h),6.0)*0.55);
      float s=max(dot(d,normalize(sunDir)),0.0);
      c+=sunGlow*(pow(s,220.0)*0.85+pow(s,18.0)*0.20+pow(s,4.0)*0.07);
      gl_FragColor=vec4(c,1.0);}`
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(760,24,16), skyMat));
// Image-based lighting from a procedural sky gradient: paint/glass/metal
// pick up sky+ground reflections instead of flat shading (big realism win,
// one tiny PMREM bake at startup).
try{
  const envW=64,envH=32,envData=new Uint8Array(envW*envH*4);
  for(let y=0;y<envH;y++){ const t=y/(envH-1); // 0=top sky .. 1=ground
    const c=t<.5?[86+t*2*120,140+t*2*70,196+t*2*30]
                :[206-(t-.5)*2*130,210-(t-.5)*2*120,196-(t-.5)*2*110];
    for(let x=0;x<envW;x++){ const i=(y*envW+x)*4;
      envData[i]=c[0]; envData[i+1]=c[1]; envData[i+2]=c[2]; envData[i+3]=255; } }
  const envTex=new THREE.DataTexture(envData,envW,envH);
  envTex.mapping=THREE.EquirectangularReflectionMapping;
  envTex.colorSpace=THREE.SRGBColorSpace; envTex.needsUpdate=true;
  const pmrem=new THREE.PMREMGenerator(renderer);
  scene.environment=pmrem.fromEquirectangular(envTex).texture;
  pmrem.dispose(); envTex.dispose();
}catch(e){ /* flat lighting fallback */ }

// sun disc + stars
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(15,40), new THREE.MeshBasicMaterial({color:0xfff6d8,fog:false,transparent:true,opacity:.95}));
scene.add(sunDisc);
const sunHalo = new THREE.Mesh(new THREE.CircleGeometry(46,40),
  new THREE.MeshBasicMaterial({color:0xffdf9e,fog:false,transparent:true,opacity:.20,depthWrite:false}));
scene.add(sunHalo); dawnQualityObjects.sunHalo=sunHalo;
const starGeo = new THREE.BufferGeometry(); { const pts=[]; for(let i=0;i<900;i++){const a=rand(0,Math.PI*2),e=rand(.05,1.4),r=720;pts.push(Math.cos(a)*Math.cos(e)*r,Math.sin(e)*r,Math.sin(a)*Math.cos(e)*r);} starGeo.setAttribute('position',new THREE.Float32BufferAttribute(pts,3)); }
const stars = new THREE.Points(starGeo,new THREE.PointsMaterial({color:0xffffff,size:1.6,fog:false,transparent:true,opacity:0}));
scene.add(stars);
// clouds
const clouds=[];
{ const cm=new THREE.MeshStandardMaterial({color:0xffffff,transparent:true,opacity:.82,roughness:1});
  for(let i=0;i<16;i++){ const g=new THREE.Group(); const n=3+(Math.random()*3|0);
    for(let j=0;j<n;j++){ const s=new THREE.Mesh(new THREE.SphereGeometry(rand(3,7),10,8),cm); s.position.set(j*rand(3,5)-n*2,rand(-.6,.6),rand(-2,2)); s.scale.y=.45; g.add(s);}
    g.position.set(rand(-560,560),rand(58,96),rand(-560,560)); scene.add(g); clouds.push(g);} }
dawnQualityObjects.clouds=clouds;

// ---- procedural textures: smooth / realistic-leaning, NEVER pixel art ----
// 512px canvases, soft gradients + fine grain, LinearMipmapLinear filtering
// and max anisotropy so ground/wood stay smooth at grazing angles.
const DAWN_MAX_ANISO = renderer.capabilities.getMaxAnisotropy?.() || 1; // max anisotropy (crisp ground at grazing angles)
function dawnRng(seed){ let a=seed>>>0; return ()=>{ a|=0; a=a+0x6D2B79F5|0;
  let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t;
  return ((t^t>>>14)>>>0)/4294967296; }; }
function dawnTexture(size,draw,{repeat=1,srgb=true}={}){
  size=Math.min(1024,size*2); // 1.8.0: crisper textures (draw fns scale with S)
  const c=document.createElement('canvas'); c.width=c.height=size;
  draw(c.getContext('2d'),size,dawnRng(size*7919+repeat*131));
  const t=new THREE.CanvasTexture(c);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.magFilter=THREE.LinearFilter; t.minFilter=THREE.LinearMipmapLinearFilter;
  t.anisotropy=DAWN_MAX_ANISO; t.generateMipmaps=true;
  if(srgb) t.colorSpace=THREE.SRGBColorSpace;
  if(repeat!==1) t.repeat.set(repeat,repeat);
  return t;
}
const dawnBlob=(x,rnd,size,n,colors,rMin,rMax,aMin,aMax)=>{
  for(let i=0;i<n;i++){ const px=rnd()*size,py=rnd()*size,r=rMin+rnd()*(rMax-rMin);
    const gr=x.createRadialGradient(px,py,0,px,py,r);
    const col=colors[(rnd()*colors.length)|0];
    gr.addColorStop(0,col+(aMin+rnd()*(aMax-aMin)).toFixed(2)+')');
    gr.addColorStop(1,col+'0)');
    x.fillStyle=gr; x.beginPath(); x.arc(px,py,r,0,6.29); x.fill(); } };
// Near-white detail so terrain vertex colours still drive the hue.
const grassTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#dfe3d2'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,110,['rgba(132,152,102,','rgba(176,186,146,','rgba(168,150,110,'],26,110,.12,.34);
  dawnBlob(x,rnd,S,50,['rgba(150,128,88,','rgba(120,150,92,'],14,54,.08,.22); // worn dirt
  for(let i=0;i<14000;i++){ // soft grass strokes
    const px=rnd()*S,py=rnd()*S,len=4+rnd()*9,lean=(rnd()-.5)*4;
    x.strokeStyle=['rgba(74,104,56,','rgba(98,130,70,','rgba(58,92,48,','rgba(128,152,88,'][(rnd()*4)|0]
      +(.25+rnd()*.5).toFixed(2)+')';
    x.lineWidth=1+rnd()*1.4; x.beginPath(); x.moveTo(px,py);
    x.quadraticCurveTo(px+lean*.4,py-len*.6,px+lean,py-len); x.stroke(); }
  for(let i=0;i<260;i++){ x.fillStyle='rgba(150,142,126,'+(.15+rnd()*.3)+')';
    x.beginPath(); x.ellipse(rnd()*S,rnd()*S,1+rnd()*2.6,1+rnd()*1.8,rnd()*3,0,6.29); x.fill(); }
},{repeat:150});
const dirtTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#8a6b48'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,120,['rgba(112,84,54,','rgba(158,124,84,','rgba(96,72,46,','rgba(176,148,104,'],24,110,.14,.34);
  for(let i=0;i<2400;i++){ const px=rnd()*S,py=rnd()*S,r=.8+rnd()*3.2;
    x.fillStyle=['rgba(70,52,34,','rgba(190,164,124,','rgba(140,132,118,'][(rnd()*3)|0]+(.2+rnd()*.45)+')';
    x.beginPath(); x.ellipse(px,py,r,r*.7,rnd()*3,0,6.29); x.fill(); }
  x.lineWidth=1.2;
  for(let i=0;i<46;i++){ x.strokeStyle='rgba(66,48,30,'+(.12+rnd()*.2)+')';
    let px=rnd()*S,py=rnd()*S; x.beginPath(); x.moveTo(px,py);
    for(let k=0;k<5;k++){ px+=(rnd()-.5)*46; py+=(rnd()-.5)*46; x.lineTo(px,py); } x.stroke(); }
},{repeat:5});
const woodTex=dawnTexture(512,(x,S,rnd)=>{
  const rows=5,rh=S/rows;
  for(let r=0;r<rows;r++){
    const base=['#b08254','#a87a4c','#ba8a5c','#9d7146','#b58558'][r];
    const gr=x.createLinearGradient(0,r*rh,0,(r+1)*rh);
    gr.addColorStop(0,base); gr.addColorStop(.5,'#c39a68'); gr.addColorStop(1,base);
    x.fillStyle=gr; x.fillRect(0,r*rh,S,rh);
    for(let i=0;i<64;i++){ // long smooth grain
      const gy=r*rh+rnd()*rh, amp=1+rnd()*3.4, ph=rnd()*9;
      x.strokeStyle=(rnd()<.5?'rgba(120,80,44,':'rgba(224,184,132,')+(.10+rnd()*.26)+')';
      x.lineWidth=.8+rnd()*1.8; x.beginPath();
      for(let px=0;px<=S;px+=16){ const py=gy+Math.sin(px*.02+ph)*amp;
        px===0?x.moveTo(px,py):x.lineTo(px,py); } x.stroke(); }
    for(let k=0;k<2;k++){ if(rnd()<.45) continue; // knot
      const kx=rnd()*S,ky=r*rh+rh*(.3+rnd()*.4);
      for(let rr=9;rr>1;rr-=2){ x.strokeStyle='rgba(96,62,34,'+(.16+(9-rr)*.05)+')';
        x.lineWidth=1.4; x.beginPath(); x.ellipse(kx,ky,rr*1.7,rr,0,0,6.29); x.stroke(); } }
    x.fillStyle='rgba(52,34,18,.85)'; x.fillRect(0,(r+1)*rh-2.4,S,2.4); // plank gap
    x.fillStyle='rgba(255,230,190,.28)'; x.fillRect(0,r*rh,S,1.6);      // top bevel light
    for(const nx of [26,S-26]){ // nail heads
      const ny=r*rh+rh/2, ng=x.createRadialGradient(nx-1,ny-1,0,nx,ny,4.4);
      ng.addColorStop(0,'#d8dde2'); ng.addColorStop(.6,'#6d747c'); ng.addColorStop(1,'#33383e');
      x.fillStyle=ng; x.beginPath(); x.arc(nx,ny,4.2,0,6.29); x.fill(); }
  }
});
const barkTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#6e4c2e'; x.fillRect(0,0,S,S);
  for(let i=0;i<340;i++){ const px=rnd()*S,w=3+rnd()*11;
    x.strokeStyle=['rgba(52,34,18,','rgba(138,100,62,','rgba(92,62,36,'][(rnd()*3)|0]+(.25+rnd()*.5)+')';
    x.lineWidth=w; x.beginPath(); x.moveTo(px,-10);
    x.bezierCurveTo(px+(rnd()-.5)*26,S*.33,px+(rnd()-.5)*26,S*.66,px+(rnd()-.5)*18,S+10); x.stroke(); }
  dawnBlob(x,rnd,S,40,['rgba(96,120,66,'],10,44,.05,.16); // moss
},{repeat:2});
const rockTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#92969b'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,150,['rgba(116,121,128,','rgba(168,172,176,','rgba(96,102,110,','rgba(150,142,128,'],22,120,.14,.36);
  for(let i=0;i<70;i++){ x.strokeStyle='rgba(70,76,84,'+(.10+rnd()*.24)+')';
    x.lineWidth=.8+rnd()*1.6; let px=rnd()*S,py=rnd()*S; x.beginPath(); x.moveTo(px,py);
    for(let k=0;k<4;k++){ px+=(rnd()-.5)*90; py+=(rnd()-.5)*90; x.lineTo(px,py); } x.stroke(); }
  for(let i=0;i<1800;i++){ x.fillStyle='rgba('+(rnd()<.5?'60,66,72':'205,210,214')+','+(.08+rnd()*.2)+')';
    x.beginPath(); x.arc(rnd()*S,rnd()*S,.7+rnd()*2,0,6.29); x.fill(); }
},{repeat:2});
const roofTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#8d8d90'; x.fillRect(0,0,S,S); // light grey; material colour tints it
  const rows=7,cols=6,rh=S/rows,cw=S/cols;
  for(let r=0;r<rows;r++) for(let c=-1;c<cols;c++){
    const px=c*cw+(r%2?cw/2:0),py=r*rh, tone=150+((rnd()*46)|0);
    const gr=x.createLinearGradient(px,py,px,py+rh);
    gr.addColorStop(0,'rgb('+(tone+34)+','+(tone+30)+','+(tone+28)+')');
    gr.addColorStop(.82,'rgb('+tone+','+(tone-4)+','+(tone-6)+')');
    gr.addColorStop(1,'rgb('+(tone-58)+','+(tone-60)+','+(tone-58)+')');
    x.fillStyle=gr;
    x.beginPath(); x.roundRect(px+2,py+2,cw-4,rh+10,7); x.fill();
    x.fillStyle='rgba(40,38,40,.35)'; x.fillRect(px+2,py+rh-3,cw-4,3); }
  dawnBlob(x,rnd,S,36,['rgba(110,124,92,'],12,54,.04,.13); // mossy weathering
},{repeat:3});
const concreteTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#c9cbc8'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,130,['rgba(168,170,166,','rgba(218,219,214,','rgba(146,148,144,','rgba(186,178,162,'],26,120,.10,.28);
  for(let i=0;i<5200;i++){ x.fillStyle='rgba('+(rnd()<.5?'110,112,108':'238,239,234')+','+(.06+rnd()*.16)+')';
    x.beginPath(); x.arc(rnd()*S,rnd()*S,.6+rnd()*1.7,0,6.29); x.fill(); }
  x.strokeStyle='rgba(120,122,118,.5)'; x.lineWidth=2.4;
  x.strokeRect(1,1,S-2,S-2); // expansion joint
},{repeat:2});

const asphaltTex=dawnTexture(512,(x,S,rnd)=>{ // worn asphalt: aggregate, patches, cracks, tar seams
  x.fillStyle='#43474d'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,120,['rgba(52,56,62,','rgba(78,82,88,','rgba(62,64,66,','rgba(88,86,80,'],26,130,.16,.38);
  dawnBlob(x,rnd,S,26,['rgba(34,36,40,'],40,120,.20,.42); // dark repair patches
  for(let i=0;i<15000;i++){ // exposed aggregate grain
    x.fillStyle=['rgba(24,26,30,','rgba(150,154,158,','rgba(104,108,112,','rgba(178,176,168,'][(rnd()*4)|0]
      +(.14+rnd()*.4)+')';
    x.beginPath(); x.arc(rnd()*S,rnd()*S,.6+rnd()*1.9,0,6.29); x.fill(); }
  for(let i=0;i<34;i++){ // cracks
    x.strokeStyle='rgba(18,19,22,'+(.28+rnd()*.4)+')'; x.lineWidth=.8+rnd()*1.6;
    let px=rnd()*S,py=rnd()*S; x.beginPath(); x.moveTo(px,py);
    for(let k=0;k<6;k++){ px+=(rnd()-.5)*70; py+=(rnd()-.5)*70; x.lineTo(px,py); } x.stroke(); }
  for(let i=0;i<7;i++){ // tar seams
    x.strokeStyle='rgba(16,17,20,.55)'; x.lineWidth=3+rnd()*4;
    const py=rnd()*S; x.beginPath(); x.moveTo(0,py);
    x.bezierCurveTo(S*.3,py+(rnd()-.5)*36,S*.7,py+(rnd()-.5)*36,S,py+(rnd()-.5)*20); x.stroke(); }
  for(let i=0;i<900;i++){ // dust / dirt wash near edges of tile
    x.fillStyle='rgba(150,130,96,'+(.05+rnd()*.14)+')';
    x.beginPath(); x.arc(rnd()*S,rnd()*S,1+rnd()*4,0,6.29); x.fill(); }
});
const paintTex=dawnTexture(512,(x,S,rnd)=>{ // worn road paint (near-white, tinted)
  x.fillStyle='#f2efe4'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,70,['rgba(196,192,178,','rgba(220,216,202,','rgba(168,164,150,'],20,90,.18,.4);
  for(let i=0;i<5200;i++){ x.fillStyle='rgba('+(rnd()<.5?'90,92,94':'250,248,240')+','+(.10+rnd()*.3)+')';
    x.beginPath(); x.arc(rnd()*S,rnd()*S,.6+rnd()*2.2,0,6.29); x.fill(); }
  for(let i=0;i<26;i++){ x.strokeStyle='rgba(80,82,84,'+(.16+rnd()*.3)+')';
    x.lineWidth=.8+rnd()*1.4; let px=rnd()*S,py=rnd()*S; x.beginPath(); x.moveTo(px,py);
    for(let k=0;k<4;k++){ px+=(rnd()-.5)*56; py+=(rnd()-.5)*56; x.lineTo(px,py); } x.stroke(); }
});
const fabricTex=dawnTexture(512,(x,S,rnd)=>{ // near-white weave; tinted by outfit colour
  x.fillStyle='#f4f2ee'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,60,['rgba(214,210,202,','rgba(232,228,220,'],30,110,.10,.24);
  x.lineWidth=1;
  for(let i=0;i<S;i+=3){ x.strokeStyle='rgba(120,116,108,'+(i%6?'.07':'.13')+')';
    x.beginPath(); x.moveTo(i,0); x.lineTo(i,S); x.stroke();
    x.beginPath(); x.moveTo(0,i); x.lineTo(S,i); x.stroke(); }
},{repeat:2});
const camoTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#6d7350'; x.fillRect(0,0,S,S);
  const cols=['rgba(84,94,58,','rgba(122,116,80,','rgba(66,76,48,','rgba(146,132,96,','rgba(96,88,62,'];
  for(let i=0;i<190;i++){ const px=rnd()*S,py=rnd()*S,r=14+rnd()*46;
    x.fillStyle=cols[(rnd()*cols.length)|0]+(.55+rnd()*.4)+')';
    x.beginPath(); // smooth organic blotch
    for(let a=0;a<=6.3;a+=.55){ const rr=r*(0.72+0.4*Math.sin(a*3+px));
      const vx=px+Math.cos(a)*rr*1.35,vy=py+Math.sin(a)*rr*.8;
      a===0?x.moveTo(vx,vy):x.lineTo(vx,vy); }
    x.closePath(); x.fill(); }
  x.lineWidth=1;
  for(let i=0;i<S;i+=3){ x.strokeStyle='rgba(40,44,30,.08)';
    x.beginPath(); x.moveTo(i,0); x.lineTo(i,S); x.stroke(); }
});
const leafTex=dawnTexture(512,(x,S,rnd)=>{ // clustered leaves, light so tint works
  x.fillStyle='#cfdcbc'; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,80,['rgba(140,170,110,','rgba(190,210,150,','rgba(110,146,88,'],26,96,.16,.34);
  for(let i=0;i<2600;i++){ const px=rnd()*S,py=rnd()*S,a=rnd()*6.29,l=5+rnd()*9;
    x.save(); x.translate(px,py); x.rotate(a);
    x.fillStyle=['rgba(96,150,74,','rgba(132,182,96,','rgba(74,124,60,','rgba(170,204,124,'][(rnd()*4)|0]
      +(.35+rnd()*.5)+')';
    x.beginPath(); x.ellipse(0,0,l,l*.42,0,0,6.29); x.fill(); x.restore(); }
},{repeat:2});
const canopyTex=dawnTexture(512,(x,S,rnd)=>{ // leaf clusters w/ alpha gaps
  x.clearRect(0,0,S,S);
  for(let c=0;c<46;c++){ const cx=rnd()*S,cy=rnd()*S,cr=34+rnd()*72;
    for(let i=0;i<130;i++){ const a=rnd()*6.29,d=Math.sqrt(rnd())*cr;
      const px=cx+Math.cos(a)*d,py=cy+Math.sin(a)*d*.82,l=6+rnd()*11;
      x.save(); x.translate(px,py); x.rotate(rnd()*6.29);
      x.fillStyle=['rgba(62,94,52,','rgba(84,118,64,','rgba(52,82,46,','rgba(112,140,84,','rgba(138,158,102,'][(rnd()*5)|0]
        +(.75+rnd()*.25)+')';
      x.beginPath(); x.ellipse(0,0,l,l*.4,0,0,6.29); x.fill(); x.restore(); } }
},{repeat:2});
const hairTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#e8e2da'; x.fillRect(0,0,S,S);
  for(let i=0;i<900;i++){ const px=rnd()*S;
    x.strokeStyle='rgba('+(rnd()<.5?'120,108,96':'250,246,240')+','+(.14+rnd()*.3)+')';
    x.lineWidth=.8+rnd()*1.6; x.beginPath(); x.moveTo(px,-8);
    x.bezierCurveTo(px+(rnd()-.5)*22,S*.35,px+(rnd()-.5)*22,S*.7,px+(rnd()-.5)*14,S+8); x.stroke(); }
},{repeat:2});
const waterBumpTex=dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle='#808080'; x.fillRect(0,0,S,S);
  for(let i=0;i<420;i++){ const py=rnd()*S,len=40+rnd()*170,px=rnd()*S;
    const gr=x.createLinearGradient(px,py,px+len,py);
    const tone=rnd()<.5?'255,255,255':'0,0,0';
    gr.addColorStop(0,'rgba('+tone+',0)');
    gr.addColorStop(.5,'rgba('+tone+','+(.10+rnd()*.22)+')');
    gr.addColorStop(1,'rgba('+tone+',0)');
    x.strokeStyle=gr; x.lineWidth=1.4+rnd()*3.4; x.beginPath();
    x.moveTo(px,py); x.quadraticCurveTo(px+len/2,py+(rnd()-.5)*9,px+len,py); x.stroke(); }
},{repeat:7,srgb:false});
// Alpha grass-blade card for instanced tufts (smooth tapered blades).
const grassBladeTex=dawnTexture(512,(x,S,rnd)=>{
  x.clearRect(0,0,S,S);
  for(let i=0;i<150;i++){
    const bx=S*.08+rnd()*S*.84, h=S*(.42+rnd()*.55), w=5+rnd()*8,
      lean=(rnd()-.5)*S*.34, tone=rnd();
    const gr=x.createLinearGradient(0,S,0,S-h);
    gr.addColorStop(0,'rgba(44,72,36,1)');
    gr.addColorStop(.6,tone<.5?'rgba(78,112,56,1)':'rgba(96,130,66,1)');
    gr.addColorStop(1,tone<.3?'rgba(168,182,116,1)':'rgba(128,158,92,1)');
    x.fillStyle=gr; x.beginPath();
    x.moveTo(bx-w,S);
    x.quadraticCurveTo(bx-w*.55,S-h*.55,bx+lean,S-h);
    x.quadraticCurveTo(bx+w*.55,S-h*.55,bx+w,S);
    x.closePath(); x.fill(); }
});
grassBladeTex.wrapS=grassBladeTex.wrapT=THREE.ClampToEdgeWrapping;
const dawnTextures={grassTex,dirtTex,woodTex,barkTex,rockTex,roofTex,concreteTex,
  fabricTex,camoTex,leafTex,canopyTex,hairTex,waterBumpTex,grassBladeTex,asphaltTex,paintTex};
// legacy helper kept for any older call sites
function noiseTexture(base,speck){ return dawnTexture(512,(x,S,rnd)=>{
  x.fillStyle=base; x.fillRect(0,0,S,S);
  dawnBlob(x,rnd,S,90,speck.map(c=>{ const n=parseInt(c.slice(1),16);
    return 'rgba('+((n>>16)&255)+','+((n>>8)&255)+','+(n&255)+','; }),20,110,.12,.3); }); }

// ---------- terrain ----------
const gauss=(x,z,cx,cz,r)=>Math.exp(-((x-cx)**2+(z-cz)**2)/(r*r));
function terrainH(x,z){
  const dLake = Math.hypot(x-LAKE.x,z-LAKE.z);
  const dPond = Math.hypot(x-POND.x,z-POND.z);
  let h = Math.sin(x*.045)*Math.cos(z*.05)*2.2 + Math.sin(x*.013+2)*Math.cos(z*.017)*4.5
        + Math.sin(x*.006-1)*Math.cos(z*.008+3)*5;
  const dCenter = Math.hypot(x,z);
  h *= clamp((dCenter-14)/40,.12,1);                       // flat home meadow
  h += gauss(x,z,-52,-182,72)*17 + gauss(x,z,-118,-150,46)*10
     + gauss(x,z,20,-210,52)*11;                           // 曙光丘陵
  h += gauss(x,z,-150,-46,80)*3.2;                         // forest rise
  h -= gauss(x,z,158,-96,70)*1.6;                          // flower meadow dip
  const townD=Math.hypot(x-152,z-142);                     // flatten town
  if(townD<62) h=THREE.MathUtils.lerp(1.2,h,clamp((townD-34)/28,0,1));
  const meadowD=Math.hypot(x+38,z-168);
  if(meadowD<66) h=THREE.MathUtils.lerp(.6,h,clamp((meadowD-38)/28,0,1));
  if(dLake<LAKE.r+9) h = THREE.MathUtils.lerp(-2.4,h,clamp((dLake-LAKE.r+4)/13,0,1)); // lake bowl
  if(dPond<POND.r+10) h = THREE.MathUtils.lerp(-2.2,h,clamp((dPond-POND.r+4)/14,0,1)); // 蘆葦湖
  const dSea=Math.hypot(x-SEA.x,z-SEA.z);
  if(dSea<SEA.r+16) h = THREE.MathUtils.lerp(-3.4,h,clamp((dSea-SEA.r+8)/24,0,1)); // 海灣
  const rwD=Math.max(Math.abs(x-RUNWAY.x)-RUNWAY.len/2,Math.abs(z-RUNWAY.z)-RUNWAY.wid/2);
  if(rwD<26) h = THREE.MathUtils.lerp(.55,h,clamp(rwD/26,0,1)); // 跑道整平
  // ---- 1.8.0 outer ring terrain ----
  h += gauss(x,z,-336,-268,88)*30 + gauss(x,z,-392,-316,54)*20
     + gauss(x,z,-272,-222,48)*14;                              // 雪峰山
  h += gauss(x,z,338,-298,84)*3.4;                              // 沙漠緩丘
  h -= gauss(x,z,338,-298,26)*2.6;                              // 綠洲水窪
  h += gauss(x,z,72,-428,76)*9 + gauss(x,z,128,-398,44)*6;      // 溫泉谷
  h -= gauss(x,z,72,-428,20)*2.2;                               // 溫泉池
  h += gauss(x,z,-398,150,82)*5.5;                              // 竹林溪谷
  h -= gauss(x,z,-398,150,30)*2.0;
  const portD=Math.hypot(x-428,z-176);                          // 漁村港口整平
  if(portD<84) h=THREE.MathUtils.lerp(.8,h,clamp((portD-46)/38,0,1));
  h += gauss(x,z,306,372,84)*7.5;                               // 楓葉谷
  const ruinsD=Math.hypot(x+286,z-392);                         // 古城台地
  if(ruinsD<88) h=THREE.MathUtils.lerp(2.4,h,clamp((ruinsD-48)/40,0,1));
  h += gauss(x,z,36,448,80)*2.6;                                // 大草原
  const edge = clamp((Math.hypot(x,z)-492)/46,0,1); h += edge*edge*26; // rim mountains
  return h;
}

// ---- 2.0.0 road network: graded beds + conforming ribbons ----
// Path constants live here (before the terrain mesh) so groundH() can grade
// the terrain toward each road's smoothed bed profile: cut through rises,
// fill over dips, causeway over water. The ribbon then sits on that bed.
const RING_ROAD_PTS=[];
for(let i=0;i<72;i++){ const a=i/72*Math.PI*2;
  RING_ROAD_PTS.push([Math.cos(a)*62,Math.sin(a)*52]); }
const ROAD_LINES=[
  [[52,18],[104,74],[146,128]],          // home -> 小鎮遺跡
  [[-52,-14],[-104,-32],[-142,-44]],     // home -> 霧松森林
  [[-18,-52],[-38,-118],[-50,-168]],     // home -> 曙光丘陵
  [[54,-30],[108,-64],[148,-88]],        // home -> 花海草原
  [[-46,38],[-108,84],[-152,116]],       // home -> 蘆葦湖
  [[-8,54],[-24,112],[-36,154]],         // home -> 南邊牧場
  [[-142,-44],[-104,-118],[-58,-168]],   // forest -> hills
  [[148,-88],[162,10],[154,124]],        // flower -> town (east coast road)
  [[-152,116],[-104,150],[-48,162]],     // pond -> meadow
  [[-142,-44],[-238,-152],[-322,-252]],  // forest -> 雪峰山
  [[148,-88],[242,-192],[326,-284]],     // flower -> 沙漠綠洲
  [[-50,-168],[-6,-300],[62,-410]],      // hills -> 溫泉谷
  [[-152,116],[-278,138],[-384,148]],    // pond -> 竹林溪谷
  [[154,124],[292,152],[414,172]],       // town -> 漁村港口
  [[154,124],[232,252],[296,356]],       // town -> 楓葉谷
  [[-48,162],[-168,282],[-272,378]],     // meadow -> 古城遺跡
  [[-36,154],[-6,302],[30,430]],         // meadow -> 大草原
  [[326,-284],[196,-386],[80,-418]],     // desert -> onsen (north link)
  [[414,172],[372,276],[306,360]],       // port -> maple (east link)
  [[-384,148],[-352,272],[-292,380]],    // bamboo -> ruins (west link)
  [[296,356],[168,424],[44,442]],        // maple -> prairie
  [[30,430],[-140,428],[-272,392]],      // prairie -> ruins
];
const HIGHWAY=[];
for(let i=0;i<140;i++){ const a=i/140*Math.PI*2;
  HIGHWAY.push([Math.cos(a)*212,Math.sin(a)*196]); }
const HIGHWAY2=[];
for(let i=0;i<200;i++){ const a=i/200*Math.PI*2;
  HIGHWAY2.push([Math.cos(a)*408,Math.sin(a)*392]); }
const CONNECTOR_LINES=[
  [[206,-4],[308,-2],[402,-2]],[[-206,6],[-308,4],[-402,4]],
  [[-4,-192],[-2,-296],[0,-388]],[[8,192],[10,296],[12,388]],
  [[150,-140],[286,-272]],[[150,140],[288,274]],
  [[-150,-140],[-288,-274]],[[-150,140],[-288,274]],
  [[62,0],[130,-6],[206,-4]],[[-62,0],[-132,10],[-206,6]],
  [[0,-52],[-8,-126],[-4,-192]],[[6,52],[14,128],[8,192]],
];
const ROAD_PATHS=[
  {pts:RING_ROAD_PTS,width:5.6,closed:true,smooth:false,lift:.09,paint:'yellow',kind:'ring'},
  ...ROAD_LINES.map(pts=>({pts,width:5.8,closed:false,smooth:true,lift:.095,paint:'yellow',kind:'line'})),
  {pts:HIGHWAY,width:8.8,closed:true,smooth:false,lift:.105,paint:'white',kind:'highway'},
  {pts:HIGHWAY2,width:9.4,closed:true,smooth:false,lift:.11,paint:'white',kind:'highway'},
  ...CONNECTOR_LINES.map(pts=>({pts,width:7.2,closed:false,smooth:true,lift:.1,paint:'white',kind:'connector'})),
];
const ROAD_CROWN=.045;
for(const path of ROAD_PATHS){
  path.samples=roadSamplePath(path.pts,{closed:path.closed,
    step:path.width>=8?3.4:2.8,smooth:path.smooth});
  const bed=roadProfileHeights(path.samples,terrainH,{closed:path.closed});
  path.samples.forEach((sm,i)=>{
    sm.bed=bed[i];
    // causeway deck where the road crosses water (lake / pond / sea)
    for(const w of [{...LAKE,level:.12},{...POND,level:.1},{...SEA,level:.08}])
      if(Math.hypot(sm.x-w.x,sm.z-w.z)<w.r+2) sm.bed=Math.max(sm.bed,w.level+.42);
  });
  // iterate grade-limit <-> cut/fill cap so neither cliffs nor 15m trenches
  let graded=path.samples.map(sm=>sm.bed);
  for(let iter=0;iter<14;iter++){
    graded=roadGradeLimit(path.samples,graded,{closed:path.closed});
    graded=graded.map((v,i)=>{ const sm=path.samples[i],raw=terrainH(sm.x,sm.z);
      let lo=raw-2.6; const hi=raw+2.6;
      for(const w of [{...LAKE,level:.12},{...POND,level:.1},{...SEA,level:.08}]){
        const wd=Math.hypot(sm.x-w.x,sm.z-w.z);
        if(wd<w.r+18){ // ramp up to causeway deck before the shoreline
          const k=clamp((w.r+18-wd)/20,0,1), smK=k*k*(3-2*k);
          lo=Math.max(lo,lo+(w.level+.42-lo)*smK); } }
      return Math.max(lo,Math.min(hi,v)); });
  }
  path.samples.forEach((sm,i)=>{ sm.bed=graded[i]; });
  path.segments=roadSurfaceSegments(path.samples,path.width,path.lift,ROAD_CROWN,path.closed);
}
// spatial grid over road segments (grading, surface height, nearRoad)
const ROAD_SEG_GRID=new Map(), ROAD_SEG_CELL=16;
for(const path of ROAD_PATHS) for(const sg of path.segments){
  const pad=sg.width/2+3.4;
  const x0=Math.floor((Math.min(sg.ax,sg.bx)-pad)/ROAD_SEG_CELL),
        x1=Math.floor((Math.max(sg.ax,sg.bx)+pad)/ROAD_SEG_CELL),
        z0=Math.floor((Math.min(sg.az,sg.bz)-pad)/ROAD_SEG_CELL),
        z1=Math.floor((Math.max(sg.az,sg.bz)+pad)/ROAD_SEG_CELL);
  for(let cx=x0;cx<=x1;cx++) for(let cz=z0;cz<=z1;cz++){
    const k=cx+','+cz;
    if(!ROAD_SEG_GRID.has(k)) ROAD_SEG_GRID.set(k,[]);
    ROAD_SEG_GRID.get(k).push(sg);
  }
}
function roadSegCandidates(x,z){
  return ROAD_SEG_GRID.get(Math.floor(x/ROAD_SEG_CELL)+','+Math.floor(z/ROAD_SEG_CELL))||[];
}
// nearest road bed at a point: {bed,width,lat} or null
function roadBedAt(x,z){
  let best=null;
  for(const sg of roadSegCandidates(x,z)){
    const dx=sg.bx-sg.ax,dz=sg.bz-sg.az,len2=dx*dx+dz*dz||1;
    const t=clamp(((x-sg.ax)*dx+(z-sg.az)*dz)/len2,0,1);
    const lat=Math.hypot(x-(sg.ax+dx*t),z-(sg.az+dz*t));
    if(lat>sg.width/2+3.4) continue;
    const bedY=sg.bedA+(sg.bedB-sg.bedA)*t;
    if(!best||lat<best.lat) best={bed:bedY,width:sg.width,lat};
  }
  return best;
}
// deck height for player / vehicles (null off-road)
function roadSurfaceH(x,z){
  return roadSurfaceAtSegments(roadSegCandidates(x,z),x,z,groundH);
}
function groundH(x,z){
  const t=terrainH(x,z), rb=roadBedAt(x,z);
  if(!rb) return t;
  const half=rb.width/2;
  if(rb.lat<=half+.7) return rb.bed;                 // graded bed under deck
  if(rb.lat>=half+3.4) return t;
  const k=(rb.lat-half-.7)/2.7, sm=k*k*(3-2*k);      // embankment shoulder blend
  return rb.bed+(t-rb.bed)*sm;
}
{
  const geo = new THREE.PlaneGeometry(1180,1180,240,240); geo.rotateX(-Math.PI/2);
  const pos = geo.attributes.position, colors=[];
  const cGrass=new THREE.Color(0x5a7a44),cGrass2=new THREE.Color(0x74925a),cSand=new THREE.Color(0xcbb489),
        cRock=new THREE.Color(0x7e8286),cDeep=new THREE.Color(0x3d5c34),
        cForest=new THREE.Color(0x35543a),cFlower=new THREE.Color(0x7f9c5c),
        cPink=new THREE.Color(0xc99aab),cTown=new THREE.Color(0xa79a7e),
        cMeadow=new THREE.Color(0x8a9c5c),cDirt=new THREE.Color(0x84684a),
        cDry=new THREE.Color(0xa39a62),cSnow=new THREE.Color(0xe8edf2),
        cSandD=new THREE.Color(0xd4b57e),cBamboo=new THREE.Color(0x4c7f56),
        cMaple=new THREE.Color(0xa96a42),cStone=new THREE.Color(0xa3987e),
        cPrairie=new THREE.Color(0x9aa864),tmp=new THREE.Color();
  // worn dirt paths: home camp <-> facilities/lake, town plaza spokes
  const pathSegs=[[[0,2],[4,6]],[[4,6],[7.5,9.5]],[[0,2],[-10,-7]],[[0,2],[12,14]],
    [[0,2],[-15,16]],[[2,4],[19,-12]],[[6,8],[20,22]],[[152,146],[146,136]],
    [[152,146],[140,158]],[[152,146],[164,160]],[[152,146],[152,132]]];
  const segDist=(x,z,[ax,az],[bx,bz])=>{ const dx=bx-ax,dz=bz-az;
    const t=clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1),0,1);
    return Math.hypot(x-(ax+dx*t),z-(az+dz*t)); };
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i),h=groundH(x,z); pos.setY(i,h);
    const dLake=Math.hypot(x-LAKE.x,z-LAKE.z), dPond=Math.hypot(x-POND.x,z-POND.z),
          dSea=Math.hypot(x-SEA.x,z-SEA.z);
    const slope=Math.hypot(groundH(x+2.2,z)-h,groundH(x,z+2.2)-h)/2.2;
    if(h<.4&&(dLake<LAKE.r+7||dPond<POND.r+7||dSea<SEA.r+8)) tmp.copy(cSand);
    else {
      tmp.copy(cGrass).lerp(cGrass2, (Math.sin(x*1.7+z*2.3)+1)/2).lerp(cDeep,clamp(h/9,0,.5));
      const patch=Math.sin(x*.23+Math.sin(z*.19)*2.1)*Math.cos(z*.21+Math.sin(x*.17)*1.7);
      tmp.offsetHSL(patch*.012,patch*.03,patch*.028); // mottled meadow, no flat green
      tmp.lerp(cDry, clamp((Math.sin(x*.11+4)*Math.cos(z*.09)-.35),0,.6)); // dry patches
      tmp.lerp(cForest, gauss(x,z,-150,-46,74)*.75);
      tmp.lerp(cFlower, gauss(x,z,158,-96,68)*.7);
      if(gauss(x,z,158,-96,60)>.35&&Math.sin(x*2.6)*Math.cos(z*2.9)>.55) tmp.lerp(cPink,.55);
      tmp.lerp(cTown, gauss(x,z,152,142,54)*.8);
      tmp.lerp(cMeadow, gauss(x,z,-38,168,60)*.65);
      tmp.lerp(cSandD, gauss(x,z,338,-298,86)*.88);          // 沙漠
      tmp.lerp(cBamboo, gauss(x,z,-398,150,82)*.7);          // 竹林
      tmp.lerp(cMaple, gauss(x,z,306,372,84)*.62);           // 楓葉谷
      tmp.lerp(cStone, gauss(x,z,-286,392,86)*.72);          // 古城
      tmp.lerp(cPrairie, gauss(x,z,36,448,82)*.66);          // 大草原
      tmp.lerp(cSand, gauss(x,z,428,176,84)*.55);            // 漁村沙岸
      tmp.lerp(cSnow, clamp(gauss(x,z,-336,-268,92)*1.15+(h-16)/14,0,.96)); // 雪峰
      tmp.lerp(cSnow, clamp((h-24)/10,0,.9));
      tmp.lerp(cRock, clamp((slope-.55)*1.1,0,.85));       // steep = exposed rock
      tmp.lerp(cRock, clamp((h-12)/9,0,.9));               // high = rocky
      if(h<.9&&(dLake<LAKE.r+11||dPond<POND.r+11||dSea<SEA.r+13))
        tmp.lerp(cSand,clamp((.9-h)*.8,0,.75));            // soft shoreline blend
      let pd=1e9; for(const sg of pathSegs) pd=Math.min(pd,segDist(x,z,sg[0],sg[1]));
      if(pd<2.6) tmp.lerp(cDirt,clamp((2.6-pd)/2.2,0,1)*.82); // dirt path wear
      const campD=Math.hypot(x-4,z-6);
      if(campD<5) tmp.lerp(cDirt,clamp((5-campD)/4.4,0,1)*.55);
    }
    colors.push(tmp.r,tmp.g,tmp.b);
  }
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3)); geo.computeVertexNormals();
  const ground=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,
    color:0xc9cec0,map:grassTex,bumpMap:grassTex,bumpScale:.3,roughness:.97,metalness:0}));
  ground.receiveShadow=true; scene.add(ground);
  dawnQualityObjects.ground=ground;
  // soft dirt aprons around camp / town plaza / garden / parking
  const apronM=new THREE.MeshStandardMaterial({map:dirtTex,bumpMap:dirtTex,bumpScale:.1,
    roughness:1,transparent:true,opacity:.55,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1});
  for(const [ax,az,ar] of [[4,6,5.2],[152,146,8.5],[-15,17,8],[19,-13,8.6],[146,136,4.4]]){
    const rings=[0,.4,.72,1],segN=30,posA=[],uvA=[],idxA=[];
    rings.forEach(fr=>{ for(let i=0;i<segN;i++){ const a=i/segN*Math.PI*2;
      const x=ax+Math.cos(a)*ar*fr,z=az+Math.sin(a)*ar*fr;
      posA.push(x,groundH(x,z)+.045,z); uvA.push(x/5,z/5); } });
    for(let ri=0;ri<rings.length-1;ri++) for(let i=0;i<segN;i++){
      const a=ri*segN+i,b=ri*segN+(i+1)%segN; idxA.push(a,a+segN,b,b,a+segN,b+segN); }
    const ag=new THREE.BufferGeometry();
    ag.setAttribute('position',new THREE.Float32BufferAttribute(posA,3));
    ag.setAttribute('uv',new THREE.Float32BufferAttribute(uvA,2));
    ag.setIndex(idxA); ag.computeVertexNormals();
    const ap=new THREE.Mesh(ag,apronM);
    ap.receiveShadow=true; ap.renderOrder=1; scene.add(ap); }
}
// lake / pond / sea water: clearcoat sun glint + animated bump + shore foam
const dawnWaterMat=(color,opacity)=>new THREE.MeshPhysicalMaterial({color,transparent:true,
  opacity,roughness:.07,metalness:0,clearcoat:1,clearcoatRoughness:.08,
  bumpMap:waterBumpTex,bumpScale:.35,envMapIntensity:1.1});
const water = new THREE.Mesh(new THREE.CircleGeometry(LAKE.r+3.5,64),dawnWaterMat(0x2b7fb4,.74));
water.rotation.x=-Math.PI/2; water.position.set(LAKE.x,.12,LAKE.z); water.receiveShadow=true; scene.add(water);
const pondWater = new THREE.Mesh(new THREE.CircleGeometry(POND.r+3.5,64),dawnWaterMat(0x2f86a8,.74));
pondWater.rotation.x=-Math.PI/2; pondWater.position.set(POND.x,.1,POND.z);
pondWater.receiveShadow=true; scene.add(pondWater);
const seaWater=new THREE.Mesh(new THREE.CircleGeometry(SEA.r+4,72),dawnWaterMat(0x1c6ca6,.8));
seaWater.rotation.x=-Math.PI/2; seaWater.position.set(SEA.x,.08,SEA.z); seaWater.receiveShadow=true; scene.add(seaWater);
dawnQualityObjects.water=[water,pondWater,seaWater];
// pulsing foam rings at each shoreline (animated in animateDawnGraphics)
const dawnFoamRings=[];
for(const [fx,fz,fr,fy] of [[LAKE.x,LAKE.z,LAKE.r+.6,.17],[POND.x,POND.z,POND.r+.6,.15],
    [SEA.x,SEA.z,SEA.r+.8,.13],[LAKE.x,LAKE.z,LAKE.r-2.4,.16],[POND.x,POND.z,POND.r-2.4,.14]]){
  const ring=new THREE.Mesh(new THREE.RingGeometry(fr-.85,fr,72),
    new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.34,
      depthWrite:false,side:THREE.DoubleSide}));
  ring.rotation.x=-Math.PI/2; ring.position.set(fx,fy,fz); scene.add(ring);
  dawnFoamRings.push(ring);
}
dawnQualityObjects.foamRings=dawnFoamRings;
// sun sparkle points dancing on the lake + sea
let dawnWaterSparkles;
{ const pts=[],rnd=dawnRng(4242);
  for(const [cx,cz,cr,n] of [[LAKE.x,LAKE.z,LAKE.r-2,260],[POND.x,POND.z,POND.r-2,200],
      [SEA.x,SEA.z,SEA.r-4,340]])
    for(let i=0;i<n;i++){ const a=rnd()*6.29,d=Math.sqrt(rnd())*cr;
      pts.push(cx+Math.cos(a)*d,.2,cz+Math.sin(a)*d); }
  const g2=new THREE.BufferGeometry();
  g2.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));
  dawnWaterSparkles=new THREE.Points(g2,new THREE.PointsMaterial({color:0xfff3cf,
    size:.34,transparent:true,opacity:.5,depthWrite:false,blending:THREE.AdditiveBlending}));
  scene.add(dawnWaterSparkles); dawnQualityObjects.waterSparkles=dawnWaterSparkles; }
const WATER_AREAS=[{...LAKE,level:.12},{...POND,level:.1},{...SEA,level:.08}];
function waterAt(x,z){
  for(const w of WATER_AREAS) if(Math.hypot(x-w.x,z-w.z)<w.r+2) return w;
  return null;
}
// 2.0.0 road meshes: merged terrain-conforming ribbons (shoulder dirt,
// asphalt deck, worn edge lines, centre dashes, intersection discs).
// ~6 draw calls total, no floating/sunk flat boxes, no z-fighting
// (staggered lifts + polygon offset + render order).
{
  const buckets={shoulder:[],asphalt:[],paintYellow:[],paintWhite:[],disc:[]};
  const pushData=(bucket,data)=>{
    const arr=buckets[bucket],base=arr.positions?arr.positions.length/3:0;
    if(!arr.positions){ arr.positions=[];arr.uvs=[];arr.colors=[];arr.indices=[]; }
    arr.positions.push(...data.positions); arr.uvs.push(...data.uvs);
    arr.colors.push(...data.colors);
    for(const i of data.indices) arr.indices.push(i+base);
  };
  const cross7=[-.5,-.34,-.17,0,.17,.34,.5];
  const asphaltShade=[.9,.8,.94,1,.94,.8,.9];       // wheel-track darkening
  const shoulderShade=[.62,.88,1,1,.88,.62];
  for(const path of ROAD_PATHS){
    const sm=path.samples,w=path.width;
    pushData('shoulder',roadRibbonData(sm,w+3,groundH,{closed:path.closed,
      lift:.035,crown:0,cross:[-.5,-.36,-.18,0,.18,.36,.5].slice(0,6).concat(.5),
      crossColors:shoulderShade.concat(.62),minLift:.025,uScale:1/5,vScale:1/5}));
    pushData('asphalt',roadRibbonData(sm,w,groundH,{closed:path.closed,
      lift:path.lift,crown:ROAD_CROWN,cross:cross7,crossColors:asphaltShade,
      minLift:.06}));
    const paintBucket=path.paint==='yellow'?'paintYellow':'paintWhite';
    for(const side of [-1,1]) // worn edge lines
      pushData(paintBucket,roadRibbonData(sm,.18,groundH,{closed:path.closed,
        lift:path.lift+.028,crown:.004,cross:[-.5,.5],
        centerOffset:side*(w/2-.34),minLift:.09,uScale:1,vScale:1/3}));
    pushData(paintBucket,roadDashData(sm,path.kind==='highway'?.3:.26,groundH,
      {closed:path.closed,lift:path.lift+ROAD_CROWN+.03,
       dashLen:path.kind==='highway'?3:2.4,gap:path.kind==='highway'?4.4:3.4}));
  }
  // intersection discs cover ribbon seams where paths join/cross
  const junctions=[];
  for(const path of ROAD_PATHS){
    if(path.closed) continue;
    for(const end of [path.pts[0],path.pts[path.pts.length-1]]){
      const found=junctions.find(j=>Math.hypot(j.x-end[0],j.z-end[1])<7);
      if(found) found.r=Math.max(found.r,path.width/2+.6);
      else junctions.push({x:end[0],z:end[1],r:path.width/2+.6});
    }
  }
  for(const [jx,jz] of [[62,0],[-62,0],[0,-52],[6,52],[206,-4],[-206,6],
      [-4,-192],[8,192],[402,-2],[-402,4],[0,-388],[12,388]])
    if(!junctions.some(j=>Math.hypot(j.x-jx,j.z-jz)<7))
      junctions.push({x:jx,z:jz,r:4.6});
  for(const j of junctions){
    const rings=[0,.45,.78,1],segN=22,positions=[],uvs=[],colors=[],indices=[];
    rings.forEach((fr,ri)=>{
      for(let i=0;i<segN;i++){ const a=i/segN*Math.PI*2;
        const x=j.x+Math.cos(a)*j.r*fr,z=j.z+Math.sin(a)*j.r*fr;
        const lift=ri===rings.length-1?.1:.165;    // feathered rim
        positions.push(x,groundH(x,z)+lift,z);
        uvs.push((x-j.x)/6,(z-j.z)/6); colors.push(.96,.96,.96); }
    });
    for(let ri=0;ri<rings.length-1;ri++) for(let i=0;i<segN;i++){
      const a=ri*segN+i,b=ri*segN+(i+1)%segN,c=a+segN,d=b+segN;
      indices.push(a,c,b,b,c,d);
    }
    pushData('disc',{positions,uvs,colors,indices});
  }
  const roadMats={
    shoulder:new THREE.MeshStandardMaterial({map:dirtTex,bumpMap:dirtTex,
      bumpScale:.12,roughness:1,vertexColors:true,transparent:true,opacity:.92,
      depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}),
    asphalt:new THREE.MeshStandardMaterial({map:asphaltTex,bumpMap:asphaltTex,
      bumpScale:.14,roughness:.94,metalness:0,vertexColors:true,
      polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}),
    paintYellow:new THREE.MeshStandardMaterial({color:0xe8c84a,map:paintTex,
      roughness:.62,vertexColors:true,polygonOffset:true,
      polygonOffsetFactor:-4,polygonOffsetUnits:-4}),
    paintWhite:new THREE.MeshStandardMaterial({color:0xf4f1e6,map:paintTex,
      roughness:.62,vertexColors:true,polygonOffset:true,
      polygonOffsetFactor:-4,polygonOffsetUnits:-4}),
    disc:new THREE.MeshStandardMaterial({map:asphaltTex,bumpMap:asphaltTex,
      bumpScale:.12,roughness:.94,vertexColors:true,polygonOffset:true,
      polygonOffsetFactor:-3,polygonOffsetUnits:-3}),
  };
  const roadMeshes={};
  const renderOrder={shoulder:1,asphalt:2,disc:3,paintYellow:4,paintWhite:4};
  for(const [name,data] of Object.entries(buckets)){
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(data.positions,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(data.uvs,2));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(data.colors,3));
    geo.setIndex(data.indices); geo.computeVertexNormals();
    const mesh=new THREE.Mesh(geo,roadMats[name]);
    mesh.receiveShadow=true; mesh.frustumCulled=false;
    mesh.renderOrder=renderOrder[name];
    scene.add(mesh); roadMeshes[name]=mesh;
  }
  dawnQualityObjects.roads={...roadMeshes,
    vertexCount:buckets.asphalt.positions.length/3,
    pathCount:ROAD_PATHS.length};
  // guardrail posts + streetlights along the inner highway (instanced)
  const postI=new THREE.InstancedMesh(new THREE.BoxGeometry(.16,.75,.16),
    new THREE.MeshStandardMaterial({color:0xb9c2cc,metalness:.6,roughness:.4}),HIGHWAY.length*2);
  const railMat=new THREE.MeshStandardMaterial({color:0xaeb8c2,metalness:.65,roughness:.38});
  const railI=new THREE.InstancedMesh(new THREE.BoxGeometry(.07,.3,1),railMat,HIGHWAY.length*2);
  const poleI=new THREE.InstancedMesh(new THREE.CylinderGeometry(.07,.09,5.6,6),
    new THREE.MeshStandardMaterial({color:0x4a5568,metalness:.6,roughness:.5}),70);
  const headI=new THREE.InstancedMesh(new THREE.BoxGeometry(.9,.14,.3),
    new THREE.MeshBasicMaterial({color:0xffe9b0}),70);
  const m4=new THREE.Matrix4(),q4=new THREE.Quaternion(),e4=new THREE.Euler(),
        v4=new THREE.Vector3(),sc4=new THREE.Vector3();
  let pi=0,li=0;
  HIGHWAY.forEach(([x,z],i)=>{
    const [nx,nz]=HIGHWAY[(i+1)%HIGHWAY.length];
    const ang=Math.atan2(nx-x,nz-z), px=Math.cos(ang), pz=-Math.sin(ang);
    const segLen=Math.hypot(nx-x,nz-z);
    for(const side of [-5.1,5.1]){
      const gx=x+px*side,gz=z+pz*side,gy=groundH(gx,gz);
      m4.makeRotationY(ang); m4.setPosition(gx,gy+.38,gz);
      postI.setMatrixAt(pi,m4);
      e4.set(0,ang,0); q4.setFromEuler(e4);
      m4.compose(v4.set(gx+px*Math.sign(side)*.08,gy+.66,gz+pz*Math.sign(side)*.08),
        q4,sc4.set(1,1,segLen+.15));
      railI.setMatrixAt(pi,m4); pi++;
    }
    if(i%2===0&&li<70){
      const lx=x+px*5.9,lz=z+pz*5.9,ly=groundH(lx,lz);
      m4.identity(); m4.setPosition(lx,ly+2.8,lz); poleI.setMatrixAt(li,m4);
      m4.makeRotationY(ang); m4.setPosition(lx-px*.5,ly+5.6,lz-pz*.5); headI.setMatrixAt(li,m4);
      li++;
    }
  });
  poleI.count=headI.count=li;
  postI.castShadow=railI.castShadow=true;
  scene.add(postI,railI,poleI,headI);
}
const GAS_STATIONS=[{x:24,z:-16,name:'湖邊加油站'},{x:138,z:118,name:'小鎮加油站'},
  {x:404,z:150,name:'漁村加油站'},{x:-262,z:368,name:'古城加油站'},
  {x:312,z:-272,name:'綠洲加油站'},{x:-368,z:128,name:'竹林加油站'}];
function nearRoad(x,z){
  const rb=roadBedAt(x,z);
  return !!rb&&rb.lat<=rb.width/2+1.1;
}

// ---------- materials / builders ----------
const M = {
  wood:new THREE.MeshStandardMaterial({color:0xe6cda6,map:woodTex,bumpMap:woodTex,bumpScale:.08,roughness:.82}),
  woodDark:new THREE.MeshStandardMaterial({color:0x8a6844,map:barkTex,bumpMap:barkTex,bumpScale:.12,roughness:.9}),
  plank:new THREE.MeshStandardMaterial({color:0xffffff,map:woodTex,bumpMap:woodTex,bumpScale:.08,roughness:.78}),
  stone:new THREE.MeshStandardMaterial({color:0xffffff,map:rockTex,bumpMap:rockTex,bumpScale:.16,roughness:.95}),
  concrete:new THREE.MeshStandardMaterial({color:0xffffff,map:concreteTex,bumpMap:concreteTex,bumpScale:.07,roughness:.9}),
  roof:new THREE.MeshStandardMaterial({color:0x8f4a3e,map:roofTex,bumpMap:roofTex,bumpScale:.12,roughness:.78}),
  leaf:new THREE.MeshStandardMaterial({color:0x9db38c,map:canopyTex,alphaTest:.34,side:THREE.DoubleSide,roughness:.94}),
  leaf2:new THREE.MeshStandardMaterial({color:0xb2c29a,map:canopyTex,alphaTest:.34,side:THREE.DoubleSide,roughness:.94}),
  trunk:new THREE.MeshStandardMaterial({color:0xa87e58,map:barkTex,bumpMap:barkTex,bumpScale:.22,roughness:.95}),
  glass:new THREE.MeshPhysicalMaterial({color:0xbfe6ff,transparent:true,opacity:.42,roughness:.06,
    metalness:0,clearcoat:1,clearcoatRoughness:.06,envMapIntensity:1.2}),
  white:new THREE.MeshStandardMaterial({color:0xf5f2ea,map:fabricTex,roughness:.62}),
  camo:new THREE.MeshStandardMaterial({color:0xffffff,map:camoTex,bumpMap:fabricTex,bumpScale:.05,roughness:.88}),
  dirt:new THREE.MeshStandardMaterial({color:0xffffff,map:dirtTex,bumpMap:dirtTex,bumpScale:.14,roughness:1}),
  metalDark:new THREE.MeshStandardMaterial({color:0x2e333b,roughness:.34,metalness:.72,envMapIntensity:.9}),
  metalMid:new THREE.MeshStandardMaterial({color:0x8d99a6,roughness:.38,metalness:.78,envMapIntensity:.9}),
  brass:new THREE.MeshStandardMaterial({color:0xc9a24d,roughness:.32,metalness:.85,envMapIntensity:1}),
};
// foliage palette (varied greens, smooth leaf texture, no flat shading)
function dawnDisplace(geo,seed,amp){ // irregular silhouette, smooth normals
  const rnd=dawnRng(seed),pos=geo.attributes.position,v=new THREE.Vector3();
  const bumps=Array.from({length:9},()=>[rnd()*6.28,rnd()*3.14,(rnd()-.35)*amp]);
  for(let i=0;i<pos.count;i++){ v.fromBufferAttribute(pos,i);
    const len=v.length()||1, th=Math.atan2(v.z,v.x), ph=Math.acos(clamp(v.y/len,-1,1));
    let k=1; for(const [ba,be,bs] of bumps)
      k+=bs*Math.exp(-((th-ba)**2+(ph-be)**2)*2.6);
    v.multiplyScalar(k); pos.setXYZ(i,v.x,v.y,v.z); }
  geo.computeVertexNormals(); return geo;
}
const DAWN_BLOB_GEOS=[1,2,3].map(i=>dawnDisplace(new THREE.SphereGeometry(1,16,12),i*977,.34));
function dawnBlobMesh(r,mat,x=0,y=0,z=0){
  const m=new THREE.Mesh(DAWN_BLOB_GEOS[(Math.random()*3)|0],mat);
  m.scale.set(r*rand(.85,1.2),r*rand(.68,.92),r*rand(.85,1.2));
  m.rotation.y=rand(0,6.28);
  m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; return m; }
const DAWN_LEAF_MATS=[0x8aa678,0x9db38c,0xaabf94,0x7d9a72,0xb6c4a0,0x93ac7e].map(c=>
  new THREE.MeshStandardMaterial({color:c,map:canopyTex,alphaTest:.34,side:THREE.DoubleSide,roughness:.94}));
function box(w,h,d,mat,x=0,y=0,z=0){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat); m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; return m; }
function cyl(rt,rb,h,mat,x=0,y=0,z=0,seg=14){ const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg),mat); m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; return m; }
function sph(r,mat,x=0,y=0,z=0){ const m=new THREE.Mesh(new THREE.SphereGeometry(r,17,13),mat); m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; return m; }
// Rounded / beveled box (extruded rounded rect) — the anti-blocky workhorse
// for character gear, crates, pouches, boots, receivers...
function dawnRoundedBoxGeo(w,h,d,r){
  r=Math.min(r,w/2-.001,h/2-.001,d/2-.001);
  const sw=w-2*r,sh=h-2*r,shape=new THREE.Shape(),x=-sw/2,y=-sh/2;
  shape.moveTo(x+r,y); shape.lineTo(x+sw-r,y); shape.quadraticCurveTo(x+sw,y,x+sw,y+r);
  shape.lineTo(x+sw,y+sh-r); shape.quadraticCurveTo(x+sw,y+sh,x+sw-r,y+sh);
  shape.lineTo(x+r,y+sh); shape.quadraticCurveTo(x,y+sh,x,y+sh-r);
  shape.lineTo(x,y+r); shape.quadraticCurveTo(x,y,x+r,y);
  const geo=new THREE.ExtrudeGeometry(shape,{depth:Math.max(.001,d-2*r),bevelEnabled:true,
    bevelThickness:r,bevelSize:r*.92,bevelSegments:2,curveSegments:4});
  geo.translate(0,0,-(d-2*r)/2); geo.computeVertexNormals();
  return geo;
}
function rbox(w,h,d,r,mat,x=0,y=0,z=0){
  const m=new THREE.Mesh(dawnRoundedBoxGeo(w,h,d,r),mat);
  m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; return m;
}
function capsule(r,len,mat,x=0,y=0,z=0){
  const m=new THREE.Mesh(new THREE.CapsuleGeometry(r,len,3,10),mat);
  m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; return m;
}
// tapered tube between two points (branches, straps, bow limbs, ropes)
function dawnTube(points,radius,mat,seg=20,radial=8){
  const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
  const m=new THREE.Mesh(new THREE.TubeGeometry(curve,seg,radius,radial,false),mat);
  m.castShadow=true; m.receiveShadow=true; return m;
}

// trees & rocks (harvestable)
const harvestables=[];
function makeTree(x,z){
  const g=new THREE.Group(); const s=rand(.85,1.5);
  const trunk=cyl(.15*s,.27*s,2.3*s,M.trunk,0,1.15*s,0,12); g.add(trunk);
  const flare=cyl(.27*s,.4*s,.5*s,M.trunk,0,.22*s,0,12); g.add(flare); // root flare
  const leafM=DAWN_LEAF_MATS[(Math.random()*DAWN_LEAF_MATS.length)|0];
  const leafM2=DAWN_LEAF_MATS[(Math.random()*DAWN_LEAF_MATS.length)|0];
  // angled branches reaching into the canopy
  const nb=4+(Math.random()*2|0);
  for(let i=0;i<nb;i++){ const a=i/nb*6.28+rand(-.4,.4), by=rand(1.7,2.5)*s;
    g.add(dawnTube([[0,by,0],[Math.cos(a)*.55*s,by+.45*s,Math.sin(a)*.55*s],
      [Math.cos(a)*1.05*s,by+.85*s,Math.sin(a)*1.05*s]],.055*s,M.trunk,5,6)); }
  if(Math.random()<.55){ // pine: layered, slightly drooping cone tiers
    for(let i=0;i<5;i++){ const c=new THREE.Mesh(
        dawnDisplace(new THREE.ConeGeometry((1.95-i*.36)*s,1.75*s,16,3),i*131+x, .22),
        i%2?leafM2:leafM);
      c.position.set(rand(-.14,.14)*s,(2.3+i*.8)*s,rand(-.14,.14)*s);
      c.scale.set(rand(.9,1.12),.94,rand(.9,1.12));
      c.rotation.y=rand(0,6.28);
      c.castShadow=true; c.receiveShadow=true; g.add(c); }
    const tip=new THREE.Mesh(new THREE.ConeGeometry(.34*s,.9*s,12),leafM2);
    tip.position.y=6.05*s; tip.castShadow=true; g.add(tip);
  } else { // broadleaf: clustered rounded canopy blobs, varied tones
    const blobs=[[0,3.6,0,1.35],[.95,3.0,.35,.92],[-.95,3.1,-.25,.88],
      [.35,4.3,-.4,.9],[-.5,4.15,.5,.8],[.1,2.85,.9,.72],[-.7,3.6,.75,.66],
      [.8,3.85,-.65,.7],[0,4.55,.1,.62]];
    blobs.forEach(([bx,by,bz,br],i)=>{
      g.add(dawnBlobMesh(br*s,i%2?leafM2:leafM,
        (bx+rand(-.12,.12))*s,(by+rand(-.1,.1))*s,(bz+rand(-.12,.12))*s)); });
    if(Math.random()<.5) for(let i=0;i<7;i++){ // fruit dots
      const a=rand(0,6.28);
      g.add(sph(.07*s,new THREE.MeshStandardMaterial({color:0xe5484d,roughness:.45}),
        Math.cos(a)*1.45*s,rand(2.7,3.9)*s,Math.sin(a)*1.45*s)); }
  }
  g.position.set(x,groundH(x,z),z); g.rotation.y=rand(0,6.28); scene.add(g);
  harvestables.push({kind:'tree',group:g,hp:3,r:1.1});
}
function dawnRockGeo(seed=1){ // jittered sphere => smooth-shaded boulder
  const geo=new THREE.SphereGeometry(1,20,14), rnd=dawnRng(seed*331+7);
  const pos=geo.attributes.position, v=new THREE.Vector3();
  const bumps=Array.from({length:11},()=>[rnd()*6.28,rnd()*3.14,(rnd()-.3)*.42]);
  for(let i=0;i<pos.count;i++){ v.fromBufferAttribute(pos,i);
    let k=1; for(const [ba,be,bs] of bumps)
      k+=bs*Math.exp(-((Math.atan2(v.z,v.x)-ba)**2+(Math.acos(clamp(v.y,-1,1))-be)**2)*2.2);
    v.multiplyScalar(k); pos.setXYZ(i,v.x,v.y*.78,v.z); }
  geo.computeVertexNormals(); return geo;
}
const DAWN_ROCK_GEOS=[dawnRockGeo(1),dawnRockGeo(2),dawnRockGeo(3)];
function makeRock(x,z){
  const g=new THREE.Group(); const s=rand(.7,1.6);
  const r=new THREE.Mesh(DAWN_ROCK_GEOS[(Math.random()*3)|0],M.stone);
  r.scale.set(s*rand(.85,1.25),s*rand(.62,.95),s*rand(.85,1.2)); r.position.y=s*.42; r.rotation.y=rand(0,6.28);
  r.castShadow=true; r.receiveShadow=true; g.add(r);
  const peb=new THREE.Mesh(DAWN_ROCK_GEOS[(Math.random()*3)|0],M.stone);
  peb.scale.setScalar(s*.42); peb.position.set(s*.85,s*.2,s*.4);
  peb.castShadow=true; peb.receiveShadow=true; g.add(peb);
  g.position.set(x,groundH(x,z),z); scene.add(g);
  harvestables.push({kind:'rock',group:g,hp:3,r:1.2*s});
}
// Harvestable trees/rocks spread over the whole big map (denser in forest/hills).
function scatterPos(cx,cz,r){ const a=rand(0,6.28),d=Math.sqrt(Math.random())*r;
  return [cx+Math.cos(a)*d, cz+Math.sin(a)*d]; }
function clearOfWaterRoad(x,z){
  return Math.hypot(x-LAKE.x,z-LAKE.z)>LAKE.r+5 && Math.hypot(x-POND.x,z-POND.z)>POND.r+5
    && !nearRoad(x,z) && Math.hypot(x,z)<WORLD_R-8;
}
for(const [cx,cz,r,n] of [[0,0,96,52],[-150,-46,68,64],[158,-96,58,20],[-52,-182,66,26],
    [-168,128,50,22],[-38,168,56,18],[152,142,48,10],
    [-398,150,80,54],[306,372,82,44],[72,-428,74,30],[-336,-268,84,26],
    [428,176,80,20],[-286,392,84,18],[36,448,78,16],[338,-298,80,8]]){
  for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r); if(clearOfWaterRoad(x,z)) makeTree(x,z); }
}
for(const [cx,cz,r,n] of [[0,0,96,22],[-52,-182,68,30],[-150,-46,62,14],[152,142,50,12],[158,-96,54,8],
    [-336,-268,86,34],[338,-298,84,24],[-286,392,84,22],[306,372,82,16],[72,-428,76,16]]){
  for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r); if(clearOfWaterRoad(x,z)) makeRock(x,z); }
}
// Scrap piles (廢鐵): abundant iron for 造槍, esp. in town ruins. Easy on purpose.
function makeScrap(x,z){
  const g=new THREE.Group();
  const rust=new THREE.MeshStandardMaterial({color:0x9a5a34,roughness:.7,metalness:.45});
  const steel=new THREE.MeshStandardMaterial({color:0x8d99a6,roughness:.45,metalness:.7});
  g.add(rbox(1.15,.5,.8,.07,rust,0,.3,0));
  const pipe=cyl(.13,.13,1.5,steel,.2,.62,.1,12); pipe.rotation.z=Math.PI/2.3; g.add(pipe);
  const sheet=rbox(.9,.07,.7,.03,steel,-.3,.68,-.15); sheet.rotation.set(.4,.5,.2); g.add(sheet);
  const drum=cyl(.3,.3,.72,rust,.62,.36,.38,16); g.add(drum); // rusty barrel
  [.14,.58].forEach(y=>{ const ring=new THREE.Mesh(new THREE.TorusGeometry(.305,.022,8,22),steel);
    ring.rotation.x=Math.PI/2; ring.position.set(.62,y,.38); ring.castShadow=true; g.add(ring); });
  const gear=new THREE.Mesh(new THREE.TorusGeometry(.24,.09,9,18),steel);
  gear.position.set(-.55,.3,.42); gear.rotation.set(.4,.7,0); gear.castShadow=true; g.add(gear);
  g.add(capsule(.09,.5,rust,-.2,.16,.55)).children;
  g.children[g.children.length-1].rotation.z=Math.PI/2.2;
  g.position.set(x,groundH(x,z),z); g.rotation.y=rand(0,6.28); scene.add(g);
  harvestables.push({kind:'scrap',group:g,hp:3,r:1.25});
}
for(const [cx,cz,r,n] of [[152,142,46,26],[0,0,80,10],[-150,-46,58,6],[-52,-182,58,8],
    [428,176,78,20],[-286,392,80,18],[338,-298,78,12]]){
  for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r); if(clearOfWaterRoad(x,z)) makeScrap(x,z); }
}
// Decorative forest via InstancedMesh (mobile perf): hundreds of trees,
// layered canopies + per-instance colour variation, few draw calls.
{
  const spots=[];
  const addSpots=(cx,cz,r,n)=>{ for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r);
    if(clearOfWaterRoad(x,z)) spots.push([x,z,rand(.9,1.9)]); } };
  addSpots(-150,-46,76,330); addSpots(-52,-182,72,150); addSpots(0,0,110,90);
  addSpots(-168,128,56,80); addSpots(158,-96,62,50); addSpots(-38,168,60,45);
  addSpots(-398,150,84,260); addSpots(306,372,86,190); addSpots(72,-428,78,130);
  addSpots(-336,-268,88,170); addSpots(428,176,82,80); addSpots(-286,392,86,70);
  addSpots(36,448,82,60); addSpots(338,-298,84,26);
  const trunkI=new THREE.InstancedMesh(new THREE.CylinderGeometry(.16,.3,2.5,9),M.trunk,spots.length);
  const coneI=new THREE.InstancedMesh(dawnDisplace(new THREE.ConeGeometry(1.8,3.4,15,3),41,.24),M.leaf,spots.length);
  const cone2I=new THREE.InstancedMesh(dawnDisplace(new THREE.ConeGeometry(1.25,2.7,15,3),43,.24),M.leaf2,spots.length);
  const ballI=new THREE.InstancedMesh(DAWN_BLOB_GEOS[0],M.leaf2,spots.length);
  const ball2I=new THREE.InstancedMesh(DAWN_BLOB_GEOS[1],M.leaf,spots.length);
  const m4=new THREE.Matrix4(), q=new THREE.Quaternion(), e=new THREE.Euler(),
        v=new THREE.Vector3(), sc=new THREE.Vector3(), col=new THREE.Color();
  const greens=[0xe8ecdc,0xcdd8ba,0xb4c49c,0x9db088,0xdde2c6,0xc2cfae];
  let ci=0,bi=0;
  spots.forEach(([x,z,k],i)=>{
    const y=groundH(x,z), rot=rand(0,6.28);
    e.set(rand(-.03,.03),rot,rand(-.03,.03)); q.setFromEuler(e);
    m4.compose(v.set(x,y+1.25*k,z),q,sc.set(k,k,k)); trunkI.setMatrixAt(i,m4);
    trunkI.setColorAt(i,col.setHex(greens[i%greens.length]).multiplyScalar(.92));
    if(i%2===0){
      m4.compose(v.set(x,y+3.6*k,z),q,sc.set(k,k,k)); coneI.setMatrixAt(ci,m4);
      coneI.setColorAt(ci,col.setHex(greens[(i*7)%greens.length]));
      m4.compose(v.set(x,y+5.15*k,z),q,sc.set(k,k,k)); cone2I.setMatrixAt(ci,m4);
      cone2I.setColorAt(ci,col.setHex(greens[(i*3+1)%greens.length]));
      ci++;
    } else {
      m4.compose(v.set(x,y+3.75*k,z),q,sc.set(k*1.55,k*1.3,k*1.55)); ballI.setMatrixAt(bi,m4);
      ballI.setColorAt(bi,col.setHex(greens[(i*5)%greens.length]));
      m4.compose(v.set(x+Math.cos(rot)*.85*k,y+3.05*k,z+Math.sin(rot)*.85*k),q,
        sc.set(k*1.02,k*.85,k*1.02)); ball2I.setMatrixAt(bi,m4);
      ball2I.setColorAt(bi,col.setHex(greens[(i*11+2)%greens.length]));
      bi++;
    }
  });
  coneI.count=cone2I.count=ci; ballI.count=ball2I.count=bi;
  for(const im of [trunkI,coneI,cone2I,ballI,ball2I]){
    im.castShadow=true; im.receiveShadow=true;
    if(im.instanceColor) im.instanceColor.needsUpdate=true;
    im.userData.fullCount=im.count; scene.add(im);
  }
  dawnQualityObjects.decorTrees={trunk:trunkI,cone:coneI,cone2:cone2I,ball:ballI,ball2:ball2I};
  // bushes: squashed leafy spheres, colour-varied
  const bushSpots=[];
  for(const [cx,cz,r,n] of [[0,0,86,90],[-150,-46,70,70],[158,-96,58,44],
      [-38,168,56,34],[152,142,50,26],[-168,128,52,30],
      [-398,150,82,70],[306,372,84,60],[72,-428,76,44],[36,448,80,44],
      [428,176,80,36],[-286,392,84,30]])
    for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r);
      if(clearOfWaterRoad(x,z)) bushSpots.push([x,z]); }
  const bushI=new THREE.InstancedMesh(DAWN_BLOB_GEOS[2],M.leaf,bushSpots.length);
  bushSpots.forEach(([x,z],i)=>{ const k=rand(.65,1.5);
    e.set(0,rand(0,6.28),0); q.setFromEuler(e);
    m4.compose(v.set(x,groundH(x,z)+.34*k,z),q,sc.set(k*rand(.55,.8),k*.44,k*.62));
    bushI.setMatrixAt(i,m4);
    bushI.setColorAt(i,col.setHex(greens[(i*7+3)%greens.length])); });
  bushI.castShadow=true; bushI.receiveShadow=true;
  bushI.userData.fullCount=bushSpots.length;
  if(bushI.instanceColor) bushI.instanceColor.needsUpdate=true;
  scene.add(bushI); dawnQualityObjects.bushes=bushI;
  // scattered smooth boulders / pebbles
  const rockSpots=[];
  for(const [cx,cz,r,n] of [[0,0,100,60],[-52,-182,70,60],[-150,-46,64,34],[158,-96,56,22],
      [-336,-268,88,70],[338,-298,84,50],[-286,392,84,44],[306,372,82,30],[72,-428,76,30]])
    for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r);
      if(clearOfWaterRoad(x,z)) rockSpots.push([x,z]); }
  const rockI=new THREE.InstancedMesh(DAWN_ROCK_GEOS[0],M.stone,rockSpots.length);
  rockSpots.forEach(([x,z],i)=>{ const k=rand(.22,.95);
    e.set(0,rand(0,6.28),0); q.setFromEuler(e);
    m4.compose(v.set(x,groundH(x,z)+k*.42,z),q,sc.set(k,k*.85,k*rand(.8,1.15)));
    rockI.setMatrixAt(i,m4);
    rockI.setColorAt(i,col.setHSL(.08,.08,rand(.82,1.05))); });
  rockI.castShadow=true; rockI.receiveShadow=true;
  rockI.userData.fullCount=rockSpots.length;
  if(rockI.instanceColor) rockI.instanceColor.needsUpdate=true;
  scene.add(rockI); dawnQualityObjects.decorRocks=rockI;
}
// grass tufts: instanced alpha-textured cross-planes (smooth blades, wind
// sway in the vertex shader) + instanced flowers with stems.
let dawnGrassShader=null;
{
  const W=.92,H=.5;
  const posArr=[],uvArr=[],normArr=[],idxArr=[];
  for(const ang of [0,Math.PI/2]){
    const dx=Math.cos(ang)*W/2,dz=Math.sin(ang)*W/2,base=posArr.length/3;
    posArr.push(-dx,0,-dz, dx,0,dz, dx,H,dz, -dx,H,-dz);
    uvArr.push(0,0, 1,0, 1,1, 0,1);
    for(let k=0;k<4;k++) normArr.push(0,1,0); // up normals: soft even lighting
    idxArr.push(base,base+1,base+2, base,base+2,base+3);
  }
  const tuftGeo=new THREE.BufferGeometry();
  tuftGeo.setAttribute('position',new THREE.Float32BufferAttribute(posArr,3));
  tuftGeo.setAttribute('uv',new THREE.Float32BufferAttribute(uvArr,2));
  tuftGeo.setAttribute('normal',new THREE.Float32BufferAttribute(normArr,3));
  tuftGeo.setIndex(idxArr);
  const tuftMat=new THREE.MeshStandardMaterial({map:grassBladeTex,alphaTest:.42,
    side:THREE.DoubleSide,roughness:.95,metalness:0});
  tuftMat.onBeforeCompile=sh=>{
    sh.uniforms.uDawnTime={value:0}; dawnGrassShader=sh;
    sh.vertexShader='uniform float uDawnTime;\n'+sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
         float dawnPh=instanceMatrix[3][0]*.35+instanceMatrix[3][2]*.27;
         float dawnSway=sin(uDawnTime*1.7+dawnPh)*.055
                       +sin(uDawnTime*3.1+dawnPh*1.7)*.02;
         transformed.x+=dawnSway*position.y*1.7;
         transformed.z+=dawnSway*.6*position.y*1.7;
       #endif`);
  };
  const COUNT=5600;
  const inst=new THREE.InstancedMesh(tuftGeo,tuftMat,COUNT);
  const m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),
        v=new THREE.Vector3(),sc=new THREE.Vector3(),col=new THREE.Color();
  const tints=[0xe2e6d2,0xc9d4ae,0xaebf94,0x97ac7e,0xd8dbc0,0xbcc9a4];
  let n=0,guard=0;
  while(n<COUNT&&guard++<COUNT*14){
    // denser near home / meadow / flower field, sparser far out
    const zone=Math.random();
    const [x,z]=zone<.5?scatterPos(0,0,64):zone<.64?scatterPos(-38,168,58)
      :zone<.72?scatterPos(158,-96,56):zone<.84?scatterPos(-150,-46,66)
      :(()=>{ const a=rand(0,6.28),d=rand(6,246); return [Math.cos(a)*d,Math.sin(a)*d]; })();
    if(Math.hypot(x-LAKE.x,z-LAKE.z)<LAKE.r+1.5||Math.hypot(x-POND.x,z-POND.z)<POND.r+1.5
      ||Math.hypot(x-SEA.x,z-SEA.z)<SEA.r+1||nearRoad(x,z)) continue;
    const k=rand(.7,1.45);
    e.set(rand(-.06,.06),rand(0,6.28),rand(-.06,.06)); q.setFromEuler(e);
    m4.compose(v.set(x,groundH(x,z)-.02,z),q,sc.set(k,k*rand(.85,1.35),k));
    inst.setMatrixAt(n,m4);
    inst.setColorAt(n,col.setHex(tints[(Math.random()*tints.length)|0]));
    n++;
  }
  inst.count=n; inst.userData.fullCount=n;
  inst.receiveShadow=true;
  if(inst.instanceColor) inst.instanceColor.needsUpdate=true;
  scene.add(inst); dawnQualityObjects.grass=inst;
  // flowers: instanced stems + rounded heads, varied colours
  const FN=240;
  const stemI=new THREE.InstancedMesh(new THREE.CylinderGeometry(.016,.024,.42,6),
    new THREE.MeshStandardMaterial({color:0x4a7d3a,roughness:.95}),FN);
  const headI=new THREE.InstancedMesh(new THREE.SphereGeometry(.085,12,9),
    new THREE.MeshStandardMaterial({color:0xffffff,roughness:.55}),FN);
  const petalCols=[0xff7eb6,0xffd166,0xffffff,0xc39bff,0xff9a7a,0xf6c6d8];
  let fn=0; guard=0;
  while(fn<FN&&guard++<FN*12){
    const [x,z]=fn<150?scatterPos(158,-96,58):scatterPos(0,0,78);
    if(Math.hypot(x-LAKE.x,z-LAKE.z)<LAKE.r+2||nearRoad(x,z)) continue;
    const y=groundH(x,z),k=rand(.8,1.35);
    e.set(rand(-.12,.12),rand(0,6.28),rand(-.12,.12)); q.setFromEuler(e);
    m4.compose(v.set(x,y+.21*k,z),q,sc.set(k,k,k)); stemI.setMatrixAt(fn,m4);
    m4.compose(v.set(x,y+.46*k,z),q,sc.set(k,k*.82,k)); headI.setMatrixAt(fn,m4);
    headI.setColorAt(fn,col.setHex(petalCols[fn%petalCols.length]));
    fn++;
  }
  stemI.count=headI.count=fn;
  stemI.userData.fullCount=headI.userData.fullCount=fn;
  if(headI.instanceColor) headI.instanceColor.needsUpdate=true;
  scene.add(stemI,headI);
  dawnQualityObjects.flowers={stems:stemI,heads:headI};
}
// campfire + tent + dock
const campfirePos = new THREE.Vector3(4,0,6);
let fireLight, flames=[];
{
  const g=new THREE.Group(); g.position.set(campfirePos.x,groundH(campfirePos.x,campfirePos.z),campfirePos.z);
  const ash=cyl(.78,.88,.1,new THREE.MeshStandardMaterial({color:0x5a534c,roughness:1}),0,.05,0,20);
  ash.receiveShadow=true; g.add(ash);
  const ember=cyl(.42,.5,.07,new THREE.MeshBasicMaterial({color:0xff6a26}),0,.12,0,18); g.add(ember);
  dawnQualityObjects.campEmber=ember;
  for(let i=0;i<11;i++){ const a=i/11*6.28+rand(-.12,.12);
    const st=new THREE.Mesh(DAWN_ROCK_GEOS[i%3],M.stone);
    st.scale.setScalar(rand(.2,.34));
    st.position.set(Math.cos(a)*.88,.13,Math.sin(a)*.88);
    st.rotation.y=rand(0,6.28); st.castShadow=true; st.receiveShadow=true; g.add(st); }
  for(let i=0;i<6;i++){ const log=cyl(.075,.095,1.2,M.woodDark,0,.2,0,10);
    log.rotation.z=Math.PI/2.35; log.rotation.y=i/6*6.28; g.add(log);
    const endCap=cyl(.078,.078,.03,M.plank,Math.sin(i/6*6.28)*.52,.34,Math.cos(i/6*6.28)*.52,10);
    endCap.rotation.x=Math.PI/2.4; g.add(endCap); }
  // tripod + hanging cook pot (offset so flames stay visible)
  for(let i=0;i<3;i++){ const a=i/3*6.28+.5;
    g.add(dawnTube([[Math.cos(a)*1.05,0,Math.sin(a)*1.05],
      [Math.cos(a)*.34,1.25,Math.sin(a)*.34],[0,1.62,0]],.032,M.woodDark,8)); }
  const chain=cyl(.014,.014,.42,M.metalDark,0,1.4,0,6); g.add(chain);
  const pot=cyl(.27,.22,.34,M.metalDark,0,1.02,0,16); g.add(pot);
  const potLid=cyl(.28,.28,.05,M.metalMid,0,1.21,0,16); g.add(potLid);
  g.add(sph(.05,M.woodDark,0,1.27,0));
  const fm=[0xff7b2e,0xffb03a,0xffe08a].map(c=>new THREE.MeshBasicMaterial({color:c,transparent:true,opacity:.9}));
  for(let i=0;i<3;i++){ const f=new THREE.Mesh(new THREE.ConeGeometry(.34-i*.08,.95-i*.16,8),fm[i]); f.position.y=.55+i*.12; g.add(f); flames.push(f); }
  fireLight=new THREE.PointLight(0xff9a3c,14,17,1.8); fireLight.position.y=1.1; g.add(fireLight);
  scene.add(g); campfirePos.y=g.position.y;
  // log seats
  [[-2.2,0],[2.3,.7],[0,2.4]].forEach(([x,z])=>{
    const ly=groundH(campfirePos.x+x,campfirePos.z+z);
    const l=cyl(.27,.29,2.3,M.trunk,campfirePos.x+x,ly+.28,campfirePos.z+z,14);
    l.rotation.z=Math.PI/2; l.rotation.y=x; scene.add(l);
    [-1.16,1.16].forEach(off=>{ const cap=cyl(.27,.27,.04,M.plank,
        campfirePos.x+x+Math.cos(x)*off,ly+.28,campfirePos.z+z-Math.sin(x)*off,14);
      cap.rotation.z=Math.PI/2; cap.rotation.y=x; scene.add(cap); }); });
  // tent
  const tent=new THREE.Group(); tent.position.set(-6,groundH(-6,-4),-4); tent.rotation.y=.6;
  const tm=new THREE.MeshStandardMaterial({color:0x9fb08a,map:camoTex,bumpMap:fabricTex,
    bumpScale:.05,roughness:.88,side:THREE.DoubleSide});
  const prism=new THREE.Mesh(new THREE.CylinderGeometry(1.9,1.9,3.6,3,1),tm);
  prism.rotation.z=Math.PI/2; prism.rotation.y=Math.PI/2; prism.position.y=1.05;
  prism.castShadow=true; prism.receiveShadow=true; tent.add(prism);
  tent.add(rbox(2.7,.1,3.5,.04,M.woodDark,0,.05,0)); // groundsheet
  const ridge=cyl(.045,.045,3.9,M.woodDark,0,2.02,0,9); ridge.rotation.x=Math.PI/2; tent.add(ridge);
  [-1.85,1.85].forEach(z=>{ tent.add(cyl(.04,.05,2.05,M.woodDark,0,1.02,z,9)); });
  const flap=new THREE.Mesh(new THREE.CylinderGeometry(1.55,1.55,.06,3,1),
    new THREE.MeshStandardMaterial({color:0x2e4a3a,roughness:.9,side:THREE.DoubleSide}));
  flap.rotation.z=Math.PI/2; flap.rotation.y=Math.PI/2; flap.position.set(0,.88,1.83); tent.add(flap);
  for(const [gx,gz] of [[-2.1,-1.6],[2.1,-1.6],[-2.1,1.6],[2.1,1.6]]){
    tent.add(dawnTube([[Math.sign(gx)*1.35,1.15,gz*.82],[gx,.06,gz]],.014,M.white,4));
    tent.add(cyl(.03,.045,.3,M.metalMid,gx,.12,gz,7)); }
  const bedroll=capsule(.24,.95,M.camo,1.75,.26,1.1); bedroll.rotation.z=Math.PI/2; tent.add(bedroll);
  scene.add(tent); dawnQualityObjects.tent=tent;
  // dock into lake
  const dock=new THREE.Group(); const dx=LAKE.x-LAKE.r+2, dz=LAKE.z-6;
  for(let i=0;i<7;i++) dock.add(box(2,.14,1.05,M.plank,dx+i*1.02,.42,dz));
  [[dx,dz-.8],[dx+6,dz-.8],[dx,dz+.8],[dx+6,dz+.8]].forEach(([x,z])=>dock.add(cyl(.11,.11,1.4,M.woodDark,x,-.1,z,7)));
  scene.add(dock);
}

// ---------- landmarks: 小鎮遺跡 / 風車 / 燈塔 / 路牌 / 工作台 ----------
function makeHouse(x,z,rot,wallColor,roofColor,broken=false){
  const g=new THREE.Group();
  const wallM=new THREE.MeshStandardMaterial({color:wallColor,map:concreteTex,
    bumpMap:concreteTex,bumpScale:.06,roughness:.9});
  const roofM=new THREE.MeshStandardMaterial({color:roofColor,map:roofTex,
    bumpMap:roofTex,bumpScale:.13,roughness:.8});
  const trimM=new THREE.MeshStandardMaterial({color:0xf2ead8,map:fabricTex,roughness:.7});
  g.add(rbox(6.3,.34,5.3,.06,M.concrete,0,.17,0)); // foundation slab
  g.add(box(6,broken?1.7:3.1,.25,wallM,0,(broken?1.7:3.1)/2+.3,-2.4));
  g.add(box(6,broken?1.1:3.1,.25,wallM,0,(broken?1.1:3.1)/2+.3,2.4));
  g.add(box(.25,3.1,5,wallM,-2.9,1.85,0));
  if(!broken) g.add(box(.25,3.1,5,wallM,2.9,1.85,0));
  else g.add(box(.25,1.4,2.6,wallM,2.9,1,-1.1));
  if(!broken){
    const roof=new THREE.Mesh(new THREE.CylinderGeometry(3.4,3.4,6.8,3,1),roofM);
    roof.rotation.z=Math.PI/2; roof.rotation.y=Math.PI/2; roof.scale.set(1,1,.55);
    roof.position.y=4.15; roof.castShadow=true; g.add(roof);
    const ridge=cyl(.11,.11,6.9,roofM,0,5.28,0,10); ridge.rotation.z=Math.PI/2; g.add(ridge);
    [-2.62,2.62].forEach(gz=>{ const gutter=cyl(.07,.07,6.7,M.metalMid,0,3.32,gz,9);
      gutter.rotation.z=Math.PI/2; g.add(gutter); });
    g.add(rbox(1.3,2.3,.14,.04,trimM,0,1.42,2.52));            // door frame
    const door=rbox(1.08,2.12,.12,.04,M.wood,0,1.36,2.58); g.add(door);
    g.add(sph(.055,M.brass,.4,1.32,2.68));                       // knob
    g.add(rbox(1.7,.16,.9,.05,M.concrete,0,.36,3.0));            // step
    [-1.9,1.9].forEach(wx=>{
      g.add(rbox(1.3,1.3,.12,.04,trimM,wx,2.05,2.52));           // window frame
      g.add(box(1.08,1.08,.08,M.glass,wx,2.05,2.58));
      g.add(box(.06,1.08,.1,trimM,wx,2.05,2.6));
      g.add(box(1.08,.06,.1,trimM,wx,2.05,2.6));
      [-.82,.82].forEach(off=>g.add(rbox(.34,1.24,.07,.03,M.wood,wx+off,2.05,2.54))); // shutters
      g.add(rbox(1.1,.16,.3,.04,M.wood,wx,1.32,2.66));           // flower box
      for(let fi=0;fi<4;fi++) g.add(sph(.09,DAWN_LEAF_MATS[fi%3],wx-.36+fi*.24,1.46,2.68));
    });
    // porch posts + slab
    g.add(rbox(3.4,.14,1.5,.05,M.plank,0,2.78,3.15));
    [-1.5,1.5].forEach(px=>g.add(cyl(.07,.085,2.45,M.woodDark,px,1.55,3.75,10)));
    g.add(rbox(.55,1.3,.55,.05,M.stone,1.9,4.6,-1)); // chimney
    g.add(rbox(.72,.14,.72,.04,M.concrete,1.9,5.3,-1));
    // foundation bushes + stepping stones
    [-2.4,2.4].forEach(bx=>{ const bush=sph(.62,DAWN_LEAF_MATS[1],bx,.48,2.85);
      bush.scale.set(1.25,.78,1); g.add(bush); });
    for(let si=0;si<3;si++){ const st=new THREE.Mesh(DAWN_ROCK_GEOS[si%3],M.concrete);
      st.scale.set(.55,.16,.42); st.position.set((si%2?.16:-.16),.1,3.9+si*.85);
      st.receiveShadow=true; g.add(st); }
  } else {
    const beam=box(5.6,.22,.22,M.woodDark,0,2.5,0); beam.rotation.z=.16; g.add(beam);
    const beam2=box(4.6,.18,.18,M.woodDark,.4,1.9,-1.2); beam2.rotation.z=-.3; g.add(beam2);
    g.add(rbox(1.4,.8,1.1,.09,M.stone,-1.4,.55,.8));
    for(let ri=0;ri<9;ri++){ const rub=new THREE.Mesh(DAWN_ROCK_GEOS[ri%3],M.stone);
      rub.scale.setScalar(rand(.22,.55));
      rub.position.set(rand(-2.4,2.4),.22,rand(-1.8,2.2));
      rub.rotation.y=rand(0,6.28); rub.castShadow=true; rub.receiveShadow=true; g.add(rub); }
    const lean=rbox(1.5,2.4,.09,.03,M.plank,2.5,1.1,1.6); lean.rotation.z=.42; g.add(lean);
    const ivy=sph(.9,DAWN_LEAF_MATS[4],-2.7,1.5,-1.8); ivy.scale.set(.55,1.5,.9); g.add(ivy);
  }
  g.position.set(x,groundH(x,z),z); g.rotation.y=rot; scene.add(g);
  return g;
}
{ // town: intact houses + ruins around a plaza
  const cols=[[0xe8dcc4,0x9c4038],[0xd8e2ea,0x4a6b8a],[0xf0e0c8,0x7a5a3a],[0xe2d4e8,0x6b4a8a]];
  const spots=[[136,124,.4],[164,122,-.5],[172,146,1.2],[140,160,2.6],[164,164,3.4],[128,142,1.6]];
  spots.forEach(([x,z,r],i)=>makeHouse(x,z,r,cols[i%4][0],cols[i%4][1],i>=4));
  // church / bell tower landmark
  const tower=new THREE.Group();
  tower.add(box(3.4,11,3.4,new THREE.MeshStandardMaterial({color:0xd8cfc0,roughness:.9}),0,5.5,0));
  const spire=new THREE.Mesh(new THREE.ConeGeometry(2.7,4.6,4),
    new THREE.MeshStandardMaterial({color:0x4a6b8a,roughness:.7}));
  spire.position.y=13.2; spire.rotation.y=Math.PI/4; spire.castShadow=true; tower.add(spire);
  tower.add(box(1.3,2,.15,M.glass,0,8.6,1.75));
  tower.add(sph(.55,new THREE.MeshStandardMaterial({color:0xd9a441,metalness:.7,roughness:.35}),0,10.6,0));
  tower.position.set(152,groundH(152,132),132); scene.add(tower);
  // plaza fountain + benches
  const fount=new THREE.Group();
  fount.add(cyl(2.6,2.9,.7,M.stone,0,.35,0,18));
  const fw=cyl(2.35,2.35,.16,new THREE.MeshPhysicalMaterial({color:0x3d9cc4,transparent:true,opacity:.8,roughness:.15}),0,.72,0,18);
  fount.add(fw); fount.add(cyl(.28,.4,1.7,M.stone,0,1.2,0,10));
  fount.position.set(152,groundH(152,146),146); scene.add(fount);
}
{ // windmill on flower meadow
  const g=new THREE.Group();
  g.add(cyl(1.7,2.5,8.5,M.white,0,4.25,0,12));
  const cap=new THREE.Mesh(new THREE.ConeGeometry(2.1,2.4,12),M.roof);
  cap.position.y=9.6; cap.castShadow=true; g.add(cap);
  const blades=new THREE.Group(); blades.position.set(0,8.3,2.1);
  for(let i=0;i<4;i++){ const b=box(.85,4.6,.08,M.plank,0,2.3,0);
    const holder=new THREE.Group(); holder.rotation.z=i*Math.PI/2; holder.add(b); blades.add(holder); }
  g.add(blades); g.userData.blades=blades;
  g.position.set(172,groundH(172,-108),-108); g.rotation.y=-.5; scene.add(g);
  window.__windmill=blades;
}
{ // lighthouse by 蘆葦湖
  const g=new THREE.Group();
  for(let i=0;i<5;i++) g.add(cyl(1.55-i*.13,1.68-i*.13,2.2,
    new THREE.MeshStandardMaterial({color:i%2?0xc23b3b:0xf2f0ea,roughness:.7}),0,1.1+i*2.2,0,14));
  g.add(cyl(1.05,1.05,1.3,M.glass,0,11.7,0,12));
  const cap=new THREE.Mesh(new THREE.ConeGeometry(1.45,1.5,12),M.woodDark);
  cap.position.y=13.1; cap.castShadow=true; g.add(cap);
  const beam=new THREE.PointLight(0xffe9b0,0,60,1.4); beam.position.y=11.7; g.add(beam);
  g.userData.beam=beam;
  g.position.set(-146,groundH(-146,108),108); scene.add(g);
  window.__lighthouse=beam;
}
{ // meadow fences + hay bales (南邊牧場)
  const fenceM=M.wood;
  for(let i=0;i<26;i++){ const x=-72+i*2.7; if(i%7===3) continue;
    scene.add(box(.14,1.05,.14,fenceM,x,groundH(x,146)+.5,146)); }
  scene.add(box(70,.12,.1,fenceM,-38,groundH(-38,146)+.82,146));
  const hayM=new THREE.MeshStandardMaterial({color:0xd9b95c,roughness:1});
  [[-58,178],[-20,186],[-44,158],[2,172]].forEach(([x,z])=>{
    const hay=cyl(.85,.85,1.3,hayM,x,groundH(x,z)+.85,z,12); hay.rotation.z=Math.PI/2; scene.add(hay); });
}
// signposts at road junctions
function signpost(x,z,text){
  const g=new THREE.Group();
  g.add(cyl(.07,.09,2.1,M.woodDark,0,1.05,0,7));
  const board=box(1.7,.42,.07,M.plank,0,1.8,0); g.add(board);
  g.position.set(x,groundH(x,z),z); g.rotation.y=rand(0,6.28); scene.add(g);
  const label=nameSprite(text,'#ffe9b8'); label.position.y=2.75; label.scale.set(2.6,.65,1); g.add(label);
}
// workbenches （造槍）: physical bench + tools
function makeBench(x,z,rot){
  const g=new THREE.Group();
  g.add(box(2.3,.14,1.05,M.plank,0,.92,0));
  [[-1,-.42],[1,-.42],[-1,.42],[1,.42]].forEach(([lx,lz])=>g.add(box(.12,.92,.12,M.woodDark,lx,.46,lz)));
  g.add(box(2.1,.5,.9,new THREE.MeshStandardMaterial({color:0x4a5568,roughness:.6,metalness:.4}),0,.55,0));
  const gunProp=box(.08,.12,1.15,new THREE.MeshStandardMaterial({color:0x2b2f36,metalness:.6,roughness:.4}),-.35,1.06,0);
  gunProp.rotation.y=.35; g.add(gunProp);
  g.add(box(.5,.16,.34,new THREE.MeshStandardMaterial({color:0x9a5a34,metalness:.5,roughness:.5}),.65,1.07,.15));
  const lampArm=cyl(.035,.035,.95,M.woodDark,-1,1.45,-.4,6); lampArm.rotation.z=.5; g.add(lampArm);
  g.add(sph(.14,new THREE.MeshBasicMaterial({color:0xffd98a}),-.72,1.9,-.4));
  const pl=new THREE.PointLight(0xffc978,6,10,1.8); pl.position.set(-.72,1.95,-.4); g.add(pl);
  // pegboard + hanging tools, vice, ammo boxes, stool, shelf jars
  g.add(rbox(2.3,1.15,.07,.03,M.wood,0,1.72,-.52));
  const hammer=new THREE.Group();
  hammer.add(cyl(.028,.034,.52,M.woodDark,0,-.2,0,8));
  hammer.add(rbox(.3,.11,.11,.03,M.metalMid,0,.1,0));
  hammer.position.set(-.78,1.86,-.44); g.add(hammer);
  const wrench=new THREE.Group();
  const wring=new THREE.Mesh(new THREE.TorusGeometry(.09,.032,8,16),M.metalMid);
  wring.castShadow=true; wrench.add(wring);
  wrench.add(rbox(.07,.44,.05,.02,M.metalMid,0,-.3,0));
  wrench.position.set(-.32,1.94,-.44); wrench.rotation.z=.2; g.add(wrench);
  const saw=rbox(.72,.2,.035,.02,M.metalMid,.42,1.8,-.44); saw.rotation.z=-.14; g.add(saw);
  g.add(rbox(.2,.3,.09,.03,M.woodDark,.82,1.86,-.44));
  g.add(rbox(.34,.24,.3,.04,M.metalDark,1.0,1.1,.28));        // bench vice
  g.add(rbox(.1,.3,.34,.03,M.metalMid,.84,1.22,.28));
  const ammoM=new THREE.MeshStandardMaterial({color:0x4a5a3a,map:fabricTex,roughness:.7});
  [[-.82,.3,0],[-.82,.3,.24]].forEach(([ax,az,ay],i)=>{
    g.add(rbox(.52,.2,.34,.04,ammoM,ax,1.09+ay,az));
    g.add(rbox(.54,.06,.36,.02,M.metalDark,ax,1.21+ay,az)); });
  g.add(rbox(.7,.07,.44,.02,M.metalMid,.15,1.03,.3));          // parts tray
  for(let bi=0;bi<5;bi++) g.add(cyl(.028,.028,.11,M.brass,-.08+bi*.11,1.12,.3,8));
  const stool=cyl(.3,.34,.09,M.plank,.2,.58,1.05,16); g.add(stool);
  g.add(cyl(.05,.07,.55,M.metalDark,.2,.28,1.05,10));
  g.add(rbox(1.9,.08,.4,.03,M.plank,0,2.42,-.42));             // shelf
  [-.6,-.2,.25,.65].forEach((jx,i)=>{
    g.add(cyl(.11,.11,.3,i%2?M.glass:ammoM,jx,2.62,-.42,12));
    g.add(cyl(.115,.115,.05,M.metalDark,jx,2.79,-.42,12)); });
  const coil=new THREE.Mesh(new THREE.TorusGeometry(.2,.045,9,22),
    new THREE.MeshStandardMaterial({color:0x33383e,roughness:.8}));
  coil.position.set(-1.18,1.25,.1); coil.rotation.y=Math.PI/2; coil.castShadow=true; g.add(coil);
  g.position.set(x,groundH(x,z),z); g.rotation.y=rot; scene.add(g);
  const label=nameSprite('🔫 工作台','#ffd98a'); label.position.y=2.7; g.add(label);
}
BENCHES.forEach((b,i)=>makeBench(b.x,b.z,i?2.4:-.6));

// ---------- survival props: crates / barrels / logs / sandbags / stalls ----------
// Decor only (no colliders added), placed clear of spawn / interact spots.
const dawnPropsGroup=new THREE.Group(); scene.add(dawnPropsGroup);
dawnQualityObjects.props=dawnPropsGroup;
function dawnCrate(x,z,rot=0,k=1,stack=0){
  const g=new THREE.Group();
  g.add(rbox(.92*k,.92*k,.92*k,.06,M.plank,0,.46*k,0));
  for(const e of [-.4,.4]){ // frame trim = beveled, crafted look
    g.add(rbox(.98*k,.13*k,.98*k,.04,M.woodDark,0,(e<0?.09:.84)*k,0));
    g.add(rbox(.13*k,.92*k,.98*k,.04,M.woodDark,e*k,.46*k,0));
    g.add(rbox(.98*k,.92*k,.13*k,.04,M.woodDark,0,.46*k,e*k)); }
  const diag=rbox(1.18*k,.13*k,.06*k,.02,M.woodDark,0,.46*k,.48*k);
  diag.rotation.z=.72; g.add(diag);
  g.position.set(x,groundH(x,z)+stack*.94*k,z); g.rotation.y=rot;
  dawnPropsGroup.add(g); return g;
}
function dawnBarrel(x,z,color=0x5a6b7a,k=1){
  const pts=[]; // lathe profile: bulged barrel, smooth silhouette
  for(let i=0;i<=10;i++){ const t=i/10;
    pts.push(new THREE.Vector2((.3+.07*Math.sin(t*Math.PI))*k,t*.92*k)); }
  const g=new THREE.Group();
  const body=new THREE.Mesh(new THREE.LatheGeometry(pts,22),
    new THREE.MeshStandardMaterial({color,map:fabricTex,roughness:.55,metalness:.35}));
  body.castShadow=true; body.receiveShadow=true; g.add(body);
  [.14,.46,.78].forEach(y=>{ const ring=new THREE.Mesh(
      new THREE.TorusGeometry((.315+.07*Math.sin(y/.92*Math.PI))*k,.022*k,8,26),M.metalDark);
    ring.rotation.x=Math.PI/2; ring.position.y=y*k; ring.castShadow=true; g.add(ring); });
  g.add(cyl(.29*k,.29*k,.05*k,M.metalMid,0,.93*k,0,20));
  g.position.set(x,groundH(x,z),z); dawnPropsGroup.add(g); return g;
}
function dawnLogPile(x,z,rot=0){
  const g=new THREE.Group();
  const rows=[[0,3],[.3,2],[.58,1]];
  for(const [y,n] of rows) for(let i=0;i<n;i++){
    const lx=(i-(n-1)/2)*.56;
    const log=cyl(.26,.28,2.1,M.trunk,lx,y+.27,0,14); log.rotation.x=Math.PI/2; g.add(log);
    [-1.06,1.06].forEach(off=>{ const cap=cyl(.25,.25,.045,M.plank,lx,y+.27,off,14);
      cap.rotation.x=Math.PI/2; g.add(cap); }); }
  [-1.05,1.05].forEach(off=>g.add(rbox(.1,.95,.1,.03,M.woodDark,off,.48,0)));
  g.position.set(x,groundH(x,z),z); g.rotation.y=rot; dawnPropsGroup.add(g); return g;
}
function dawnSandbags(x,z,rot=0,n=5){
  const g=new THREE.Group();
  const bagM=new THREE.MeshStandardMaterial({color:0x9a8a68,map:fabricTex,
    bumpMap:fabricTex,bumpScale:.06,roughness:.95});
  for(let row=0;row<3;row++) for(let i=0;i<n-row;i++){
    const bag=capsule(.17,.42,bagM,(i-(n-row-1)/2)*.62+(row%2?.2:0),.19+row*.3,(row%2?.1:-.06));
    bag.rotation.z=Math.PI/2; bag.scale.y=1; bag.scale.z=.78; g.add(bag); }
  g.position.set(x,groundH(x,z),z); g.rotation.y=rot; dawnPropsGroup.add(g); return g;
}
function dawnFenceRun(x,z,rot,len=6){
  const g=new THREE.Group();
  const posts=Math.max(2,Math.round(len/1.5)+1);
  for(let i=0;i<posts;i++){ const px=-len/2+i*(len/(posts-1));
    const post=rbox(.15,1.12,.15,.04,M.wood,px,.56,0); post.rotation.z=rand(-.03,.03); g.add(post);
    g.add(sph(.1,M.woodDark,px,1.16,0)); }
  [.88,.45].forEach(y=>g.add(rbox(len,.13,.07,.03,M.plank,0,y,.06)));
  g.position.set(x,groundH(x,z),z); g.rotation.y=rot; dawnPropsGroup.add(g); return g;
}
function dawnLampPost(x,z){
  const g=new THREE.Group();
  g.add(cyl(.16,.22,.4,M.concrete,0,.2,0,14));
  g.add(cyl(.055,.075,3.4,M.metalDark,0,1.95,0,12));
  const arm=dawnTube([[0,3.6,0],[.45,3.85,0],[.85,3.8,0]],.04,M.metalDark,10); g.add(arm);
  g.add(sph(.17,new THREE.MeshBasicMaterial({color:0xffe2a8}),.88,3.68,0));
  const cap=new THREE.Mesh(new THREE.ConeGeometry(.3,.24,14),M.metalDark);
  cap.position.set(.88,3.9,0); cap.castShadow=true; g.add(cap);
  g.position.set(x,groundH(x,z),z); g.rotation.y=rand(0,6.28);
  dawnPropsGroup.add(g); return g;
}
{ // home camp dressing (clear of spawn 0,2 / campfire interact / facilities)
  dawnCrate(7.6,3.4,.4); dawnCrate(8.6,4.3,-.25,.85); dawnCrate(7.7,3.5,.15,.8,1);
  dawnBarrel(-7.6,2.6,0x4a6b8a); dawnBarrel(-8.5,3.5,0x7a5a3a,.92);
  dawnLogPile(-4.4,9.8,.5);
  dawnSandbags(10.5,-4.5,-.7,5);
  dawnFenceRun(-11,4.5,Math.PI/2.25,7);
  dawnFenceRun(13.5,6.5,Math.PI/1.8,6);
  dawnLampPost(6.2,-3.4); dawnLampPost(-9.5,11.5);
  // lantern + mug on the camp crate
  const lant=new THREE.Group();
  lant.add(cyl(.13,.16,.06,M.metalDark,0,.03,0,14));
  lant.add(cyl(.1,.12,.26,new THREE.MeshBasicMaterial({color:0xffd98a}),0,.2,0,14));
  lant.add(new THREE.Mesh(new THREE.ConeGeometry(.16,.14,14),M.metalDark));
  lant.children[2].position.y=.4;
  lant.position.set(7.6,groundH(7.6,3.4)+1.72,3.4); dawnPropsGroup.add(lant);
  // clothesline between two poles near tent
  const cl=new THREE.Group();
  [-1.9,1.9].forEach(off=>cl.add(cyl(.045,.06,2.1,M.woodDark,off,1.05,0,9)));
  cl.add(dawnTube([[-1.9,2.02,0],[0,1.86,0],[1.9,2.02,0]],.012,M.white,14));
  [[-1.15,0xe56b9a],[ -.25,0xf2f0ea],[.65,0x2e6fb7],[1.4,0xffd166]].forEach(([off,c])=>{
    const cloth=rbox(.68,.85,.045,.03,
      new THREE.MeshStandardMaterial({color:c,map:fabricTex,roughness:.9,side:THREE.DoubleSide}),
      off,1.5,0);
    cloth.rotation.z=rand(-.05,.05); cl.add(cloth); });
  cl.position.set(-9.8,groundH(-9.8,-1.5),-1.5); cl.rotation.y=.9; dawnPropsGroup.add(cl);
}
{ // town plaza dressing
  dawnCrate(147.5,151.5,.3); dawnCrate(148.6,152.4,-.2,.85);
  dawnBarrel(157.5,140.5,0x8a4a3a); dawnBarrel(158.4,141.4,0x5a6b7a,.92);
  dawnBarrel(143.5,138.5,0x4a6b5a);
  dawnSandbags(160,152,2.4,6);
  dawnLampPost(147,143); dawnLampPost(157,149.5);
  dawnFenceRun(144,154.5,.25,6.5);
  // market stall: posts, striped canopy, counter, produce spheres
  const stall=new THREE.Group();
  [[-1.5,-.8],[1.5,-.8],[-1.5,.8],[1.5,.8]].forEach(([px,pz])=>
    stall.add(cyl(.06,.075,2.5,M.woodDark,px,1.25,pz,10)));
  const canopy=rbox(3.7,.14,2.3,.06,
    new THREE.MeshStandardMaterial({color:0xc2554a,map:fabricTex,roughness:.85}),0,2.62,0);
  canopy.rotation.z=.06; stall.add(canopy);
  for(let i=0;i<7;i++){ const scallop=sph(.17,
      new THREE.MeshStandardMaterial({color:i%2?0xf2ead8:0xc2554a,roughness:.85}),
      -1.65+i*.55,2.5,1.14);
    scallop.scale.y=.62; stall.add(scallop); }
  stall.add(rbox(3.1,.12,1.5,.04,M.plank,0,1.02,0));
  stall.add(rbox(2.9,.85,1.3,.05,M.wood,0,.5,0));
  const produce=[0xe5484d,0xf08c2e,0xffd166,0x7cb45a,0x9b5de5];
  for(let i=0;i<14;i++) stall.add(sph(.14,
    new THREE.MeshStandardMaterial({color:produce[i%5],roughness:.5}),
    -1.25+(i%7)*.42,1.22+Math.floor(i/7)*.2,-.3+Math.floor(i/7)*.55));
  stall.position.set(143.5,groundH(143.5,147.5),147.5); stall.rotation.y=.65;
  dawnPropsGroup.add(stall);
  // plaza benches
  for(const [bx,bz,br] of [[148.5,149.5,.8],[155.5,142.5,-2.2]]){
    const bench=new THREE.Group();
    bench.add(rbox(2.1,.12,.55,.04,M.plank,0,.5,0));
    bench.add(rbox(2.1,.5,.1,.04,M.plank,0,.92,-.3));
    [-.85,.85].forEach(off=>bench.add(rbox(.12,.5,.5,.03,M.metalDark,off,.25,0)));
    bench.position.set(bx,groundH(bx,bz),bz); bench.rotation.y=br;
    dawnPropsGroup.add(bench); }
}
{ // camp / lake-shore dressing
  dawnCrate(17,20.5,.5,.9); dawnBarrel(18.1,21.3,0x4a6b8a,.9);
  dawnLogPile(12.5,24,-.4);
  dawnSandbags(-20,-12,1.1,5);
  dawnFenceRun(-24,8,Math.PI/2.6,7.5);
}

// ---------- 1.8.0 outer-ring landmarks (chunk-culled groups) ----------
{
  const std=(c,r=.85)=>new THREE.MeshStandardMaterial({color:c,roughness:r});
  const landmark=(x,z,build)=>{ const g=new THREE.Group();
    g.position.set(x,groundH(x,z),z); build(g); g.userData.chunk=true;
    scene.add(g); return g; };
  const cabin=(g,wall,roofC)=>{ g.add(box(7,3.4,5.6,std(wall),0,1.7,0));
    const roof=new THREE.Mesh(new THREE.ConeGeometry(5.4,2.6,4),std(roofC));
    roof.position.y=4.7; roof.rotation.y=Math.PI/4; roof.scale.set(1.15,1,.92);
    roof.castShadow=true; g.add(roof);
    g.add(box(1.1,2.2,.18,std(0x5a3d24),0,1.1,2.85));
    g.add(box(1.2,1.1,.14,new THREE.MeshBasicMaterial({color:0xffd98a}),-2,1.9,2.85));
    g.add(box(1.2,1.1,.14,new THREE.MeshBasicMaterial({color:0xffd98a}),2,1.9,2.85)); };
  landmark(-322,-248,g=>{ cabin(g,0x8a6a4c,0xeef4fa); // 雪峰小木屋
    g.add(cyl(.5,.6,2.2,M.stone,2.4,5,0,10));
    for(let i=0;i<7;i++) g.add(sph(rand(.7,1.5),std(0xf4f8fc,1),rand(-9,9),.3,rand(-8,8))); });
  landmark(338,-298,g=>{ // 沙漠綠洲: pool + palms
    const pool=new THREE.Mesh(new THREE.CircleGeometry(15,40),
      new THREE.MeshPhysicalMaterial({color:0x2fa8c8,transparent:true,opacity:.82,roughness:.08,clearcoat:1}));
    pool.rotation.x=-Math.PI/2; pool.position.y=.28; g.add(pool);
    for(let i=0;i<9;i++){ const a=i/9*6.28,x=Math.cos(a)*rand(17,23),z=Math.sin(a)*rand(17,23);
      const trunk=cyl(.16,.26,5.6,std(0x9a7a52),x,2.8,z,8); trunk.rotation.z=rand(-.14,.14); g.add(trunk);
      for(let j=0;j<6;j++){ const leaf=box(3.4,.08,.7,std(0x4da866),x,5.7,z);
        leaf.rotation.y=j/6*6.28; leaf.rotation.z=.5; leaf.position.x+=Math.cos(j/6*6.28)*1.4;
        leaf.position.z+=Math.sin(j/6*6.28)*1.4; g.add(leaf); } }
    cabin(g,0xe6d3ae,0xb56a3c); g.children[g.children.length-1].position.set(24,0,-14); });
  landmark(72,-428,g=>{ // 溫泉谷: steaming pools + torii-ish gate
    for(const [x,z,r] of [[0,0,11],[14,6,7],[-13,8,6]]){
      const pool=new THREE.Mesh(new THREE.CircleGeometry(r,36),
        new THREE.MeshPhysicalMaterial({color:0x7fd8cf,transparent:true,opacity:.78,roughness:.06,clearcoat:1}));
      pool.rotation.x=-Math.PI/2; pool.position.set(x,.3,z); g.add(pool);
      for(let i=0;i<10;i++){ const a=i/10*6.28;
        g.add(sph(rand(.6,1.1),M.stone,x+Math.cos(a)*r,.35,z+Math.sin(a)*r)); } }
    g.add(box(.5,6,.5,std(0xb03a30),-3.4,3,-16)); g.add(box(.5,6,.5,std(0xb03a30),3.4,3,-16));
    g.add(box(9,.6,.7,std(0xb03a30),0,6.1,-16)); g.add(box(7.4,.45,.55,std(0xb03a30),0,4.7,-16)); });
  landmark(-398,150,g=>{ // 竹林: instanced bamboo culms in one group
    const culmI=new THREE.InstancedMesh(new THREE.CylinderGeometry(.09,.12,7.5,7),
      std(0x5da85e,.7),220);
    const m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),
          v=new THREE.Vector3(),sc=new THREE.Vector3();
    for(let i=0;i<220;i++){ const a=rand(0,6.28),d=8+Math.sqrt(Math.random())*66;
      const x=Math.cos(a)*d,z=Math.sin(a)*d,k=rand(.75,1.35);
      e.set(rand(-.04,.04),rand(0,6.28),rand(-.04,.04)); q.setFromEuler(e);
      m4.compose(v.set(x,3.7*k,z),q,sc.set(k,k,k)); culmI.setMatrixAt(i,m4); }
    culmI.castShadow=true; g.add(culmI); cabin(g,0xd8c49a,0x4a6b4a); });
  landmark(428,176,g=>{ // 漁村港口: pier, crates, lighthouse, boats
    g.add(box(26,.7,5,M.woodDark,14,.8,10));
    for(let i=0;i<8;i++) g.add(cyl(.16,.16,1.8,M.woodDark,3+i*3.2,.4,12.2,8));
    for(let i=0;i<12;i++) g.add(box(1.5,1.5,1.5,M.wood,rand(-14,4),.75+(i>7?1.5:0),rand(-10,2)));
    const lh=cyl(1.5,2.1,11,std(0xf2ede2),22,5.5,-14,16); g.add(lh);
    g.add(cyl(1.62,1.8,2.2,std(0xc23b3b),22,7.6,-14,16));
    g.add(sph(1.05,new THREE.MeshBasicMaterial({color:0xffe9a0}),22,11.6,-14));
    for(const [x,z,r] of [[18,20,.4],[8,24,-.3],[-6,18,.9]]){
      const hull=box(5.4,1.1,2,std(0x7a5230),x,.65,z); hull.rotation.y=r; g.add(hull);
      g.add(cyl(.07,.07,4.6,M.woodDark,x,3,z,8)); }
    cabin(g,0xe8ddc4,0x3d6b8a); });
  landmark(306,372,g=>{ cabin(g,0xe2d2b8,0x9a4a34); // 楓葉谷
    for(let i=0;i<10;i++){ const a=rand(0,6.28),d=rand(10,30),x=Math.cos(a)*d,z=Math.sin(a)*d;
      g.add(cyl(.14,.24,3,M.trunk,x,1.5,z,9));
      g.add(sph(rand(1.5,2.3),std([0xd86a3a,0xe08a3a,0xc94f38][i%3],.95),x,4.1,z)); } });
  landmark(-286,392,g=>{ // 古城遺跡: stone gate, pillars, broken walls
    g.add(box(1.6,8,1.6,M.stone,-5,4,0)); g.add(box(1.6,8,1.6,M.stone,5,4,0));
    g.add(box(13,1.7,2,M.stone,0,8.6,0));
    for(let i=0;i<9;i++){ const x=-22+i*5.5;
      g.add(cyl(.75,.9,rand(2.5,6.5),M.stone,x,rand(1.2,3.2),-18,12)); }
    for(let i=0;i<7;i++) g.add(box(rand(3,7),rand(1,3.2),1.1,M.stone,rand(-24,24),rand(.5,1.6),rand(8,24)));
    g.add(box(16,1,12,M.stone,0,.5,-6)); });
  landmark(36,448,g=>{ // 大草原: windmill + fences + hay
    g.add(cyl(.3,.5,9,M.woodDark,0,4.5,0,10));
    for(let i=0;i<4;i++){ const blade=box(.5,5.4,.1,M.wood,0,9.6,0);
      blade.rotation.z=i*Math.PI/2+.4; blade.position.x=Math.sin(i*Math.PI/2+.4)*0;
      blade.translateY(0); g.add(blade); }
    for(let i=0;i<14;i++) g.add(box(.16,1.1,.16,M.woodDark,-26+i*4,.55,16));
    g.add(box(54,.12,.12,M.woodDark,0,.95,16));
    for(let i=0;i<8;i++){ const hay=cyl(1,1,1.5,std(0xdcc27a),rand(-30,30),1,rand(-24,8),12);
      hay.rotation.z=Math.PI/2; g.add(hay); } });
}

// ---------- graphics quality hooks (parent wires UI / auto-FPS) ----------
// applyGraphicsQuality('low'|'medium'|'high'|'ultra' | 0..3)
//   -> pixelRatio, shadow map size + extent, fog range, grass/bush/rock
//      instance counts, decor-tree layer visibility, water clarity, exposure.
// Safe to call repeatedly; returns the applied settings object.
const DAWN_QUALITY_LEVELS={
  low:   {pixelRatio:1.15,shadow:512, shadowExtent:40, fogNear:80,  fogFar:430,
          grass:.3,bushes:.38,rocks:.38,flowers:.38,decorLayers:false,props:true,
          waterOpacity:.66,exposure:1.02,cull:150,roadDetail:false},
  medium:{pixelRatio:1.5, shadow:1024,shadowExtent:48, fogNear:100, fogFar:640,
          grass:.62,bushes:.68,rocks:.68,flowers:.68,decorLayers:true,props:true,
          waterOpacity:.72,exposure:1.05,cull:210,roadDetail:true},
  high:  {pixelRatio:2,   shadow:2048,shadowExtent:56, fogNear:120, fogFar:880,
          grass:1,bushes:1,rocks:1,flowers:1,decorLayers:true,props:true,
          waterOpacity:.76,exposure:1.08,cull:300,roadDetail:true},
  ultra: {pixelRatio:2.5, shadow:2048,shadowExtent:66, fogNear:140, fogFar:1150,
          grass:1,bushes:1,rocks:1,flowers:1,decorLayers:true,props:true,
          waterOpacity:.8,exposure:1.11,cull:420,roadDetail:true},
};
let dawnQualityLevel='high';
let dawnCullDist=300;
function applyGraphicsQuality(level='high'){
  const names=['low','medium','high','ultra'];
  const name=typeof level==='number'?names[clamp(level|0,0,3)]
    :(DAWN_QUALITY_LEVELS[level]?level:'high');
  const q=DAWN_QUALITY_LEVELS[name]; dawnQualityLevel=name;
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,q.pixelRatio));
  renderer.setSize(innerWidth,innerHeight);
  dawnExposureBase=q.exposure; renderer.toneMappingExposure=q.exposure;
  if(sun.shadow.mapSize.x!==q.shadow){
    sun.shadow.mapSize.set(q.shadow,q.shadow);
    if(sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map=null; }
  }
  const ext=q.shadowExtent, sc=sun.shadow.camera;
  sc.left=-ext; sc.right=ext; sc.top=ext; sc.bottom=-ext; sc.updateProjectionMatrix();
  scene.fog.near=q.fogNear; scene.fog.far=q.fogFar;
  dawnCullDist=q.cull||300;
  camera.far=Math.max(1100,q.fogFar+260); camera.updateProjectionMatrix();
  const setCount=(im,frac)=>{ if(im&&im.userData.fullCount!=null)
    im.count=Math.max(0,Math.floor(im.userData.fullCount*frac)); };
  setCount(dawnQualityObjects.grass,q.grass);
  setCount(dawnQualityObjects.bushes,q.bushes);
  setCount(dawnQualityObjects.decorRocks,q.rocks);
  if(dawnQualityObjects.flowers){
    setCount(dawnQualityObjects.flowers.stems,q.flowers);
    setCount(dawnQualityObjects.flowers.heads,q.flowers); }
  const dt2=dawnQualityObjects.decorTrees||{};
  if(dt2.cone2) dt2.cone2.visible=q.decorLayers;
  if(dt2.ball2) dt2.ball2.visible=q.decorLayers;
  if(dawnQualityObjects.props) dawnQualityObjects.props.visible=q.props;
  const rd=dawnQualityObjects.roads||{};
  if(rd.shoulder) rd.shoulder.visible=q.roadDetail;   // low tier: deck+paint only
  if(rd.disc) rd.disc.visible=q.roadDetail;
  for(const w of dawnQualityObjects.water||[])
    if(w.material) w.material.opacity=q.waterOpacity;
  return {level:name,...q};
}
// Per-frame graphics animation: water bump drift, foam pulse, grass wind,
// sparkle strength by sunlight. Called from loop(); cheap, no allocations.
function animateDawnGraphics(t){
  waterBumpTex.offset.set((t*.014)%1,(t*.009)%1);
  dawnFoamRings.forEach((ring,i)=>{
    const ph=t*.85+i*1.37;
    const k=1+Math.sin(ph)*.012;
    ring.scale.set(k,k,1);
    ring.material.opacity=.2+Math.max(0,Math.sin(ph))*.24;
  });
  if(dawnGrassShader) dawnGrassShader.uniforms.uDawnTime.value=t;
  if(dawnWaterSparkles)
    dawnWaterSparkles.material.opacity=.12+clamp(sun.intensity/2.4,0,1)*.5;
  if(dawnQualityObjects.campEmber)
    dawnQualityObjects.campEmber.material.color.setHSL(.055,.92,.5+Math.sin(t*7.3)*.07);
}
window.__dawnQualityObjects=dawnQualityObjects;
window.applyGraphicsQuality=applyGraphicsQuality;
window.__dawnGraphics={applyGraphicsQuality,objects:dawnQualityObjects,scene,renderer,camera,sun,
  textures:dawnTextures,levels:DAWN_QUALITY_LEVELS,
  get level(){ return dawnQualityLevel; }};
applyGraphicsQuality(S.quality==='auto'
  ?'high':S.quality);

// 加油站: canopy + pumps + sign (refuel with E, free & easy)
for(const gs of GAS_STATIONS){
  const g=new THREE.Group();
  g.add(box(11,.35,8,new THREE.MeshStandardMaterial({color:0xe8eef4,roughness:.5}),0,4.6,0));
  g.add(box(11.2,.5,8.2,new THREE.MeshStandardMaterial({color:0xc23b3b,roughness:.6}),0,4.35,0));
  [[-4.8,-3.2],[4.8,-3.2],[-4.8,3.2],[4.8,3.2]].forEach(([x,z])=>g.add(cyl(.14,.14,4.4,M.stone,x,2.2,z,8)));
  [-2.6,0,2.6].forEach(x=>{
    g.add(box(.75,1.35,.55,new THREE.MeshStandardMaterial({color:0xf2f0ea,roughness:.5}),x,.68,0));
    g.add(box(.55,.5,.06,new THREE.MeshBasicMaterial({color:0x9fe8ff}),x,.95,.3));
    g.add(box(.55,.22,.06,new THREE.MeshBasicMaterial({color:0xffd166}),x,.5,.3));
  });
  g.add(box(5,2.9,3.6,new THREE.MeshStandardMaterial({color:0xd8e2ea,roughness:.85}),0,1.45,-6.4));
  g.add(box(4.4,1.5,.1,M.glass,0,1.6,-4.55));
  const sign=nameSprite('⛽ '+gs.name,'#ffd98a'); sign.position.y=6.1; sign.scale.set(3.4,.85,1); g.add(sign);
  const pl=new THREE.PointLight(0xfff2d8,10,18,1.6); pl.position.y=4.1; g.add(pl);
  g.position.set(gs.x,groundH(gs.x,gs.z),gs.z); g.rotation.y=gs.x>100?2.2:-.4; scene.add(g);
}
// highway signs
for(const [x,z,t] of [[206,-4,'🛣️ 高速公路'],[-206,6,'🛣️ 高速公路'],[-4,-192,'🛣️ 高速公路'],[8,192,'🛣️ 高速公路']]){
  const g=new THREE.Group();
  g.add(cyl(.09,.11,3.4,M.stone,-1.4,1.7,0,7)); g.add(cyl(.09,.11,3.4,M.stone,1.4,1.7,0,7));
  g.add(box(4.4,1.15,.12,new THREE.MeshStandardMaterial({color:0x14665a,roughness:.6}),0,3.6,0));
  const label=nameSprite(t,'#ffffff'); label.position.set(0,3.62,.12); label.scale.set(3.8,.95,1); g.add(label);
  g.position.set(x,groundH(x,z),z); g.rotation.y=Math.atan2(-x,-z); scene.add(g);
}


// ---------- 海灣碼頭 + 小機場跑道 ----------
{ // dock: pier into the sea, mooring posts, lamps, sign
  const g=new THREE.Group();
  for(let i=0;i<16;i++) g.add(box(2.6,.18,1.15,M.plank,i*1.18,.55,0));
  for(let i=0;i<5;i++){ const x=i*4.2;
    g.add(cyl(.13,.13,1.9,M.woodDark,x,-.1,-1.15,7));
    g.add(cyl(.13,.13,1.9,M.woodDark,x,-.1,1.15,7));
    g.add(sph(.17,new THREE.MeshBasicMaterial({color:0xffd98a}),x,1.75,-1.15));
    g.add(cyl(.05,.05,1.15,M.woodDark,x,1.15,-1.15,6));
  }
  g.add(box(5.5,2.6,4,new THREE.MeshStandardMaterial({color:0xe8eef4,roughness:.8}),-4,1.3,4.6));
  g.add(box(5.9,.3,4.4,M.roof,-4,2.85,4.6));
  const sign=nameSprite('⛵ 海灣碼頭・大遊艇（E 上船）','#bfeaff');
  sign.position.set(2,4.4,0); sign.scale.set(4.6,1.15,1); g.add(sign);
  g.position.set(DOCK_POS.x,0,DOCK_POS.z); scene.add(g);
}
{ // runway: asphalt strip, markings, threshold, edge lights, hangar, windsock
  const g=new THREE.Group();
  const asphalt=new THREE.MeshStandardMaterial({color:0x33373e,roughness:.92});
  const strip=box(RUNWAY.len,.12,RUNWAY.wid,asphalt,0,.06,0); strip.receiveShadow=true; g.add(strip);
  for(let x=-RUNWAY.len/2+8;x<RUNWAY.len/2-4;x+=10)
    g.add(box(4.6,.05,.55,M.white,x,.15,0));
  for(const endX of [-RUNWAY.len/2+3,RUNWAY.len/2-3])
    for(let i=-2;i<=2;i++) g.add(box(5,.05,.8,M.white,endX,.15,i*2.3));
  for(let x=-RUNWAY.len/2;x<=RUNWAY.len/2;x+=12) for(const side of [-1,1])
    g.add(sph(.17,new THREE.MeshBasicMaterial({color:0xffe9a8}),x,.3,side*(RUNWAY.wid/2+.7)));
  const num=nameSprite('09','#ffffff'); num.position.set(-RUNWAY.len/2+11,1.1,0);
  num.scale.set(3.4,.85,1); g.add(num);
  g.position.set(RUNWAY.x,.55,RUNWAY.z); scene.add(g);
  // hangar
  const hg=new THREE.Group();
  hg.add(box(17,5.5,13,new THREE.MeshStandardMaterial({color:0x9fb4c4,roughness:.65,metalness:.35}),0,2.75,0));
  const roof=new THREE.Mesh(new THREE.CylinderGeometry(7.2,7.2,17.4,18,1,false,0,Math.PI),
    new THREE.MeshStandardMaterial({color:0x5d7d94,roughness:.6,metalness:.4,side:THREE.DoubleSide}));
  roof.rotation.z=Math.PI/2; roof.rotation.y=Math.PI/2; roof.position.y=5.5; roof.castShadow=true; hg.add(roof);
  hg.add(box(11,4.6,.25,new THREE.MeshStandardMaterial({color:0x39424f,roughness:.7}),0,2.3,6.6));
  const hSign=nameSprite('🛩️ 小機場・機棚（E 上飛機）','#ffe9b8');
  hSign.position.set(0,8.6,6.8); hSign.scale.set(5,1.25,1); hg.add(hSign);
  hg.position.set(HANGAR_POS.x,.55,HANGAR_POS.z); scene.add(hg);
  // windsock
  const ws=new THREE.Group();
  ws.add(cyl(.06,.08,5.4,M.stone,0,2.7,0,7));
  const sock=new THREE.Mesh(new THREE.ConeGeometry(.55,2.6,10),
    new THREE.MeshStandardMaterial({color:0xff8c42,roughness:.8}));
  sock.rotation.z=Math.PI/2.25; sock.position.set(1.35,5.15,0); ws.add(sock);
  ws.position.set(-96,.55,228); scene.add(ws);
  window.__windsock=sock;
}

// ---------- 家裡浴室 + 健身角（固定設施，也可自己蓋） ----------
const BODY_FACILITIES=[
  {kind:'toilet',icon:'🚽',name:'家裡馬桶',x:-10.5,z:-7.5},
  {kind:'shower',icon:'🚿',name:'家裡淋浴間',x:-12.6,z:-7.5},
  {kind:'sink',icon:'🚰',name:'洗手台',x:-8.6,z:-9.4},
  {kind:'treadmill',icon:'🏃',name:'跑步機',x:11.5,z:13.5},
  {kind:'benchPress',icon:'🏋️',name:'臥推椅',x:14.2,z:13.5},
  {kind:'dumbbells',icon:'💪',name:'啞鈴架',x:12.8,z:16.2},
  {kind:'treadmill',icon:'🏃',name:'小鎮健身房跑步機',x:142,z:156},
  {kind:'benchPress',icon:'🏋️',name:'小鎮健身房臥推',x:146,z:156},
  {kind:'dumbbells',icon:'💪',name:'小鎮健身房啞鈴',x:144,z:159},
];
{
  // bathroom floor + walls (open-front so it reads as a bathroom)
  const bath=new THREE.Group();
  bath.add(box(6.4,.16,4.6,new THREE.MeshStandardMaterial({color:0xd8e8ee,roughness:.6}),0,.08,0));
  bath.add(box(6.4,2.6,.18,new THREE.MeshStandardMaterial({color:0xbfe0ea,roughness:.75}),0,1.3,-2.25));
  bath.add(box(.18,2.6,4.6,new THREE.MeshStandardMaterial({color:0xbfe0ea,roughness:.75}),-3.15,1.3,0));
  bath.add(box(6.6,.18,4.8,M.roof,0,2.72,0));
  const bSign=nameSprite('🛁 家裡浴室','#bfeaff'); bSign.position.set(0,3.6,0);
  bSign.scale.set(3.2,.8,1); bath.add(bSign);
  bath.position.set(-10.5,groundH(-10.5,-8.2),-8.2); scene.add(bath);
  // gym corner mat + sign
  const gym=new THREE.Group();
  gym.add(box(6.2,.12,5.2,new THREE.MeshStandardMaterial({color:0x2e4a3a,roughness:.95}),0,.06,0));
  const gSign=nameSprite('🏋️ 家園健身角','#b6ffb0'); gSign.position.set(0,3.2,-2.4);
  gSign.scale.set(3.4,.85,1); gym.add(gSign);
  gym.position.set(12.8,groundH(12.8,14.6),14.6); scene.add(gym);
  const townGym=new THREE.Group();
  townGym.add(box(8,.12,6,new THREE.MeshStandardMaterial({color:0x3a3f57,roughness:.95}),0,.06,0));
  const tgSign=nameSprite('🏋️ 小鎮健身房','#ffe9b8'); tgSign.position.set(0,3.6,-2.8);
  tgSign.scale.set(3.8,.95,1); townGym.add(tgSign);
  townGym.position.set(144,groundH(144,157),157); scene.add(townGym);
}

// ---------- 家園：停車區 / 車庫 + 菜園 ----------
const gardenPlotMeshes=[];
let gardenFenceGroup=null;
function plotPos(i){ return {x:GARDEN_POS.x-4.5+(i%4)*3, z:GARDEN_POS.z-2.2+Math.floor(i/4)*3.1}; }
function cropStage(plot){
  if(!plot?.crop) return -1;
  const nowH=S.day*24+S.time;
  const growH=CROPS[plot.crop].hours*(plot.watered?.72:1);
  const f=clamp((nowH-plot.plantedAt)/growH,0,1);
  return f>=1?3:f>.62?2:f>.28?1:0;
}
function refreshGardenVisuals(){
  gardenPlotMeshes.forEach((g,i)=>{
    const plot=S.garden.plots[i], unlocked=i<gardenPlotCount();
    g.visible=true;
    const soil=g.children[0];
    soil.material.color.set(unlocked?(plot?.watered?0x4a3220:0x6b4a2e):0x8a8d7a);
    // clear crop sprouts (children after soil+frame)
    while(g.children.length>2) g.remove(g.children[2]);
    if(!unlocked){
      const sign=nameSprite('🔒 待開墾','#cfd8dc'); sign.position.y=1.15; sign.scale.set(1.7,.42,1); g.add(sign);
      return;
    }
    if(plot?.crop){
      const stage=cropStage(plot), c=CROPS[plot.crop];
      const leafM=new THREE.MeshStandardMaterial({color:0x3f9c4f,roughness:.9});
      const cropM=new THREE.MeshStandardMaterial({color:c.color,roughness:.65});
      const n=stage===0?3:5, h=[.22,.5,.85,1.05][stage];
      for(let k=0;k<n;k++){
        const x=-.8+(k%3)*.8, z=-.55+Math.floor(k/3)*1.0;
        const stem=cyl(.035,.05,h,leafM,x,.28+h/2,z,6); g.add(stem);
        const top=sph(stage>=2?.24:.16,stage>=2?cropM:leafM,x,.34+h,z);
        top.scale.y=stage===3&&plot.crop==='pumpkin'?.72:1; g.add(top);
        if(stage>=1){ const leaf=sph(.17,leafM,x+.17,.42+h*.55,z); leaf.scale.set(1,.45,.7); g.add(leaf); }
      }
      if(stage===3){
        const label=nameSprite(`${c.icon} 可收成！`,'#b6ffb0');
        label.position.y=2.0; label.scale.set(1.9,.48,1); g.add(label);
      }
    }
  });
  if(gardenFenceGroup) gardenFenceGroup.visible=!!S.garden.fence;
}
{
  // 停車區：水泥地坪、停車格線、遮棚、工具櫃、招牌
  const g=new THREE.Group();
  const pad=box(15,.14,11,new THREE.MeshStandardMaterial({color:0x9aa0a6,roughness:.95}),0,.07,0);
  pad.receiveShadow=true; g.add(pad);
  const lineM=new THREE.MeshBasicMaterial({color:0xffffff});
  [-5.4,-1.8,1.8,5.4].forEach(x=>g.add(box(.16,.16,9.6,lineM,x,.1,0)));
  g.add(box(14.6,.16,.16,new THREE.MeshBasicMaterial({color:0xffd166}),0,.1,5.2));
  // canopy over car/moto spots
  [[-6.8,-4.6],[3.2,-4.6],[-6.8,4.6],[3.2,4.6]].forEach(([x,z])=>g.add(cyl(.11,.11,3.6,M.woodDark,x,1.8,z,8)));
  const canopy=box(11,.16,10,new THREE.MeshStandardMaterial({color:0x3a6ea5,roughness:.65}),-1.8,3.72,0);
  canopy.rotation.z=.045; g.add(canopy);
  // tool cabinet + tires + cones
  g.add(box(2.2,1.5,.7,new THREE.MeshStandardMaterial({color:0xa83226,roughness:.55,metalness:.4}),6.2,.82,-4.4));
  [-.6,0,.6].forEach(x=>g.add(box(.5,.1,.06,M.white,6.2+x,1.15,-4.02)));
  for(let i=0;i<3;i++){ const tire=new THREE.Mesh(new THREE.TorusGeometry(.42,.16,9,20),
    new THREE.MeshStandardMaterial({color:0x181a1d,roughness:.92}));
    tire.rotation.x=Math.PI/2; tire.position.set(6.4,.22+i*.34,-2.6); tire.castShadow=true; g.add(tire); }
  [[-6.6,5.6],[5.8,5.6]].forEach(([x,z])=>{
    const cone=new THREE.Mesh(new THREE.ConeGeometry(.3,.75,12),
      new THREE.MeshStandardMaterial({color:0xff7b2e,roughness:.7}));
    cone.position.set(x,.38,z); cone.castShadow=true; g.add(cone);
    g.add(box(.55,.08,.55,M.white,x,.04,z));
  });
  const label=nameSprite('🚙 車庫・停車區（E 選車/改裝）','#ffd98a');
  label.position.set(0,4.9,0); label.scale.set(4.6,1.15,1); g.add(label);
  g.position.set(PARKING_POS.x,groundH(PARKING_POS.x,PARKING_POS.z),PARKING_POS.z);
  scene.add(g);
}
{
  // 菜園：12 塊菜畦（先開 8 塊）、水桶、招牌、圍欄（可建造）
  const g=new THREE.Group();
  g.add(box(14.5,.12,11,new THREE.MeshStandardMaterial({color:0x7a9a52,roughness:1}),0,.05,0));
  for(let i=0;i<12;i++){
    const {x,z}=plotPos(i);
    const bed=new THREE.Group();
    const soil=box(2.5,.34,2.2,new THREE.MeshStandardMaterial({color:0x6b4a2e,roughness:1}),0,.2,0);
    bed.add(soil);
    // wooden frame
    const frame=new THREE.Group();
    [[0,-1.12,2.6,.12],[0,1.12,2.6,.12],[-1.28,0,.12,2.35],[1.28,0,.12,2.35]]
      .forEach(([fx,fz,fw,fd])=>frame.add(box(fw,.42,fd,M.wood,fx,.22,fz)));
    bed.add(frame);
    bed.position.set(x-GARDEN_POS.x,0,z-GARDEN_POS.z);
    g.add(bed); gardenPlotMeshes.push(bed);
  }
  // watering can + barrels + compost
  const can=cyl(.3,.36,.55,new THREE.MeshStandardMaterial({color:0x3d8fc4,metalness:.5,roughness:.4}),6.4,.32,4.4,12);
  g.add(can);
  const spout=cyl(.05,.08,.8,M.stone,6.05,.45,4.4,7); spout.rotation.z=.9; g.add(spout);
  [[-6.6,4.5],[-5.7,4.6]].forEach(([x,z])=>g.add(cyl(.42,.42,.95,M.wood,x,.5,z,12)));
  g.add(box(1.7,.8,1.1,new THREE.MeshStandardMaterial({color:0x5d4a2e,roughness:1}),6.2,.42,-4.5));
  const label=nameSprite('🌱 家園菜園（E 種菜）','#b6ffb0');
  label.position.set(0,2.7,-5.2); label.scale.set(3.8,.95,1); g.add(label);
  // fence (buildable, toggled by save)
  gardenFenceGroup=new THREE.Group();
  const fenceM=M.wood;
  for(let x=-7;x<=7;x+=1.4){
    if(Math.abs(x)<1) continue; // gate gap
    gardenFenceGroup.add(box(.13,1.05,.13,fenceM,x,.52,-5.5));
    gardenFenceGroup.add(box(.13,1.05,.13,fenceM,x,.52,5.5));
  }
  for(let z=-5.5;z<=5.5;z+=1.4){
    gardenFenceGroup.add(box(.13,1.05,.13,fenceM,-7.2,.52,z));
    gardenFenceGroup.add(box(.13,1.05,.13,fenceM,7.2,.52,z));
  }
  gardenFenceGroup.add(box(14.5,.1,.08,fenceM,0,.88,-5.5));
  gardenFenceGroup.add(box(14.5,.1,.08,fenceM,0,.88,5.5));
  gardenFenceGroup.add(box(.08,.1,11,fenceM,-7.2,.88,0));
  gardenFenceGroup.add(box(.08,.1,11,fenceM,7.2,.88,0));
  g.add(gardenFenceGroup);
  g.position.set(GARDEN_POS.x,groundH(GARDEN_POS.x,GARDEN_POS.z),GARDEN_POS.z);
  scene.add(g);
  refreshGardenVisuals();
}
function gardenSync(announce=true){
  refreshGardenVisuals(); save(true);
  netSend({type:'garden',mode:'update',garden:cleanGarden(S.garden),
    text:announce?`${S.name} 整理菜園 🌱`:undefined});
}

// ---------- characters ----------
// Detailed survivor model (黎明覺醒-leaning, smooth rounded geometry):
// proportioned body, face/hair, layered clothing + chest rig + backpack,
// jointed arms (elbow) / legs (knee), detailed held weapons.
// userData contract preserved: armL/armR/legL/legR, held, bow, gun, torso,
// outfitGroup, mShirt/mPants/mHair, hairTop, longHairMesh, armMesh*/legMesh*,
// outfitId, walkPhase. Extras: body, head, elbowL/R, kneeL/R, handL/R,
// backpack, mSkin, stance, animTime.
function makePerson({skin=0xf2c49b,shirt=0x2e6fb7,pants=0x33415c,hair=0x2b2118,longHair=false}={}){
  const g=new THREE.Group();
  const body=new THREE.Group(); g.add(body); // bob / lean / crouch / prone root
  const mSkin=new THREE.MeshStandardMaterial({color:skin,map:fabricTex,roughness:.55});
  const mShirt=new THREE.MeshStandardMaterial({color:shirt,map:fabricTex,
    bumpMap:fabricTex,bumpScale:.04,roughness:.82,side:THREE.DoubleSide});
  const mPants=new THREE.MeshStandardMaterial({color:pants,map:fabricTex,
    bumpMap:fabricTex,bumpScale:.04,roughness:.86});
  const mHair=new THREE.MeshStandardMaterial({color:hair,map:hairTex,roughness:.72,
    side:THREE.DoubleSide});
  const mWebbing=new THREE.MeshStandardMaterial({color:0x3d4436,map:fabricTex,roughness:.9});
  const mLeather=new THREE.MeshStandardMaterial({color:0x5d4030,map:fabricTex,roughness:.72});
  const mBoot=new THREE.MeshStandardMaterial({color:0x3a3129,map:fabricTex,roughness:.68});
  const mDark=new THREE.MeshStandardMaterial({color:0x23262b,roughness:.6});
  const mGear=M.camo;

  // ----- pelvis / torso layers -----
  body.add(rbox(.44,.3,.29,.1,mPants,0,.94,0));                    // pelvis
  body.add(rbox(.46,.36,.29,.1,mShirt,0,1.13,0));                  // abdomen
  const torso=rbox(.52,.42,.32,.11,mShirt,0,1.37,0); body.add(torso); // chest
  [-1,1].forEach(sd=>{ // open jacket panels + shoulder caps
    const panel=rbox(.2,.54,.055,.025,mShirt,sd*.155,1.25,.165);
    panel.rotation.y=-sd*.14; panel.rotation.z=sd*.05; body.add(panel);
    const shoulder=sph(.145,mShirt,sd*.315,1.48,0);
    shoulder.scale.set(1,.88,1); body.add(shoulder); });
  body.add(rbox(.04,.52,.03,.012,mWebbing,0,1.26,.185));           // zipper placket
  const collar=new THREE.Mesh(new THREE.TorusGeometry(.155,.048,10,24),mShirt);
  collar.rotation.x=Math.PI/2; collar.position.y=1.545; collar.scale.set(1,1,.82);
  collar.castShadow=true; body.add(collar);
  body.add(cyl(.085,.1,.18,mSkin,0,1.58,0,14));                    // neck

  // ----- chest rig / vest / pouches / belt -----
  body.add(rbox(.42,.34,.085,.04,mGear,0,1.09,.175));              // rig plate
  [.985,1.085,1.185].forEach(y=>body.add(rbox(.38,.042,.028,.012,mWebbing,0,y,.222))); // MOLLE
  [-.145,0,.145].forEach(px=>{                                     // mag pouches
    body.add(rbox(.115,.21,.075,.03,mGear,px,1.03,.245));
    body.add(rbox(.12,.075,.08,.03,mWebbing,px,1.145,.245)); });
  [-1,1].forEach(sd=>body.add(rbox(.09,.24,.2,.035,mGear,sd*.275,1.06,.03))); // side pouches
  body.add(rbox(.11,.19,.07,.03,mWebbing,-.21,1.34,.185));         // radio pouch
  body.add(cyl(.012,.012,.3,mDark,-.24,1.58,.185,7));              // antenna
  body.add(sph(.028,mDark,-.24,1.73,.185));
  const chestStrap=rbox(.52,.06,.028,.012,mWebbing,0,1.33,.205);   // diagonal strap
  chestStrap.rotation.z=.42; body.add(chestStrap);
  body.add(rbox(.09,.07,.035,.012,M.metalMid,.13,1.42,.215));      // buckle
  const belt=new THREE.Mesh(new THREE.TorusGeometry(.265,.052,10,28),mLeather);
  belt.rotation.x=Math.PI/2; belt.position.y=.955; belt.scale.set(1,1,.78);
  belt.castShadow=true; body.add(belt);
  body.add(rbox(.12,.085,.04,.015,M.brass,0,.955,.225));           // belt buckle
  [-.24,.24].forEach(px=>body.add(rbox(.13,.16,.08,.03,mGear,px,.9,-.14))); // belt pouches
  const holster=rbox(.1,.27,.15,.035,mLeather,.31,.79,.02);        // thigh holster
  holster.rotation.z=.07; body.add(holster);
  body.add(rbox(.055,.12,.07,.02,mDark,.315,.95,.02));             // pistol grip peek

  // ----- backpack + straps / bedroll / canteen -----
  const backpack=new THREE.Group(); body.add(backpack);
  backpack.add(rbox(.47,.62,.27,.1,mGear,0,1.24,-.315));
  const bpFlap=rbox(.49,.2,.3,.08,mGear,0,1.53,-.32); bpFlap.rotation.x=-.14; backpack.add(bpFlap);
  backpack.add(rbox(.35,.38,.1,.045,mGear,0,1.15,-.48));           // rear pocket
  backpack.add(rbox(.36,.1,.105,.04,mWebbing,0,1.36,-.48));        // pocket flap
  [-1,1].forEach(sd=>{
    backpack.add(rbox(.11,.32,.21,.04,mGear,sd*.29,1.13,-.31));    // side pockets
    backpack.add(rbox(.06,.56,.03,.012,mWebbing,sd*.155,1.24,-.465)); // compression straps
    // shoulder strap: front chest -> over shoulder -> pack top
    body.add(dawnTube([[sd*.17,1.3,.2],[sd*.19,1.5,.17],[sd*.2,1.6,-.02],
      [sd*.19,1.56,-.3]],.042,mWebbing,16));
    body.add(rbox(.085,.1,.035,.012,M.metalMid,sd*.17,1.38,.215)); // strap buckle
  });
  const bedroll=capsule(.135,.36,new THREE.MeshStandardMaterial({color:0x7a6a4e,
    map:fabricTex,roughness:.9}),0,1.7,-.33);
  bedroll.rotation.z=Math.PI/2; backpack.add(bedroll);
  [-.15,.15].forEach(off=>{ const strap=new THREE.Mesh(
      new THREE.TorusGeometry(.14,.02,8,20),mWebbing);
    strap.rotation.y=Math.PI/2; strap.position.set(off,1.7,-.33);
    strap.castShadow=true; backpack.add(strap); });
  const canteen=cyl(.078,.085,.21,new THREE.MeshStandardMaterial({color:0x5a6b4a,
    roughness:.45,metalness:.35}),-.36,1.04,-.3,16); backpack.add(canteen);
  backpack.add(cyl(.035,.035,.06,M.metalDark,-.36,1.18,-.3,10));
  const mug=cyl(.055,.05,.1,M.metalMid,.36,1.02,-.32,14); backpack.add(mug);
  const mugHandle=new THREE.Mesh(new THREE.TorusGeometry(.045,.012,7,16),M.metalMid);
  mugHandle.position.set(.42,1.02,-.32); mugHandle.castShadow=true; backpack.add(mugHandle);
  backpack.add(rbox(.15,.11,.025,.01,new THREE.MeshStandardMaterial({color:0xd97706,
    roughness:.8}),0,1.42,-.545));                                  // patch
  const biner=new THREE.Mesh(new THREE.TorusGeometry(.05,.014,7,18),M.brass);
  biner.position.set(.25,1.44,-.5); biner.castShadow=true; backpack.add(biner);
  const axeHandle=cyl(.026,.032,.72,M.woodDark,.33,1.28,-.42,9);   // camp axe
  axeHandle.rotation.z=.5; backpack.add(axeHandle);
  const axeHead=rbox(.2,.13,.045,.02,M.metalMid,.16,1.58,-.42);
  axeHead.rotation.z=.5; backpack.add(axeHead);

  // ----- head / face / hair -----
  const head=new THREE.Group(); head.position.set(0,1.74,0); head.scale.setScalar(.86); body.add(head);
  const skull=sph(.235,mSkin,0,0,0); skull.scale.set(.92,1.06,.98); head.add(skull);
  const jaw=sph(.16,mSkin,0,-.13,.045); jaw.scale.set(.88,.82,.92); head.add(jaw);
  const chin=sph(.07,mSkin,0,-.21,.1); chin.scale.set(1,.75,.9); head.add(chin);
  [-1,1].forEach(sd=>{
    const ear=sph(.055,mSkin,sd*.215,-.02,0); ear.scale.set(.45,.85,.65); head.add(ear);
    const cheek=sph(.062,new THREE.MeshStandardMaterial({color:0xe89a7a,roughness:.8,
      transparent:true,opacity:.16}),sd*.125,-.075,.165);
    cheek.scale.set(1,.72,.45); cheek.castShadow=false; head.add(cheek);
    // eye: white + iris + highlight + upper lid line
    const eyeW=sph(.03,new THREE.MeshStandardMaterial({color:0xffffff,roughness:.25}),
      sd*.082,.035,.2); eyeW.scale.set(1,1.12,.55); eyeW.castShadow=false; head.add(eyeW);
    const iris=sph(.016,new THREE.MeshStandardMaterial({color:0x2b1d14,roughness:.2}),
      sd*.082,.038,.228); iris.scale.set(1,1.15,.5); iris.castShadow=false; head.add(iris);
    const glint=sph(.007,new THREE.MeshBasicMaterial({color:0xffffff}),
      sd*.074,.052,.242); glint.castShadow=false; head.add(glint);
    const brow=rbox(.085,.02,.025,.008,mHair,sd*.085,.105,.205);
    brow.rotation.z=-sd*.14; brow.rotation.y=sd*.18; head.add(brow);
  });
  const nose=sph(.042,mSkin,0,-.035,.225); nose.scale.set(.72,1.15,.95); head.add(nose);
  const mouth=rbox(.075,.018,.02,.008,new THREE.MeshStandardMaterial({color:0xa85a52,
    roughness:.6}),0,-.145,.2); mouth.rotation.x=.18; head.add(mouth);
  const lowerLip=sph(.032,new THREE.MeshStandardMaterial({color:0xc07a6a,roughness:.6}),
    0,-.165,.19); lowerLip.scale.set(1.25,.55,.6); head.add(lowerLip);
  // hair cap (partial sphere shell swept back) + fringe + side locks
  const hairTop=new THREE.Mesh(new THREE.SphereGeometry(.252,24,18,0,Math.PI*2,0,Math.PI*.62),mHair);
  hairTop.position.set(0,.035,-.028); hairTop.rotation.x=-.42;
  hairTop.scale.set(.96,1.02,1.02); hairTop.castShadow=true; head.add(hairTop);
  const hairBack=sph(.225,mHair,0,.02,-.085); hairBack.scale.set(.95,1.02,.82); head.add(hairBack);
  for(let i=0;i<5;i++){ const fx=-.13+i*.065;
    const fringe=sph(.062,mHair,fx,.165-Math.abs(i-2)*.012,.165);
    fringe.scale.set(1,.78,.72); head.add(fringe); }
  [-1,1].forEach(sd=>{
    const lock=capsule(.045,.1,mHair,sd*.205,.02,.06); lock.rotation.z=sd*.12; head.add(lock);
  });
  // long hair (group; .visible toggled by applyOutfit like the old mesh)
  const longHairMesh=new THREE.Group();
  const backPanel=capsule(.185,.48,mHair,0,1.3,-.27);
  backPanel.scale.set(1.18,1,.52); longHairMesh.add(backPanel);
  [-1,1].forEach(sd=>{
    const strand=capsule(.052,.34,mHair,sd*.235,1.42,.03);
    strand.rotation.z=sd*.06; longHairMesh.add(strand);
    const tip=sph(.075,mHair,sd*.12,1.0,-.28); tip.scale.set(1,1.3,.6); longHairMesh.add(tip);
  });
  longHairMesh.visible=longHair; body.add(longHairMesh);
  const outfitGroup=new THREE.Group(); body.add(outfitGroup); // skirt/robe/hat per outfit

  // ----- jointed arms (shoulder -> elbow -> hand) -----
  function mkArm(sd){
    const arm=new THREE.Group(); arm.position.set(sd*.335,1.45,0); body.add(arm);
    const sleeve=capsule(.1,.17,mShirt,0,-.17,0); arm.add(sleeve);
    arm.add(cyl(.098,.09,.1,mWebbing,0,-.305,0,14));               // cuff band
    const elbow=new THREE.Group(); elbow.position.set(0,-.34,0); arm.add(elbow);
    elbow.add(sph(.082,mShirt,0,0,0));                             // elbow ball
    elbow.add(capsule(.078,.16,mShirt,0,-.15,0));                  // forearm sleeve
    elbow.add(cyl(.062,.058,.09,mSkin,0,-.285,0,12));              // wrist
    const hand=new THREE.Group(); hand.position.set(0,-.34,.01); elbow.add(hand);
    hand.add(rbox(.115,.09,.07,.03,mWebbing,0,.015,0));            // fingerless glove
    hand.add(rbox(.105,.13,.06,.028,mSkin,0,-.055,.005));          // palm
    for(let i=0;i<4;i++){ const f=capsule(.021,.045,mSkin,-.04+i*.027,-.135,.018);
      f.rotation.x=.55; hand.add(f); }
    const thumb=capsule(.024,.045,mSkin,-sd*.062,-.07,.03);
    thumb.rotation.z=sd*.7; thumb.rotation.x=.3; hand.add(thumb);
    return {arm,elbow,hand,sleeve};
  }
  const aL=mkArm(-1), aR=mkArm(1);
  const armL=aL.arm, armR=aR.arm, elbowL=aL.elbow, elbowR=aR.elbow;
  const armMeshL=aL.sleeve, armMeshR=aR.sleeve;

  // ----- jointed legs (hip -> knee -> boot) -----
  function mkLeg(sd){
    const leg=new THREE.Group(); leg.position.set(sd*.15,.88,0); body.add(leg);
    const thigh=capsule(.122,.22,mPants,0,-.2,0); leg.add(thigh);
    leg.add(rbox(.07,.17,.15,.03,mPants,sd*.125,-.22,.01));        // cargo pocket
    leg.add(rbox(.075,.06,.155,.02,mWebbing,sd*.125,-.14,.01));    // pocket flap
    const knee=new THREE.Group(); knee.position.set(0,-.42,0); leg.add(knee);
    knee.add(sph(.098,mPants,0,0,0));
    knee.add(rbox(.165,.19,.075,.035,mWebbing,0,-.02,.085));       // knee pad
    knee.add(capsule(.093,.2,mPants,0,-.18,0));                    // shin
    knee.add(cyl(.104,.112,.22,mBoot,0,-.315,0,14));               // boot shaft
    knee.add(rbox(.15,.11,.3,.045,mBoot,0,-.405,.055));            // boot foot
    const toe=sph(.082,mBoot,0,-.42,.19); toe.scale.set(.92,.68,1); knee.add(toe);
    knee.add(rbox(.16,.05,.33,.02,mDark,0,-.468,.055));            // sole
    return {leg,knee,thigh};
  }
  const lL=mkLeg(-1), lR=mkLeg(1);
  const legL=lL.leg, legR=lR.leg, kneeL=lL.knee, kneeR=lR.knee;
  const legMeshL=lL.thigh, legMeshR=lR.thigh;

  // ----- held weapons (attached to right forearm so elbow bend carries) -----
  const metal=M.metalDark, polymer=new THREE.MeshStandardMaterial({color:0x363b42,
    map:fabricTex,roughness:.62}), gunWood=new THREE.MeshStandardMaterial({color:0x8a5f3a,
    map:woodTex,roughness:.7});
  function mkGun(kind){
    const gun=new THREE.Group();
    const P={pistol:{len:.34,recv:.3,barrel:.1,stock:0,mag:.16,scope:0,pump:0},
      shotgun:{len:.92,recv:.42,barrel:.5,stock:1,mag:0,scope:0,pump:1},
      rifle:{len:1.02,recv:.46,barrel:.46,stock:1,mag:.26,scope:0,pump:0},
      sniper:{len:1.42,recv:.5,barrel:.82,stock:1,mag:.2,scope:1,pump:0}}[kind];
    const z0=-.05; // grip at hand origin, muzzle toward +Z
    gun.add(rbox(.075,.13,P.recv,.025,metal,0,.02,z0+P.recv/2));   // receiver
    gun.add(rbox(.05,.045,P.recv*.92,.015,polymer,0,.105,z0+P.recv/2)); // top rail
    for(let i=0;i<5;i++) gun.add(rbox(.056,.02,.035,.006,metal,0,.132,
      z0+.06+i*(P.recv-.12)/4));                                   // rail slots
    gun.add(rbox(.02,.055,.13,.008,mDark,.042,.035,z0+P.recv*.55)); // ejection port
    const handguard=cyl(.052,.056,P.barrel*.72,kind==='shotgun'?gunWood:polymer,
      0,.015,z0+P.recv+P.barrel*.34,14);
    handguard.rotation.x=Math.PI/2; gun.add(handguard);
    if(P.pump) for(let i=0;i<4;i++){ const rib=new THREE.Mesh(
        new THREE.TorusGeometry(.056,.011,7,18),gunWood);
      rib.position.set(0,.015,z0+P.recv+.08+i*.09); rib.castShadow=true; gun.add(rib); }
    const barrel=cyl(.021,.021,P.barrel,metal,0,.045,z0+P.recv+P.barrel/2,12);
    barrel.rotation.x=Math.PI/2; gun.add(barrel);
    const muzzle=cyl(.034,.034,.11,metal,0,.045,z0+P.recv+P.barrel+.04,12);
    muzzle.rotation.x=Math.PI/2; gun.add(muzzle);                  // muzzle brake
    [-.03,.015].forEach(off=>gun.add(rbox(.075,.02,.03,.006,mDark,0,.045,
      z0+P.recv+P.barrel+.04+off)));                               // brake slots
    if(kind==='shotgun'){ const tube=cyl(.026,.026,P.barrel*.85,metal,0,-.045,
        z0+P.recv+P.barrel*.42,12); tube.rotation.x=Math.PI/2; gun.add(tube); }
    // sights
    gun.add(rbox(.018,.07,.03,.006,metal,0,.15,z0+P.recv+P.barrel*.8));
    gun.add(rbox(.05,.05,.035,.008,metal,0,.14,z0+.05));
    if(P.scope){
      const scope=cyl(.042,.042,.34,metal,0,.185,z0+.24,16);
      scope.rotation.x=Math.PI/2; gun.add(scope);
      [.09,.39].forEach(off=>{ const bell=cyl(.055,.048,.07,metal,0,.185,z0+off,16);
        bell.rotation.x=Math.PI/2; gun.add(bell); });
      const lens=cyl(.045,.045,.012,new THREE.MeshPhysicalMaterial({color:0x3d9cc4,
        roughness:.05,metalness:.1,clearcoat:1}),0,.185,z0+.43,16);
      lens.rotation.x=Math.PI/2; gun.add(lens);
      gun.add(cyl(.032,.032,.05,polymer,0,.245,z0+.24,12));        // turret
      [.14,.34].forEach(off=>gun.add(rbox(.04,.07,.05,.01,metal,0,.125,z0+off)));
      [-1,1].forEach(sd=>{ const bipod=cyl(.013,.013,.34,metal,sd*.09,-.16,
          z0+P.recv+P.barrel*.55,8); bipod.rotation.z=sd*.42; gun.add(bipod); });
    }
    if(P.mag){ // curved magazine (two angled segments) + baseplate
      const mag1=rbox(.058,P.mag*.62,.105,.02,polymer,0,-.13,z0+P.recv*.52);
      mag1.rotation.x=.16; gun.add(mag1);
      const mag2=rbox(.055,P.mag*.55,.1,.02,polymer,0,-.13-P.mag*.5,z0+P.recv*.52+.045);
      mag2.rotation.x=.38; gun.add(mag2);
      gun.add(rbox(.065,.035,.12,.01,metal,0,-.16-P.mag*.78,z0+P.recv*.52+.085));
    }
    const grip=rbox(.06,.19,.085,.025,polymer,0,-.13,z0+.02);      // pistol grip
    grip.rotation.x=.32; gun.add(grip);
    const guard=new THREE.Mesh(new THREE.TorusGeometry(.055,.011,7,18,Math.PI),metal);
    guard.position.set(0,-.075,z0+.13); guard.rotation.z=Math.PI; guard.castShadow=true;
    gun.add(guard);                                                // trigger guard
    gun.add(rbox(.016,.07,.02,.005,metal,0,-.09,z0+.13));          // trigger
    if(P.stock){
      const stock=rbox(.062,.15,.36,.03,kind==='shotgun'?gunWood:polymer,0,-.015,z0-.2);
      stock.rotation.x=-.1; gun.add(stock);
      gun.add(rbox(.07,.2,.05,.02,mDark,0,-.04,z0-.39));           // butt pad
      gun.add(rbox(.055,.07,.16,.02,polymer,0,.075,z0-.14));       // cheek riser
    }
    if(kind==='pistol'){
      gun.add(rbox(.07,.075,.36,.02,metal,0,.085,.13));            // slide
      gun.add(rbox(.045,.03,.3,.008,polymer,0,.135,.13));
    }
    gun.position.set(0,-.37,.07); gun.rotation.x=Math.PI/2.15;
    gun.visible=false; elbowR.add(gun);
    return gun;
  }
  // recurve bow: curved tube limbs, wrapped grip, string, nocked arrow
  const bow=new THREE.Group();
  const bowMat=new THREE.MeshStandardMaterial({color:0x6b4423,map:woodTex,roughness:.62});
  bow.add(dawnTube([[0,.52,.1],[.015,.34,.02],[0,.14,-.015],[0,0,-.03]],.026,bowMat,16));
  bow.add(dawnTube([[0,-.52,.1],[.015,-.34,.02],[0,-.14,-.015],[0,0,-.03]],.026,bowMat,16));
  bow.add(cyl(.034,.034,.17,mLeather,0,0,-.03,12));                // grip wrap
  const stringMat=new THREE.MeshStandardMaterial({color:0xe8e2d4,roughness:.8});
  bow.add(dawnTube([[0,.52,.1],[.16,0,.13],[0,-.52,.1]],.006,stringMat,12));
  const arrow=cyl(.009,.009,.72,gunWood,0,.02,.1,8);
  arrow.rotation.x=Math.PI/2; bow.add(arrow);
  const arrowHead=new THREE.Mesh(new THREE.ConeGeometry(.026,.09,10),M.metalMid);
  arrowHead.rotation.x=Math.PI/2; arrowHead.position.set(0,.02,.5);
  arrowHead.castShadow=true; bow.add(arrowHead);
  [-.5,.5].forEach(a=>{ const fletch=rbox(.005,.09,.14,.002,
      new THREE.MeshStandardMaterial({color:0xe5484d,roughness:.8,side:THREE.DoubleSide}),
      0,.02,-.2);
    fletch.rotation.z=a; bow.add(fletch); });
  bow.add(sph(.02,M.brass,.05,.12,0));                             // sight pin
  bow.position.set(0,-.37,.1); bow.rotation.x=.4; bow.visible=false; elbowR.add(bow);
  // crossbow: stock, rail, curved limbs, string, scope, stirrup, bolt
  const crossbow=new THREE.Group();
  crossbow.add(rbox(.075,.11,.8,.03,gunWood,0,0,.16));
  crossbow.add(rbox(.045,.035,.72,.01,metal,0,.07,.18));           // rail
  [-1,1].forEach(sd=>crossbow.add(dawnTube(
    [[0,.03,.5],[sd*.3,.05,.56],[sd*.52,.05,.44]],.024,bowMat,12)));
  crossbow.add(dawnTube([[-.52,.05,.44],[0,.06,.3],[.52,.05,.44]],.005,stringMat,12));
  const cbScope=cyl(.036,.036,.24,metal,0,.16,.08,14);
  cbScope.rotation.x=Math.PI/2; crossbow.add(cbScope);
  const cbLens=cyl(.03,.03,.01,new THREE.MeshPhysicalMaterial({color:0x3d9cc4,
    roughness:.05,clearcoat:1}),0,.16,.21,14);
  cbLens.rotation.x=Math.PI/2; crossbow.add(cbLens);
  const stirrup=new THREE.Mesh(new THREE.TorusGeometry(.11,.016,8,20,Math.PI),metal);
  stirrup.position.set(0,-.03,.58); stirrup.rotation.z=Math.PI; stirrup.castShadow=true;
  crossbow.add(stirrup);
  const bolt=cyl(.01,.01,.5,gunWood,0,.095,.3,8); bolt.rotation.x=Math.PI/2; crossbow.add(bolt);
  const cbGrip=rbox(.06,.17,.08,.025,polymer,0,-.12,-.02); cbGrip.rotation.x=.3;
  crossbow.add(cbGrip);
  crossbow.position.set(0,-.37,.07); crossbow.rotation.x=Math.PI/2.15;
  crossbow.visible=false; elbowR.add(crossbow);
  const melee=new THREE.Group(); // 近戰刀：握把 + 護手 + 刀刃
  const knifeGrip=cyl(.026,.03,.16,mLeather,0,-.02,0,12); melee.add(knifeGrip);
  melee.add(rbox(.11,.025,.05,.008,M.brass,0,.07,0));
  const blade=rbox(.012,.34,.055,.004,M.metalMid,0,.25,0); melee.add(blade);
  const bladeTip=new THREE.Mesh(new THREE.ConeGeometry(.028,.1,4),M.metalMid);
  bladeTip.position.y=.47; bladeTip.rotation.y=Math.PI/4;
  bladeTip.scale.set(.35,1,1); bladeTip.castShadow=true; melee.add(bladeTip);
  melee.position.set(0,-.37,.07); melee.rotation.x=.5;
  melee.visible=false; elbowR.add(melee);
  const held={ bow, crossbow, melee,
    pistol:mkGun('pistol'), shotgun:mkGun('shotgun'),
    rifle:mkGun('rifle'), sniper:mkGun('sniper') };
  g.userData={armL,armR,legL,legR,elbowL,elbowR,kneeL,kneeR,
    handL:aL.hand,handR:aR.hand,body,head,backpack,
    bow,gun:held.rifle,held,torso,outfitGroup,
    mSkin,mShirt,mPants,mHair,hairTop,longHairMesh,armMeshL,armMeshR,legMeshL,legMeshR,
    outfitId:null,walkPhase:0,animTime:0,stance:'stand'};
  return g;
}
function setHeldWeapon(g,weaponId){
  const held=g.userData.held; if(!held) return;
  for(const [id,mesh] of Object.entries(held)) mesh.visible=(id===weaponId);
}
function applyOutfit(g,outfitId){
  const o=outfitById(outfitId), u=g.userData;
  if(!u.outfitGroup) return;
  u.outfitId=o.id;
  u.mShirt.color.set(o.shirt); u.mPants.color.set(o.pants);
  u.mShirt.metalness=o.metal?.55:0; u.mShirt.roughness=o.metal?.35:.82;
  u.mPants.metalness=o.metal?.4:0;
  u.longHairMesh.visible=!!o.longHair;
  // rebuild shape layer (dress / robe / coat / hat / tie / belt)
  while(u.outfitGroup.children.length) u.outfitGroup.remove(u.outfitGroup.children[0]);
  const accent=new THREE.MeshStandardMaterial({color:o.accent,map:fabricTex,
    roughness:.62,metalness:o.metal?.45:0});
  const shirtM=u.mShirt;
  if(o.shape==='dress'||o.shape==='robe'){
    const skirt=new THREE.Mesh(new THREE.CylinderGeometry(.31,o.shape==='dress'?.64:.5,1.04,26,1,true),shirtM);
    skirt.position.y=.72; skirt.castShadow=true; skirt.receiveShadow=true; u.outfitGroup.add(skirt);
    const hem=new THREE.Mesh(new THREE.TorusGeometry(o.shape==='dress'?.64:.5,.038,9,32),accent);
    hem.rotation.x=Math.PI/2; hem.position.y=.21; hem.castShadow=true; u.outfitGroup.add(hem);
    const waist=new THREE.Mesh(new THREE.TorusGeometry(.315,.04,9,28),accent);
    waist.rotation.x=Math.PI/2; waist.position.y=1.22; waist.scale.set(1,1,.85);
    u.outfitGroup.add(waist);
  }
  if(o.shape==='coat'){
    const coat=new THREE.Mesh(new THREE.CylinderGeometry(.34,.47,.82,24,1,true),shirtM);
    coat.position.y=.87; coat.castShadow=true; coat.receiveShadow=true; u.outfitGroup.add(coat);
    const hem=new THREE.Mesh(new THREE.TorusGeometry(.47,.032,9,30),accent);
    hem.rotation.x=Math.PI/2; hem.position.y=.47; u.outfitGroup.add(hem);
  }
  // belt / collar / tie sit proud of the chest rig so they still read
  const belt=new THREE.Mesh(new THREE.TorusGeometry(.3,.045,9,28),accent);
  belt.rotation.x=Math.PI/2; belt.position.y=1.0; belt.scale.set(1,1,.74);
  belt.castShadow=true; u.outfitGroup.add(belt);
  u.outfitGroup.add(rbox(.11,.08,.04,.015,M.brass,0,1.0,.245));
  const collar=new THREE.Mesh(new THREE.TorusGeometry(.175,.055,10,26),accent);
  collar.rotation.x=Math.PI/2; collar.position.y=1.52; collar.scale.set(1,1,.82);
  collar.castShadow=true; u.outfitGroup.add(collar);
  if(o.tie){
    u.outfitGroup.add(rbox(.09,.34,.03,.012,new THREE.MeshStandardMaterial(
      {color:0xa83226,map:fabricTex,roughness:.7}),0,1.32,.215));
    u.outfitGroup.add(rbox(.11,.09,.035,.012,new THREE.MeshStandardMaterial(
      {color:0x8e2a20,roughness:.7}),0,1.5,.2));
  }
  if(o.id==='hanfu'||o.id==='hanfu2'||o.id==='wuxia'||o.id==='emperor'){
    const cross=rbox(.1,.6,.03,.012,accent,.1,1.27,.205); cross.rotation.z=.5; u.outfitGroup.add(cross);
    const cross2=rbox(.1,.6,.03,.012,accent,-.1,1.27,.205); cross2.rotation.z=-.5; u.outfitGroup.add(cross2);
  }
  if(o.id==='knight') [-1,1].forEach(sd=>{
    const pauldron=sph(.185,accent,sd*.36,1.48,0);
    pauldron.scale.set(1,.82,1); u.outfitGroup.add(pauldron);
    const trim=new THREE.Mesh(new THREE.TorusGeometry(.16,.025,8,22),M.brass);
    trim.position.set(sd*.36,1.42,0); trim.rotation.x=Math.PI/2; u.outfitGroup.add(trim);
  });
  // hats / hair (head centre y=1.76, hair top ~2.02)
  const hatY=2.0;
  if(o.hat==='cap'){
    const top=sph(.255,accent,0,hatY-.02,-.02); top.scale.set(.98,.72,1.02); u.outfitGroup.add(top);
    const peak=rbox(.3,.035,.24,.015,accent,0,hatY-.045,.27); peak.rotation.x=.14; u.outfitGroup.add(peak);
    u.outfitGroup.add(sph(.04,accent,0,hatY+.15,-.02));
  } else if(o.hat==='straw'){
    const strawM=new THREE.MeshStandardMaterial({color:0xe3c878,map:fabricTex,roughness:.95});
    const brim=cyl(.47,.49,.04,strawM,0,hatY-.03,0,28); u.outfitGroup.add(brim);
    const rim=new THREE.Mesh(new THREE.TorusGeometry(.48,.022,8,36),strawM);
    rim.rotation.x=Math.PI/2; rim.position.y=hatY-.03; u.outfitGroup.add(rim);
    const top=sph(.26,strawM,0,hatY,0); top.scale.y=.66; u.outfitGroup.add(top);
    const band=new THREE.Mesh(new THREE.TorusGeometry(.255,.035,8,28),accent);
    band.rotation.x=Math.PI/2; band.position.y=hatY-.02; u.outfitGroup.add(band);
  } else if(o.hat==='cowboy'){
    const cowM=new THREE.MeshStandardMaterial({color:0x6b4423,map:fabricTex,roughness:.85});
    const brim=cyl(.47,.52,.045,cowM,0,hatY-.03,0,28); brim.rotation.x=.07; u.outfitGroup.add(brim);
    const top=cyl(.23,.285,.3,cowM,0,hatY+.13,0,22); u.outfitGroup.add(top);
    const crown=sph(.23,cowM,0,hatY+.27,0); crown.scale.y=.5; u.outfitGroup.add(crown);
    const band=new THREE.Mesh(new THREE.TorusGeometry(.285,.035,8,26),accent);
    band.rotation.x=Math.PI/2; band.position.y=hatY+.01; u.outfitGroup.add(band);
  } else if(o.hat==='helmet'){
    const helmM=new THREE.MeshStandardMaterial({color:0xb9c2cc,metalness:.72,roughness:.3});
    const helm=new THREE.Mesh(new THREE.SphereGeometry(.29,26,18,0,Math.PI*2,0,Math.PI*.58),helmM);
    helm.position.set(0,1.84,-.02); helm.rotation.x=-.3; helm.castShadow=true; u.outfitGroup.add(helm);
    const brim=new THREE.Mesh(new THREE.TorusGeometry(.285,.03,8,30),helmM);
    brim.rotation.x=Math.PI/2-.3; brim.position.set(0,1.9,-.06); u.outfitGroup.add(brim);
    const plume=rbox(.07,.3,.52,.03,accent,0,2.2,-.04); u.outfitGroup.add(plume);
  } else if(o.hat==='bun'){
    u.outfitGroup.add(sph(.145,u.mHair,0,2.12,-.07));
    const pin=cyl(.016,.016,.5,accent,0,2.14,-.07,8); pin.rotation.z=Math.PI/2.3; u.outfitGroup.add(pin);
    u.outfitGroup.add(sph(.04,accent,.2,2.02,-.07));
  } else if(o.hat==='hood'){
    const hood=sph(.3,shirtM,0,1.84,-.15); hood.scale.set(1,1.08,.94); u.outfitGroup.add(hood);
    const rim=new THREE.Mesh(new THREE.TorusGeometry(.24,.045,9,26),shirtM);
    rim.position.set(0,1.8,.1); rim.rotation.x=.22; rim.castShadow=true; u.outfitGroup.add(rim);
  }
}
// animatePerson(g, speed, dt, aiming[, stance|'stand'|'crouch'|'prone', airborne])
// Also accepts an options object as 5th arg: {stance, airborne}.
// Existing calls animatePerson(g,speed,dt,aiming) keep working unchanged.
function animatePerson(g,speed,dt,aiming=false,stance='stand',airborne=false){
  const u=g.userData; if(!u||!u.armL) return;
  if(stance&&typeof stance==='object'){ airborne=!!stance.airborne; stance=stance.stance||'stand'; }
  if(!['stand','crouch','prone'].includes(stance)) stance='stand';
  u.stance=stance;
  const step=Math.max(0,dt||0);
  u.animTime=(u.animTime||0)+step;
  u.walkPhase+=step*(1.7+Math.abs(speed)*1.55);
  const p=u.walkPhase, t=u.animTime;
  const move=clamp(Math.abs(speed)/4.2,0,1);
  const run=clamp((Math.abs(speed)-4.2)/3.4,0,1);
  const sw=move*(.62+run*.34);                       // swing amplitude
  const breathe=Math.sin(t*1.9)*.012*(1-move);
  // target pose (defaults: relaxed stand + idle breathing)
  const T={bodyY:breathe,bodyX:run*.16+move*.04,bodyY2:Math.sin(p)*.05*move,
    bodyZ:Math.sin(p)*.035*move,
    armLX:-Math.sin(p)*sw*.82,armLZ:-.09-move*.05,
    armRX:Math.sin(p)*sw*.82,armRZ:.09+move*.05,
    elbowL:-.22-run*.65-move*.25-Math.max(0,Math.sin(p))*.35*move,
    elbowR:-.22-run*.65-move*.25-Math.max(0,-Math.sin(p))*.35*move,
    legLX:Math.sin(p)*sw,legRX:-Math.sin(p)*sw,
    kneeL:.06+move*(.25+.75*Math.max(0,Math.sin(p+2.1)))*(0.7+run*.7),
    kneeR:.06+move*(.25+.75*Math.max(0,Math.sin(p+Math.PI+2.1)))*(0.7+run*.7),
    headX:-run*.08,headY:Math.sin(t*.6)*.05*(1-move)};
  T.bodyY+=Math.abs(Math.sin(p))*.055*move*(1+run*.6); // gait bob
  if(aiming){ // both arms forward, support hand under the fore-end
    T.armRX=-1.42; T.armRZ=.06; T.elbowR=-.14;
    T.armLX=-1.12; T.armLZ=.52; T.elbowL=-.42;
    T.bodyX+=.1; T.bodyY2=.14; T.headX=.04; T.headY=0;
    T.legLX*=.55; T.legRX*=.55;
  }
  if(stance==='crouch'){
    T.bodyY=-.34+breathe; T.bodyX=.46; T.bodyY2*=.4;
    T.legLX=-1.18+Math.sin(p)*sw*.35; T.kneeL=1.95;
    T.legRX=-.62-Math.sin(p)*sw*.35; T.kneeR=2.25;
    if(!aiming){ T.armLX=-.55-Math.sin(p)*sw*.4; T.armRX=-.55+Math.sin(p)*sw*.4;
      T.elbowL=T.elbowR=-.7; }
  } else if(stance==='prone'){
    T.bodyY=-.1; T.bodyX=1.38; T.bodyY2=0; T.bodyZ=0;
    T.legLX=.1+Math.sin(p)*sw*.3; T.legRX=.1-Math.sin(p)*sw*.3;
    T.kneeL=.18+move*.4*Math.max(0,Math.sin(p));
    T.kneeR=.18+move*.4*Math.max(0,-Math.sin(p));
    T.headX=-.55;
    if(!aiming){ T.armLX=-1.25-Math.sin(p)*sw*.45; T.armRX=-1.25+Math.sin(p)*sw*.45;
      T.elbowL=T.elbowR=-.55; T.armLZ=-.3; T.armRZ=.3; }
    else { T.armRX=-1.5; T.armLX=-1.3; T.armLZ=.45; T.elbowR=-.1; T.elbowL=-.3; }
  }
  if(airborne){ // jump / fall: legs split, arms out for balance
    T.bodyX=.14; T.bodyY+=.02;
    T.legLX=-.85; T.kneeL=1.15; T.legRX=.55; T.kneeR=.35;
    if(!aiming){ T.armLX=-.7; T.armRX=-.35; T.armLZ=-.75; T.armRZ=.75;
      T.elbowL=T.elbowR=-.45; }
  }
  // smooth toward targets (frame-rate independent)
  const k=step>0?1-Math.exp(-step*15):1, kb=step>0?1-Math.exp(-step*10):1;
  const lerp=(obj,prop,target,f)=>{ obj[prop]+=(target-obj[prop])*f; };
  if(u.body){ lerp(u.body.position,'y',T.bodyY,kb);
    lerp(u.body.rotation,'x',T.bodyX,kb);
    lerp(u.body.rotation,'y',T.bodyY2,kb);
    lerp(u.body.rotation,'z',T.bodyZ,kb); }
  lerp(u.armL.rotation,'x',T.armLX,k); lerp(u.armL.rotation,'z',T.armLZ,k);
  lerp(u.armR.rotation,'x',T.armRX,k); lerp(u.armR.rotation,'z',T.armRZ,k);
  if(u.elbowL){ lerp(u.elbowL.rotation,'x',T.elbowL,k);
    lerp(u.elbowR.rotation,'x',T.elbowR,k); }
  lerp(u.legL.rotation,'x',T.legLX,k); lerp(u.legR.rotation,'x',T.legRX,k);
  if(u.kneeL){ lerp(u.kneeL.rotation,'x',T.kneeL,k);
    lerp(u.kneeR.rotation,'x',T.kneeR,k); }
  if(u.head){ lerp(u.head.rotation,'x',T.headX,kb);
    lerp(u.head.rotation,'y',T.headY,kb); }
}
const player = makePerson({});
player.position.set(S.savedPos?.x??0,0,S.savedPos?.z??2);
scene.add(player);
applyOutfit(player,S.outfit); setHeldWeapon(player,S.weapon);
const partner = makePerson({shirt:0xe56b9a,pants:0x6b4a8a,hair:0x1d1410,longHair:true});
applyOutfit(partner,'sundress'); setHeldWeapon(partner,'bow');
partner.position.set(2.5,0,3.5); scene.add(partner);
// name sprites
function nameSprite(text,color='#ffd98a'){
  const c=document.createElement('canvas'); c.width=256;c.height=64; const x=c.getContext('2d');
  x.font='bold 34px "Noto Sans TC",sans-serif'; x.textAlign='center';
  x.shadowColor='rgba(0,0,0,.8)'; x.shadowBlur=6; x.fillStyle=color; x.fillText(text,128,42);
  const tex=new THREE.CanvasTexture(c);
  tex.magFilter=THREE.LinearFilter; tex.minFilter=THREE.LinearMipmapLinearFilter;
  tex.anisotropy=DAWN_MAX_ANISO; tex.colorSpace=THREE.SRGBColorSpace;
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false}));
  sp.scale.set(1.9,.48,1); sp.position.y=2.45; return sp;
}
let partnerName = nameSprite('夥伴 💗','#ffb3d1'); partner.add(partnerName);
signpost(14,-2,'🌲 霧松森林'); signpost(16,14,'🏘️ 小鎮遺跡');
signpost(-14,-16,'⛰️ 曙光丘陵'); signpost(24,-14,'🌸 花海草原');
signpost(-18,20,'🦆 蘆葦湖'); signpost(146,130,'🏘️ 小鎮遺跡');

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
function makeBoar(x,z){
  const g=new THREE.Group();
  const fur=new THREE.MeshStandardMaterial({color:0x5a4632,roughness:.95});
  const body=sph(.58,fur,0,.78,0); body.scale.set(.9,.95,1.4); g.add(body);
  const head=sph(.34,fur,0,.82,.82); head.scale.set(.85,.85,1.15); g.add(head);
  g.add(cyl(.14,.17,.22,new THREE.MeshStandardMaterial({color:0xc99a8a}),0,.72,1.18,9)).children;
  g.children[g.children.length-1].rotation.x=Math.PI/2;
  [-1,1].forEach(sd=>{ const tusk=new THREE.Mesh(new THREE.ConeGeometry(.045,.3,6),M.white);
    tusk.position.set(sd*.2,.66,1.12); tusk.rotation.x=-.7; g.add(tusk);
    g.add(sph(.1,fur,sd*.24,1.12,.72)); });
  const legs=[];
  [[-.3,.48],[.3,.48],[-.3,-.48],[.3,-.48]].forEach(([lx,lz])=>{
    const pivot=new THREE.Group(); pivot.position.set(lx,.62,lz);
    pivot.add(cyl(.08,.06,.62,fur,0,-.3,0,7)); g.add(pivot); legs.push(pivot); });
  g.position.set(x,groundH(x,z),z); scene.add(g);
  return {kind:'boar',name:'野豬',group:g,hp:5,legs,dir:rand(0,6.28),speed:0,state:'graze',timer:rand(2,6),phase:rand(0,9)};
}
const ANIMAL_ZONES=[[-150,-46,58],[-38,168,52],[158,-96,52],[-52,-170,54],[0,0,86],[-168,128,44]];
function animalSpawn(){ for(let t=0;t<40;t++){
    const [cx,cz,r]=ANIMAL_ZONES[Math.random()*ANIMAL_ZONES.length|0];
    const [x,z]=scatterPos(cx,cz,r);
    if(Math.hypot(x-LAKE.x,z-LAKE.z)>LAKE.r+6&&Math.hypot(x-POND.x,z-POND.z)>POND.r+6
      &&Math.hypot(x,z)<WORLD_R-10) return [x,z]; }
  return [-60,-40]; }
for(let i=0;i<13;i++){ const [x,z]=animalSpawn(); animals.push(makeDeer(x,z)); }
for(let i=0;i<14;i++){ const [x,z]=animalSpawn(); animals.push(makeRabbit(x,z)); }
for(let i=0;i<7;i++){ const [x,z]=animalSpawn(); animals.push(makeBoar(x,z)); }
function makeWolf(x,z){
  const g=new THREE.Group();
  const fur=new THREE.MeshStandardMaterial({color:0x5b6470,roughness:.95});
  const body=sph(.5,fur,0,.82,0); body.scale.set(.8,.85,1.5); g.add(body);
  const head=sph(.3,fur,0,1.12,.82); head.scale.set(.8,.85,1.25); g.add(head);
  const snout=sph(.16,fur,0,1.02,1.22); snout.scale.set(.75,.7,1.3); g.add(snout);
  g.add(sph(.07,new THREE.MeshStandardMaterial({color:0x1a1a1a}),0,1.08,1.45));
  [-1,1].forEach(sd=>{ const ear=new THREE.Mesh(new THREE.ConeGeometry(.1,.28,6),fur);
    ear.position.set(sd*.16,1.48,.72); g.add(ear);
    g.add(sph(.05,new THREE.MeshBasicMaterial({color:0xffd166}),sd*.13,1.2,1.05)); });
  const tail=cyl(.07,.11,.75,fur,0,.95,-.85,7); tail.rotation.x=.9; g.add(tail);
  const legs=[];
  [[-.24,.48],[.24,.48],[-.24,-.48],[.24,-.48]].forEach(([lx,lz])=>{
    const pivot=new THREE.Group(); pivot.position.set(lx,.68,lz);
    pivot.add(cyl(.06,.045,.68,fur,0,-.34,0,7)); g.add(pivot); legs.push(pivot); });
  const label=nameSprite('🐺 狼','#ffd166'); label.scale.set(1.7,.42,1);
  label.position.y=2.05; g.add(label);
  g.position.set(x,groundH(x,z),z); scene.add(g);
  return {kind:'wolf',name:'狼',group:g,hp:6,legs,dir:rand(0,6.28),speed:0,state:'graze',timer:rand(2,6),phase:rand(0,9),attackCd:0,warned:false};
}
function makeBear(x,z){
  const g=new THREE.Group();
  const fur=new THREE.MeshStandardMaterial({color:0x4a3421,roughness:.97});
  const body=sph(.85,fur,0,1.15,0); body.scale.set(.95,1,1.35); g.add(body);
  const head=sph(.44,fur,0,1.62,1.05); g.add(head);
  const snout=sph(.24,new THREE.MeshStandardMaterial({color:0x8a6a4a}),0,1.48,1.48);
  snout.scale.set(.85,.75,1.1); g.add(snout);
  [-1,1].forEach(sd=>{ g.add(sph(.14,fur,sd*.3,2.0,.95));
    g.add(sph(.06,new THREE.MeshBasicMaterial({color:0x111111}),sd*.18,1.74,1.42)); });
  const legs=[];
  [[-.42,.62],[.42,.62],[-.42,-.62],[.42,-.62]].forEach(([lx,lz])=>{
    const pivot=new THREE.Group(); pivot.position.set(lx,.85,lz);
    pivot.add(cyl(.15,.12,.85,fur,0,-.42,0,8)); g.add(pivot); legs.push(pivot); });
  const label=nameSprite('🐻 熊','#ff9d9d'); label.scale.set(1.7,.42,1);
  label.position.y=2.7; g.add(label);
  g.position.set(x,groundH(x,z),z); scene.add(g);
  return {kind:'bear',name:'熊',group:g,hp:12,legs,dir:rand(0,6.28),speed:0,state:'graze',timer:rand(2,6),phase:rand(0,9),attackCd:0,warned:false};
}
// wolves in the forest, bears in the hills — away from home
[[-150,-46],[-132,-70],[-168,-20],[-120,-30]].forEach(([x,z])=>animals.push(makeWolf(x+rand(-8,8),z+rand(-8,8))));
[[-52,-170],[-78,-150],[-30,-196]].forEach(([x,z])=>animals.push(makeBear(x+rand(-8,8),z+rand(-8,8))));
// 1.8.0 outer-ring wildlife
for(const [x,z] of [[-398,150],[-372,178],[306,372],[282,348],[72,-428],[36,448],[10,428],[-286,392]])
  animals.push(makeDeer(x+rand(-16,16),z+rand(-16,16)));
for(const [x,z] of [[36,448],[62,428],[338,-298],[428,176]])
  animals.push(makeRabbit(x+rand(-14,14),z+rand(-14,14)));
animals.push(makeWolf(-398,122)); animals.push(makeWolf(306,344));
animals.push(makeBear(-336,-240)); animals.push(makeBear(72,-402));
animals.push(makeBoar(36,422)); animals.push(makeBoar(-286,366));

// ---------- vehicles ----------
function makeCar(color=0xc23b3b,model=null){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.22,metalness:.35,clearcoat:1,clearcoatRoughness:.08,envMapIntensity:1.25});
  const body=box(1.85,.55,4.3,paint,0,.62,0); g.add(body);
  const nose=box(1.8,.34,1.1,paint,0,.5,2.35); nose.rotation.x=.1; g.add(nose);
  const style=model?.style||'hatch';
  if(style==='pickup'){
    g.add(box(1.66,.62,1.35,M.glass,0,1.18,.45));
    g.add(box(1.72,.09,1.45,paint,0,1.52,.45));
    g.add(box(1.8,.42,1.7,paint,0,.86,-1.35)); // 後斗
    g.add(box(1.55,.1,1.45,M.woodDark,0,1.1,-1.35));
    [-.5,0,.5].forEach(x=>{ const log=cyl(.16,.16,1.35,M.trunk,x,1.28,-1.35,8); log.rotation.x=Math.PI/2; g.add(log); });
  } else if(style==='van'){
    g.add(box(1.8,1.05,3.1,paint,0,1.35,-.45));
    g.add(box(1.66,.62,.1,M.glass,0,1.45,1.12));
    [-.92,.92].forEach(x=>g.add(box(.06,.55,2.2,M.glass,x,1.5,-.45)));
    g.add(box(1.84,.12,3.2,M.white,0,1.94,-.45));
  } else {
    const cabinH=style==='suv'?.82:style==='sports'?.46:.62;
    const cabinY=style==='suv'?1.3:style==='sports'?1.05:1.18;
    const cabinL=style==='hatch'?1.85:style==='sedan'?2.0:2.15;
    g.add(box(1.66,cabinH,cabinL,M.glass,0,cabinY,-.15));
    g.add(box(1.72,.09,cabinL+.1,paint,0,cabinY+cabinH/2+.03,-.15));
    if(style==='suv'){ g.add(box(1.9,.22,4.35,new THREE.MeshStandardMaterial({color:0x2b2f36,roughness:.8}),0,.34,0)); }
    if(style==='sports'){ body.scale.y=.78; nose.position.y=.42; }
  }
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
  g.userData={wheels,head,paintMats:[paint]};
  return g;
}
function makeMotorcycle(color=0x2456a8,model=null){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.24,metalness:.35,clearcoat:1,clearcoatRoughness:.08,envMapIntensity:1.25});
  const chrome=new THREE.MeshStandardMaterial({color:0xd6dbe2,roughness:.25,metalness:.85});
  const style=model?.style||'scooter';
  const tank=sph(.3,paint,0,.86,.18); tank.scale.set(.85,.75,1.7); g.add(tank);
  if(style==='scooter'){ g.add(box(.52,.62,.14,paint,0,.78,.62)); g.add(box(.5,.1,.7,M.woodDark,0,.42,.05)); }
  if(style==='cruiser'){ tank.scale.set(1,.8,1.9); g.add(box(.62,.09,.5,chrome,0,.62,.72)); }
  if(style==='dirt'){ const fender=box(.3,.06,.85,paint,0,.82,.92); fender.rotation.x=-.35; g.add(fender);
    g.add(box(.34,.42,.06,M.white,0,1.05,.78)); }
  if(style==='street'){ const fair=box(.44,.5,.7,paint,0,.82,.55); fair.rotation.x=.3; g.add(fair); }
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
  g.userData={wheels,head,paintMats:[paint]};
  return g;
}
function makeTruck(color=0x2e7d6b,model=null){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.24,metalness:.35,clearcoat:1,clearcoatRoughness:.08,envMapIntensity:1.25});
  // cab
  g.add(box(2.35,1.15,1.9,paint,0,1.05,2.55));
  g.add(box(2.3,1.25,1.75,paint,0,2.2,2.45));
  const shield=box(2.05,1.0,.08,M.glass,0,2.32,3.36); shield.rotation.x=-.1; g.add(shield);
  [-1.16,1.16].forEach(x=>g.add(box(.06,.85,1.2,M.glass,x,2.32,2.55)));
  g.add(box(2.4,.5,.25,new THREE.MeshStandardMaterial({color:0x3a3f47,metalness:.6,roughness:.45}),0,.62,3.55)); // bumper/grille
  [-.82,.82].forEach(x=>{ const hl=sph(.17,new THREE.MeshBasicMaterial({color:0xfff3b0}),x,.95,3.52); hl.scale.z=.5; g.add(hl); });
  // mirrors on arms
  [-1,1].forEach(sd=>{
    const arm=cyl(.03,.03,.7,M.woodDark,sd*1.35,2.65,3.25,6); arm.rotation.z=Math.PI/2.4; g.add(arm);
    g.add(box(.09,.62,.34,new THREE.MeshStandardMaterial({color:0x22262e,roughness:.3,metalness:.5}),sd*1.62,2.5,3.3));
  });
  // exhaust stack + fuel tank
  g.add(cyl(.09,.09,2.6,new THREE.MeshStandardMaterial({color:0xc9ced6,metalness:.85,roughness:.3}),-1.15,2.2,1.45,9));
  const tank=cyl(.34,.34,1.5,new THREE.MeshStandardMaterial({color:0xc9ced6,metalness:.8,roughness:.35}),1.05,.62,.9,12);
  tank.rotation.x=Math.PI/2; g.add(tank);
  // cargo variants by model style
  const style=model?.style||'box';
  if(style==='tanker'){
    const tankBody=cyl(1.18,1.18,5.4,new THREE.MeshStandardMaterial({color:0xe8edf2,metalness:.75,roughness:.28}),0,2.0,-1.55,22);
    tankBody.rotation.x=Math.PI/2; g.add(tankBody);
    [-3.4,-1.55,.3].forEach(z=>{ const ring=new THREE.Mesh(new THREE.TorusGeometry(1.2,.06,8,26),paint);
      ring.position.set(0,2.0,z); g.add(ring); });
    g.add(box(1.4,.25,4.6,M.stone,0,3.28,-1.55));
  } else if(style==='flatbed'){
    g.add(box(2.55,.22,5.8,M.woodDark,0,1.0,-1.55));
    [-.75,0,.75].forEach(x=>{ for(let i=0;i<2;i++){ const log=cyl(.34,.34,5.2,M.trunk,x,1.45+i*.62,-1.55,10);
      log.rotation.x=Math.PI/2; g.add(log); } });
    [-2.6,-1.55,-.5].forEach(z=>g.add(box(2.6,.08,.12,new THREE.MeshStandardMaterial({color:0xa83226}),0,2.15,z)));
  } else if(style==='dump'){
    const bed=box(2.55,1.5,5.6,paint,0,1.85,-1.55); g.add(bed);
    g.add(box(2.35,.5,5.3,new THREE.MeshStandardMaterial({color:0x6b5a44,roughness:1}),0,2.72,-1.55));
    [-4.2,-2.8,-1.4,0].forEach(z=>g.add(box(2.6,1.5,.14,M.woodDark,0,1.85,z)));
  } else {
    const cargo=box(2.5,2.6,5.6,new THREE.MeshStandardMaterial({color:0xf0ece2,roughness:.75}),0,2.05,-1.55);
    g.add(cargo);
    g.add(box(2.54,.5,5.64,paint,0,3.1,-1.55));
    g.add(box(2.3,2.2,.1,new THREE.MeshStandardMaterial({color:0xd8d2c2,roughness:.8}),0,1.95,-4.38));
    g.add(box(.08,2.2,.12,M.woodDark,0,1.95,-4.42));
  }
  [-.95,.95].forEach(x=>g.add(box(.36,.16,.08,new THREE.MeshBasicMaterial({color:0xff3b30}),x,.72,-4.42)));
  g.add(box(2.2,.35,7.6,new THREE.MeshStandardMaterial({color:0x2b2f36,roughness:.8}),0,.55,-.3)); // chassis
  const wheelMat=new THREE.MeshStandardMaterial({color:0x16181b,roughness:.92});
  const hubMat=new THREE.MeshStandardMaterial({color:0xc9ced6,metalness:.8,roughness:.35});
  const wheels=[];
  [[-1.12,2.5],[1.12,2.5],[-1.12,-2.2],[1.12,-2.2],[-1.12,-3.55],[1.12,-3.55]].forEach(([x,z])=>{
    const w=new THREE.Group(); w.position.set(x,.52,z);
    const tire=cyl(.52,.52,.36,wheelMat,0,0,0,20); tire.rotation.z=Math.PI/2; w.add(tire);
    const hub=cyl(.27,.27,.38,hubMat,0,0,0,12); hub.rotation.z=Math.PI/2; w.add(hub);
    g.add(w); wheels.push(w);
  });
  const head=new THREE.SpotLight(0xffe9b0,0,52,.52,.45); head.position.set(0,1.1,3.6);
  head.target.position.set(0,0,20); g.add(head); g.add(head.target);
  g.userData={wheels,head,paintMats:[paint]};
  return g;
}
function makeYacht(color=0xf2f0ea,model=null){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.22,metalness:.35,clearcoat:1,clearcoatRoughness:.08,envMapIntensity:1.25});
  const dark=new THREE.MeshStandardMaterial({color:0x22303e,roughness:.55,metalness:.4});
  const style=model?.style||'yacht';
  // hull: tapered bow via scaled boxes + wedge
  const hull=box(3.6,1.5,11,paint,0,.55,-.6); g.add(hull);
  const bow=new THREE.Mesh(new THREE.CylinderGeometry(1.8,1.8,1.5,3,1),paint);
  bow.rotation.y=Math.PI; bow.scale.set(1,1,1.9); bow.position.set(0,.55,5.6); bow.castShadow=true; g.add(bow);
  g.add(box(3.75,.28,11.6,dark,0,1.38,-.4)); // deck rim
  g.add(box(3.3,.16,10.8,M.plank,0,1.55,-.4)); // teak deck
  if(style==='sail'){
    g.add(box(2.5,1.0,4.6,paint,0,2.05,-1.2));
    g.add(box(2.3,.6,.1,M.glass,0,2.25,1.15));
    const mast=cyl(.07,.09,9.5,M.woodDark,0,6.4,.6,8); g.add(mast);
    const sailShape=new THREE.Shape(); sailShape.moveTo(0,0); sailShape.lineTo(0,7.6); sailShape.lineTo(3.9,.4); sailShape.closePath();
    const sail=new THREE.Mesh(new THREE.ShapeGeometry(sailShape),
      new THREE.MeshStandardMaterial({color:0xffffff,side:THREE.DoubleSide,roughness:.85}));
    sail.position.set(.08,2.3,.55); sail.rotation.y=Math.PI/2; sail.castShadow=true; g.add(sail);
    const jibShape=new THREE.Shape(); jibShape.moveTo(0,0); jibShape.lineTo(0,6.4); jibShape.lineTo(-3.4,.3); jibShape.closePath();
    const jib=new THREE.Mesh(new THREE.ShapeGeometry(jibShape),
      new THREE.MeshStandardMaterial({color:0xf3e5c8,side:THREE.DoubleSide,roughness:.85}));
    jib.position.set(-.08,2.3,.65); jib.rotation.y=Math.PI/2; g.add(jib);
  } else if(style==='fishing'){
    g.add(box(2.7,1.7,3.2,paint,0,2.4,1.6));
    g.add(box(2.4,.8,.1,M.glass,0,2.75,3.25));
    g.add(box(3.0,.18,3.6,dark,0,3.35,1.6));
    const crane=cyl(.06,.08,4.6,M.woodDark,-1.2,3.6,-2.6,7); crane.rotation.z=.5; g.add(crane);
    [-1,0,1].forEach(x=>g.add(cyl(.42,.42,.7,new THREE.MeshStandardMaterial({color:0x3e7d5a}),x,1.95,-3.6,10)));
    g.add(box(2.6,.5,1.6,M.woodDark,0,1.85,-5.2)); // fish hold / bench
  } else {
    // big yacht: two decks, flybridge, radar arch
    g.add(box(3.0,1.45,6.4,paint,0,2.3,-.7));
    [-1.52,1.52].forEach(x=>g.add(box(.07,.75,5.2,M.glass,x,2.55,-.7)));
    g.add(box(2.7,.85,.1,M.glass,0,2.6,2.55));
    g.add(box(2.7,1.15,4.2,paint,0,3.55,-1.3));
    g.add(box(2.4,.65,.1,M.glass,0,3.75,.85));
    g.add(box(3.0,.16,4.8,dark,0,4.2,-1.3));
    const arch=cyl(.09,.09,3.1,dark,0,4.9,-2.9,8); arch.rotation.z=Math.PI/2; g.add(arch);
    [-1.45,1.45].forEach(x=>g.add(cyl(.07,.07,1.5,dark,x,4.15,-2.9,7)));
    g.add(box(1.1,.22,.5,M.white,0,5.15,-2.9)); // radar
    g.add(box(2.9,.5,1.7,M.plank,0,1.85,-4.9)); // swim / fishing deck
    [-1.1,1.1].forEach(x=>g.add(box(.85,.45,.85,new THREE.MeshStandardMaterial({color:0x7fb2e5,roughness:.9}),x,2.0,-4.7)));
  }
  // rails + mast light + wake anchor point
  [-1.68,1.68].forEach(x=>{
    const rail=cyl(.035,.035,9.5,new THREE.MeshStandardMaterial({color:0xd6dbe2,metalness:.85,roughness:.3}),x,2.25,-.4,6);
    rail.rotation.x=Math.PI/2; g.add(rail);
  });
  g.add(sph(.13,new THREE.MeshBasicMaterial({color:0xfff3b0}),0,style==='sail'?11.3:5.5,style==='sail'?.6:-2.9));
  const head=new THREE.SpotLight(0xffe9b0,0,55,.5,.5); head.position.set(0,3.4,4.8);
  head.target.position.set(0,0,22); g.add(head); g.add(head.target);
  g.userData={wheels:[],head,paintMats:[paint]};
  return g;
}
function makePlane(color=0xf2f0ea,model=null){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.24,metalness:.35,clearcoat:1,clearcoatRoughness:.08,envMapIntensity:1.25});
  const dark=new THREE.MeshStandardMaterial({color:0x23262e,roughness:.55,metalness:.5});
  const style=model?.style||'cessna';
  // fuselage
  const fus=cyl(.62,.34,6.8,paint,0,1.25,0,16); fus.rotation.x=Math.PI/2; g.add(fus);
  g.add(sph(.62,paint,0,1.25,3.35));
  const cabin=box(1.05,.78,2.0,M.glass,0,1.78,1.15); g.add(cabin);
  g.add(box(1.12,.12,2.1,paint,0,2.22,1.15));
  // wings
  const wingY=style==='biplane'?2.25:2.28;
  const wing=box(10.6,.14,1.55,paint,0,wingY,.85); g.add(wing);
  [-5.15,5.15].forEach(x=>g.add(box(.5,.3,1.5,dark,x,wingY,.85)));
  if(style==='biplane'){
    g.add(box(10.0,.13,1.4,paint,0,1.05,.95));
    [-3.6,-1.4,1.4,3.6].forEach(x=>g.add(cyl(.045,.045,1.25,dark,x,1.65,.9,6)));
  }
  // tail
  g.add(box(3.4,.12,1.0,paint,0,1.55,-3.35));
  const fin=box(.12,1.55,1.25,paint,0,2.25,-3.4); fin.rotation.x=-.18; g.add(fin);
  // propeller (spins in update)
  const prop=new THREE.Group(); prop.position.set(0,1.25,4.05);
  [0,Math.PI/2].forEach(a=>{ const blade=box(.2,2.5,.07,dark); blade.rotation.z=a; prop.add(blade); });
  prop.add(sph(.2,dark)); g.add(prop);
  // landing gear / floats
  const wheels=[];
  if(style==='seaplane'){
    [-.95,.95].forEach(x=>{
      const float=cyl(.3,.22,4.6,paint,x,.32,.7,12); float.rotation.x=Math.PI/2; g.add(float);
      g.add(cyl(.05,.05,.85,dark,x,.78,1.7,6)); g.add(cyl(.05,.05,.85,dark,x,.78,-.5,6));
    });
  } else {
    [[-.95,1.35],[.95,1.35],[0,3.0]].forEach(([x,z])=>{
      const w=new THREE.Group(); w.position.set(x,.34,z);
      const tire=cyl(.34,.34,.22,new THREE.MeshStandardMaterial({color:0x16181b,roughness:.9}),0,0,0,16);
      tire.rotation.z=Math.PI/2; w.add(tire); g.add(w); wheels.push(w);
      g.add(cyl(.05,.05,.75,dark,x*.82,.72,z,6));
    });
  }
  const head=new THREE.SpotLight(0xffe9b0,0,60,.45,.45); head.position.set(0,1.25,3.9);
  head.target.position.set(0,0,24); g.add(head); g.add(head.target);
  // nav lights: red left, green right, white tail
  g.add(sph(.11,new THREE.MeshBasicMaterial({color:0xff3b30}),-5.35,wingY,.85));
  g.add(sph(.11,new THREE.MeshBasicMaterial({color:0x2eff7a}),5.35,wingY,.85));
  g.userData={wheels,head,paintMats:[paint],prop};
  return g;
}
// First-person cockpit: dashboard, turning steering wheel, gauges, mirrors.
// Only visible in first-person so third-person view stays clean.
const mirrorRT = (typeof THREE.WebGLRenderTarget==='function')
  ? new THREE.WebGLRenderTarget(256,128) : null;
function makeCockpit(kind){
  const g=new THREE.Group();
  const dashM=new THREE.MeshStandardMaterial({color:0x23262e,roughness:.75});
  const trimM=new THREE.MeshStandardMaterial({color:0x8a5f33,roughness:.55});
  let wheel=null;
  if(kind==='moto'){
    const bar=cyl(.03,.03,.78,new THREE.MeshStandardMaterial({color:0xd6dbe2,metalness:.85,roughness:.3}),0,1.16,.66,7);
    bar.rotation.z=Math.PI/2; g.add(bar);
    g.add(cyl(.16,.16,.07,dashM,0,1.24,.6,16)).children;
    g.children[g.children.length-1].rotation.x=Math.PI/2.6;
    const dial=new THREE.Mesh(new THREE.CircleGeometry(.125,20),
      new THREE.MeshBasicMaterial({color:0x9fe8ff}));
    dial.position.set(0,1.275,.565); dial.rotation.x=-.42; g.add(dial);
    [-1,1].forEach(sd=>{
      const stalk=cyl(.018,.018,.42,dashM,sd*.42,1.34,.62,5); stalk.rotation.z=-sd*.5; g.add(stalk);
      const mir=box(.2,.13,.03,new THREE.MeshStandardMaterial({color:0xbfe6ff,metalness:.85,roughness:.12}),
        sd*.52,1.5,.6); mir.rotation.y=sd*.25; g.add(mir);
    });
    wheel=bar; // handlebar turns with steering (rotation.y set in update)
  } else {
    const truck=kind==='truck';
    const seatY=truck?1.95:kind==='boat'?3.15:kind==='plane'?1.72:1.02;
    const dashZ=truck?3.05:kind==='boat'?2.15:kind==='plane'?2.35:1.28;
    const width=truck?2.25:kind==='boat'?2.9:kind==='plane'?1.7:1.78;
    g.add(box(width,.42,.55,dashM,0,seatY-.18,dashZ));                 // dashboard
    g.add(box(width,.09,.6,trimM,0,seatY+.05,dashZ));                  // trim strip
    // BIG centre navigation screen (live canvas: map + route + next turn)
    g.add(box(width*.46,.44,.1,dashM,0,seatY+.10,dashZ-.3));
    const navCanvas=document.createElement('canvas'); navCanvas.width=512; navCanvas.height=340;
    const navTex=new THREE.CanvasTexture(navCanvas);
    const screen=new THREE.Mesh(new THREE.PlaneGeometry(width*.43,.40),
      new THREE.MeshBasicMaterial({map:navTex}));
    screen.position.set(0,seatY+.10,dashZ-.36); screen.rotation.y=Math.PI; g.add(screen);
    g.userData.navCanvas=navCanvas; g.userData.navTex=navTex;
    // gauge cluster in front of driver (left-hand drive)
    const cluster=new THREE.Group(); cluster.position.set(-width*.27,seatY+.02,dashZ-.3);
    [-.17,.17].forEach((dx,i)=>{
      const dial=new THREE.Mesh(new THREE.CircleGeometry(.14,24),
        new THREE.MeshBasicMaterial({color:i?0x2b3a4a:0x243447}));
      dial.position.set(dx,0,0); dial.rotation.y=Math.PI; cluster.add(dial);
      const needle=box(.018,.11,.012,new THREE.MeshBasicMaterial({color:0xffd166}),dx,.02,-.012);
      cluster.add(needle);
      if(i===0) cluster.userData.speedNeedle=needle; else cluster.userData.rpmNeedle=needle;
    });
    g.add(cluster); g.userData.cluster=cluster;
    // steering wheel (turns with steering input)
    wheel=new THREE.Group();
    wheel.position.set(-width*.27,seatY-.12,dashZ-.62);
    const rim=new THREE.Mesh(new THREE.TorusGeometry(truck?.34:.3,.035,10,28),dashM);
    rim.castShadow=false; wheel.add(rim);
    wheel.add(box(.56,.07,.05,dashM,0,0,0));
    wheel.add(box(.07,.3,.05,dashM,0,-.13,0));
    wheel.add(cyl(.09,.09,.07,trimM,0,0,0,12)).children;
    wheel.children[wheel.children.length-1].rotation.x=Math.PI/2;
    wheel.rotation.x=-.32;
    g.add(wheel);
    // A-pillars + rear-view mirror (live render-target mirror when available)
    [-1,1].forEach(sd=>{
      const pillar=box(.09,1.25,.09,dashM,sd*(width/2-.04),seatY+.55,dashZ-.18);
      pillar.rotation.x=.32; g.add(pillar);
      const sideMir=box(.05,.3,.2,new THREE.MeshStandardMaterial({color:0xbfe6ff,metalness:.85,roughness:.12}),
        sd*(width/2+.14),seatY+.42,dashZ-.3);
      g.add(sideMir);
    });
    const mirrorMat=mirrorRT
      ? new THREE.MeshBasicMaterial({map:mirrorRT.texture})
      : new THREE.MeshStandardMaterial({color:0xbfe6ff,metalness:.85,roughness:.12});
    const rearMirror=new THREE.Mesh(new THREE.PlaneGeometry(.62,.19),mirrorMat);
    rearMirror.position.set(0,seatY+.78,dashZ-.34); rearMirror.rotation.y=Math.PI;
    g.add(rearMirror);
    g.add(box(.68,.25,.04,dashM,0,seatY+.78,dashZ-.3));
    // passenger seat hint + gear lever
    g.add(box(.55,.12,.55,new THREE.MeshStandardMaterial({color:0x4a3a2e,roughness:.9}),width*.27,seatY-.62,dashZ-1.15));
    const lever=cyl(.025,.025,.34,dashM,-.12,seatY-.5,dashZ-.85,6); lever.rotation.x=.25; g.add(lever);
    g.add(sph(.055,trimM,-.12,seatY-.33,dashZ-.9));
  }
  g.visible=false;
  g.userData.wheel=wheel;
  return g;
}
const vehicles=[
  {kind:'car',name:'小汽車',icon:'🚗',group:makeCar(),speed:0,steer:0,throttle:0,
   maxSpeed:30,accel:11,brake:20,steerRate:1.9,seat:{x:-.45,y:1.32,z:.15},wheelR:.38},
  {kind:'moto',name:'機車',icon:'🏍️',group:makeMotorcycle(),speed:0,steer:0,throttle:0,
   maxSpeed:34,accel:15,brake:22,steerRate:2.3,seat:{x:0,y:1.42,z:-.15},wheelR:.36},
  {kind:'truck',name:'大卡車',icon:'🚛',group:makeTruck(),speed:0,steer:0,throttle:0,
   maxSpeed:27,accel:5.2,brake:13,steerRate:1.15,seat:{x:-.58,y:2.42,z:2.35},wheelR:.52},
  {kind:'boat',name:'大遊艇',icon:'🛥️',group:makeYacht(),speed:0,steer:0,throttle:0,
   maxSpeed:17,accel:2.4,brake:3.2,steerRate:.75,seat:{x:-.55,y:3.75,z:.4},wheelR:1,depth:9},
  {kind:'plane',name:'小飛機',icon:'🛩️',group:makePlane(),speed:0,steer:0,throttle:0,
   maxSpeed:62,accel:9,brake:14,steerRate:1.1,seat:{x:-.32,y:2.05,z:1.25},wheelR:.34,
   alt:0,pitch:0,roll:0,vy:0,gearDown:true,flaps:0,stallWarn:false},
];
vehicles[0].group.position.set(PARKING_POS.x-3,groundH(PARKING_POS.x-3,PARKING_POS.z),PARKING_POS.z); vehicles[0].group.rotation.y=.15;
vehicles[1].group.position.set(PARKING_POS.x+2.5,groundH(PARKING_POS.x+2.5,PARKING_POS.z+1),PARKING_POS.z+1); vehicles[1].group.rotation.y=-.4;
vehicles[2].group.position.set(PARKING_POS.x+1,groundH(PARKING_POS.x+1,PARKING_POS.z-7),PARKING_POS.z-7); vehicles[2].group.rotation.y=Math.PI/2;
vehicles[3].group.position.set(DOCK_POS.x+15,.08,DOCK_POS.z+7); vehicles[3].group.rotation.y=Math.PI/2;
vehicles[4].group.position.set(HANGAR_POS.x+14,.55,HANGAR_POS.z+12); vehicles[4].group.rotation.y=Math.PI/2;
vehicles.forEach(v=>{
  v.cockpit=makeCockpit(v.kind);
  v.group.add(v.cockpit);
  // indicator lamps (blink with Z/X)
  v.indL=new THREE.Mesh(new THREE.SphereGeometry(.09,8,8),new THREE.MeshBasicMaterial({color:0x554411}));
  v.indR=v.indL.clone(); v.indR.material=new THREE.MeshBasicMaterial({color:0x554411});
  const fz=v.kind==='truck'?3.55:v.kind==='car'?2.2:v.kind==='boat'?6.4:v.kind==='plane'?3.8:.98, fy=v.kind==='truck'?1.0:v.kind==='boat'?2.2:v.kind==='plane'?1.5:.72, fx=v.kind==='moto'?.3:v.kind==='boat'?1.55:v.kind==='plane'?1.1:.78;
  v.indL.position.set(-fx,fy,fz); v.indR.position.set(fx,fy,fz);
  v.group.add(v.indL,v.indR);
  // engine smoke / steam emitter (faults: overheating, engine damage)
  v.smoke=[];
  const smokeMat=new THREE.MeshBasicMaterial({color:0xcccccc,transparent:true,opacity:0,depthWrite:false});
  for(let i=0;i<10;i++){
    const puff=new THREE.Mesh(new THREE.SphereGeometry(.32,10,8),smokeMat.clone());
    puff.visible=false; puff.userData.phase=i/10;
    v.group.add(puff); v.smoke.push(puff);
  }
  v.dash={rpm:0,temp:82,voltage:12.6,dispSpeed:0,dispRpm:0,engineOn:false,
    stallTimer:0,crashCooldown:0,wearTimer:0,seatbeltTimer:0};
  scene.add(v.group);
});
// ---------- 選車 / 改裝外觀 ----------
vehicles.forEach(v=>{ v.baseMaxSpeed=v.maxSpeed; v.baseAccel=v.accel; v.modelId=S.vehicleSel[v.kind]; });
const modsFor=modelId=>S.vehicleMods[modelId]||defaultMods();
function addModExtras(kind,g,mods,paint){
  const dark=new THREE.MeshStandardMaterial({color:0x23262e,roughness:.55,metalness:.5});
  const chrome=new THREE.MeshStandardMaterial({color:0xd6dbe2,roughness:.25,metalness:.85});
  const gold=new THREE.MeshStandardMaterial({color:0xd9a441,roughness:.3,metalness:.8});
  const white=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.5});
  const dims=kind==='truck'?{w:2.5,front:3.6,rear:-4.45,roofY:3.45,roofZ:-1.4}
    :kind==='car'?{w:1.85,front:2.5,rear:-2.2,roofY:1.62,roofZ:-.15}
    :kind==='boat'?{w:3.6,front:6.6,rear:-6.1,roofY:4.45,roofZ:-1.3}
    :kind==='plane'?{w:2.2,front:4.0,rear:-4.0,roofY:2.55,roofZ:.8}
    :{w:.6,front:1.0,rear:-1.05,roofY:1.25,roofZ:-.2};
  if(mods.wheels) g.userData.wheels.forEach(w=>{
    w.scale.setScalar(kind==='moto'?1.12:1.14);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(kind==='truck'?.34:.25,.045,8,22),gold);
    ring.rotation.y=Math.PI/2; ring.position.x=kind==='moto'?0:(w.position.x>0?.17:-.17); w.add(ring);
  });
  if(mods.tires>0) g.userData.wheels.forEach(w=>w.scale.multiplyScalar(1+mods.tires*.07));
  if(mods.spoiler){
    if(kind==='moto'){ const wing=box(.72,.05,.3,paint,0,1.08,-.95); wing.rotation.x=-.25; g.add(wing); }
    else { const y=kind==='truck'?3.55:1.28;
      [-dims.w*.34,dims.w*.34].forEach(x=>g.add(box(.09,.42,.09,dark,x,y-.2,dims.rear+.15)));
      const wing=box(dims.w*.96,.08,.48,paint,0,y,dims.rear+.1); wing.rotation.x=.18; g.add(wing); }
  }
  if(mods.roof){
    if(kind==='moto'){ g.add(box(.55,.3,.55,dark,0,1.18,-.85)); } // 尾箱
    else {
      g.add(box(dims.w*.78,.09,kind==='truck'?2.6:1.5,dark,0,dims.roofY,dims.roofZ));
      [-.5,-.17,.17,.5].forEach(f=>{
        g.add(sph(.11,new THREE.MeshBasicMaterial({color:0xfff3b0}),f*dims.w,dims.roofY+.13,dims.roofZ+(kind==='truck'?1.2:.68)));
      });
      const pl=new THREE.PointLight(0xffe9b0,5,13,1.7); pl.position.set(0,dims.roofY+.3,dims.roofZ+1); g.add(pl);
    }
  }
  if(mods.bullbar){
    const y=kind==='truck'?.85:kind==='car'?.62:.55;
    const bar=cyl(.06,.06,dims.w*.92,chrome,0,y,dims.front+.18,8); bar.rotation.z=Math.PI/2; g.add(bar);
    const bar2=cyl(.05,.05,dims.w*.8,chrome,0,y+.34,dims.front+.14,8); bar2.rotation.z=Math.PI/2; g.add(bar2);
    [-dims.w*.36,dims.w*.36].forEach(x=>g.add(cyl(.05,.05,.5,chrome,x,y+.15,dims.front+.16,7)));
  }
  if(mods.exhaust){
    const n=kind==='moto'?1:2;
    for(let i=0;i<n;i++){ const x=n===1?.3:(i? .62:-.62)*(kind==='truck'?1.5:1);
      const pipe=cyl(.075,.09,.75,chrome,x,kind==='truck'?.55:.38,dims.rear-.25,9);
      pipe.rotation.x=Math.PI/2; g.add(pipe); }
  }
  if(mods.decal){
    if(kind==='moto'){ const stripe=box(.16,.05,1.15,white,0,1.08,.05); g.add(stripe); }
    else [-.28,.28].forEach(f=>{
      g.add(box(.3,.035,Math.abs(dims.front-dims.rear)*.86,white,f*dims.w,
        kind==='truck'?3.42:1.02,(dims.front+dims.rear)/2));
    });
  }
  if(mods.storage>0){ // 車頂/後斗置物箱，擴充看得見
    if(kind==='car') g.add(box(1.25,.34,1.7,paint,0,1.86,-.15));
    else if(kind==='truck') g.add(box(2.1,.55,1.1,dark,0,.75,-4.15));
    else { g.add(box(.34,.42,.62,dark,-.42,.72,-.72)); g.add(box(.34,.42,.62,dark,.42,.72,-.72)); }
  }
  if(mods.engine>0&&kind!=='moto') // 引擎蓋進氣口
    g.add(box(.62,.14,.8,dark,0,kind==='truck'?1.72:.98,kind==='truck'?2.7:1.55));
}
function buildVehicleGroup(kind,modelId,mods){
  const model=vehicleModel(kind,modelId);
  const paintColor=mods?.paint??model.color;
  const g=kind==='car'?makeCar(paintColor,model)
    :kind==='moto'?makeMotorcycle(paintColor,model)
    :kind==='boat'?makeYacht(paintColor,model)
    :kind==='plane'?makePlane(paintColor,model):makeTruck(paintColor,model);
  const paint=g.userData.paintMats[0];
  addModExtras(kind,g,mods||defaultMods(),paint);
  return g;
}
function applyVehicleStats(v){
  const model=vehicleModel(v.kind,S.vehicleSel[v.kind]);
  const mods=modsFor(model.id);
  v.modelId=model.id; v.name=model.name; v.icon=model.icon;
  v.maxSpeed=v.baseMaxSpeed*(model.speed||1)*(1+mods.engine*.09);
  v.accel=v.baseAccel*(1+mods.engine*.16);
}
function rebuildVehicle(v){
  const old=v.group, pos=old.position.clone(), rotY=old.rotation.y;
  const model=vehicleModel(v.kind,S.vehicleSel[v.kind]);
  const g=buildVehicleGroup(v.kind,model.id,modsFor(model.id));
  g.position.copy(pos); g.rotation.y=rotY;
  // move cockpit + indicators over
  if(v.cockpit) g.add(v.cockpit);
  if(v.indL) g.add(v.indL); if(v.indR) g.add(v.indR);
  if(v.smoke) v.smoke.forEach(puff=>g.add(puff));
  scene.remove(old); scene.add(g); v.group=g;
  applyVehicleStats(v);
}
function refreshAllVehicles(){ vehicles.forEach(v=>rebuildVehicle(v)); }
refreshAllVehicles();
function spawnVehicleAtParking(v){
  const spots={car:[PARKING_POS.x-3,PARKING_POS.z,.15],moto:[PARKING_POS.x+2.5,PARKING_POS.z+1,-.4],
    truck:[PARKING_POS.x+1,PARKING_POS.z-7,Math.PI/2],
    boat:[DOCK_POS.x+15,DOCK_POS.z+7,Math.PI/2],
    plane:[HANGAR_POS.x+14,HANGAR_POS.z+12,Math.PI/2]};
  const [x,z,r]=spots[v.kind];
  v.group.rotation.set(0,r,0);
  if(v.kind==='boat') v.group.position.set(x,.08,z);
  else if(v.kind==='plane') v.group.position.set(x,.67,z);
  else { const pose=vehicleGroundPose(v,x,z,r);
    v.group.position.set(x,pose.y,z);
    v.group.rotation.x=pose.pitch; v.group.rotation.z=pose.roll; }
  v.speed=0; v.alt=0; v.pitch=0; v.roll=0; v.vy=0;
}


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
  gardenBed:{name:'菜畦',icon:'🌱',cost:{wood:3,stone:1}},
  fence:{name:'圍欄',icon:'🚧',cost:{wood:2}},
  toilet:{name:'馬桶',icon:'🚽',cost:{wood:3,stone:2}},
  shower:{name:'淋浴間',icon:'🚿',cost:{wood:4,iron:2}},
  sink:{name:'洗手台',icon:'🚰',cost:{wood:2,stone:2}},
  treadmill:{name:'跑步機',icon:'🏃',cost:{wood:4,iron:3}},
  benchPress:{name:'臥推椅',icon:'🏋️',cost:{wood:3,iron:3}},
  dumbbells:{name:'啞鈴架',icon:'💪',cost:{iron:4}},
};
// footprint half-extents [hw,hd] for the placement preview outline
const BUILD_FOOTPRINT={floor:[1.5,1.5],roof:[1.75,1.75],wall:[1.5,.2],window:[1.5,.2],
  door:[1.5,.2],fence:[1.5,.12],table:[.9,.6],bed:[.8,1.3],gardenBed:[1.3,1.15],
  toilet:[.45,.6],shower:[.8,.8],sink:[.6,.45],treadmill:[.55,1.2],
  benchPress:[.6,1.1],dumbbells:[.9,.5],lamp:[.25,.25]};
// ground outline: translucent footprint + border + snap-grid cross lines
function makeFootprintMark(type,color){
  const [hw,hd]=BUILD_FOOTPRINT[type]||[.75,.75];
  const g=new THREE.Group();
  const fill=new THREE.Mesh(new THREE.PlaneGeometry(hw*2,hd*2),
    new THREE.MeshBasicMaterial({color,transparent:true,opacity:.22,depthWrite:false,side:THREE.DoubleSide}));
  fill.rotation.x=-Math.PI/2; fill.position.y=.02; g.add(fill);
  const pts=[];
  const seg=(x1,z1,x2,z2)=>pts.push(x1,.04,z1,x2,.04,z2);
  seg(-hw,-hd,hw,-hd); seg(hw,-hd,hw,hd); seg(hw,hd,-hw,hd); seg(-hw,hd,-hw,-hd);
  for(let x=-hw+0.75;x<hw-.01;x+=0.75) seg(x,-hd,x,hd);   // snap grid
  for(let z=-hd+0.75;z<hd-.01;z+=0.75) seg(-hw,z,hw,z);
  seg(-.22,0,.22,0); seg(0,-.22,0,.22);                   // centre cross
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));
  const lines=new THREE.LineSegments(geo,
    new THREE.LineBasicMaterial({color,transparent:true,opacity:.95}));
  g.add(lines);
  g.userData.mats=[fill.material,lines.material];
  return g;
}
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
  else if(type==='gardenBed'){ g.add(box(2.5,.34,2.2,mat(new THREE.MeshStandardMaterial({color:0x6b4a2e,roughness:1})),0,.2,0));
    [[0,-1.12],[0,1.12]].forEach(([x,z])=>g.add(box(2.6,.42,.12,mat(M.wood),x,.22,z)));
    [-.8,0,.8].forEach(x=>{ g.add(cyl(.035,.05,.55,mat(M.leaf2),x,.6,0,6));
      g.add(sph(.19,mat(M.leaf2),x,.95,0)); }); }
  else if(type==='fence'){ [-1.35,-.45,.45,1.35].forEach(x=>g.add(box(.13,1.05,.13,mat(M.wood),x,.52,0)));
    g.add(box(3,.1,.08,mat(M.wood),0,.88,0)); g.add(box(3,.1,.08,mat(M.wood),0,.42,0)); }
  else if(type==='toilet'){
    g.add(box(.72,.55,.95,mat(M.white),0,.32,0));
    g.add(cyl(.34,.28,.16,mat(M.white),0,.66,.08,14));
    g.add(box(.72,.85,.24,mat(M.white),0,.85,-.48));
    g.add(box(.8,.1,1.05,mat(M.plank),0,.05,0));
  }
  else if(type==='shower'){
    g.add(box(1.5,.14,1.5,mat(M.stone),0,.07,0));
    const glassM=ghost?mat(M.glass):M.glass;
    g.add(box(1.5,2.3,.07,glassM,0,1.25,-.72));
    g.add(box(.07,2.3,1.5,glassM,-.72,1.25,0));
    g.add(cyl(.05,.05,2.2,mat(M.stone),.55,1.2,-.55,7));
    g.add(cyl(.3,.36,.1,mat(M.stone),.35,2.32,-.4,12));
    const drops=new THREE.Mesh(new THREE.CylinderGeometry(.42,.55,1.8,12,1,true),
      new THREE.MeshBasicMaterial({color:0x9fe8ff,transparent:true,opacity:ghost?.25:.18,side:THREE.DoubleSide,depthWrite:false}));
    drops.position.set(.35,1.35,-.4); g.add(drops);
  }
  else if(type==='sink'){
    g.add(box(1.05,.14,.72,mat(M.white),0,.92,0));
    g.add(cyl(.34,.26,.18,mat(M.white),0,.98,0,14));
    g.add(box(.85,.85,.55,mat(M.plank),0,.45,0));
    g.add(cyl(.045,.045,.5,mat(M.stone),0,1.2,-.28,7));
    const spout=cyl(.04,.04,.42,mat(M.stone),0,1.42,-.1,7); spout.rotation.x=Math.PI/2; g.add(spout);
    const mirror=box(.8,.95,.05,ghost?mat(M.glass):new THREE.MeshStandardMaterial({color:0xbfe6ff,metalness:.85,roughness:.12}),0,1.75,-.34);
    g.add(mirror);
  }
  else if(type==='treadmill'){
    g.add(box(.95,.18,2.3,mat(new THREE.MeshStandardMaterial({color:0x2b2f36,roughness:.8})),0,.22,0));
    g.add(box(.72,.06,1.9,mat(new THREE.MeshStandardMaterial({color:0x16181b,roughness:.95})),0,.34,-.1));
    [-.45,.45].forEach(x=>g.add(cyl(.05,.05,1.15,mat(M.stone),x,.85,.95,7)));
    g.add(box(1.0,.55,.12,mat(new THREE.MeshStandardMaterial({color:0x22303e})),0,1.55,1.02));
    g.add(box(.72,.34,.05,ghost?mat(M.glass):new THREE.MeshBasicMaterial({color:0x9fe8ff}),0,1.58,1.09));
  }
  else if(type==='benchPress'){
    g.add(box(.55,.16,1.9,mat(new THREE.MeshStandardMaterial({color:0x8e2a3a,roughness:.85})),0,.62,0));
    [[-.2,-.8],[.2,-.8],[-.2,.8],[.2,.8]].forEach(([x,z])=>g.add(box(.09,.62,.09,mat(M.stone),x,.31,z)));
    [-.62,.62].forEach(x=>g.add(cyl(.05,.05,1.25,mat(M.stone),x,.72,-.72,7)));
    const bar=cyl(.04,.04,2.1,mat(M.stone),0,1.38,-.72,7); bar.rotation.z=Math.PI/2; g.add(bar);
    [-.92,-.78,.78,.92].forEach(x=>{ const plate=cyl(.34,.34,.12,mat(new THREE.MeshStandardMaterial({color:0x23262e,metalness:.6,roughness:.45})),x,1.38,-.72,16);
      plate.rotation.z=Math.PI/2; g.add(plate); });
  }
  else if(type==='dumbbells'){
    g.add(box(1.7,.12,.6,mat(M.woodDark),0,.55,0));
    g.add(box(1.7,.12,.6,mat(M.woodDark),0,1.05,0));
    [-.78,.78].forEach(x=>g.add(box(.1,1.15,.55,mat(M.stone),x,.58,0)));
    for(let i=0;i<4;i++){ const x=-.6+i*.4;
      for(const y of [.72,1.22]){
        const db=new THREE.Group();
        const grip=cyl(.035,.035,.34,mat(M.stone),0,0,0,7); grip.rotation.z=Math.PI/2; db.add(grip);
        [-.16,.16].forEach(dx=>db.add(sph(.11+i*.015,mat(new THREE.MeshStandardMaterial({color:0x23262e,metalness:.6,roughness:.45})),dx,0,0)));
        db.position.set(x,y,0); g.add(db);
      } }
  }
  else if(type==='lamp'){ g.add(cyl(.07,.09,1.7,mat(M.woodDark),0,.85,0,7));
    const bulb=sph(.24,ghost?mat(M.white):new THREE.MeshBasicMaterial({color:0xffd98a}),0,1.86,0); g.add(bulb);
    if(!ghost){ const pl=new THREE.PointLight(0xffc978,7,11,1.8); pl.position.y=1.9; g.add(pl); } }
  return g;
}
const placed=[];
let ghost=null;
function refreshGhost(){
  if(ghost){ scene.remove(ghost); ghost=null; }
  if(S.buildMode&&!S.demolishMode){
    ghost=makePiece(S.buildSel,true);
    const mark=makeFootprintMark(S.buildSel,0x7dffb0);
    mark.position.y=(S.buildSel==='roof'?-2.55:0)+.03; // outline stays on the ground
    ghost.add(mark); ghost.userData.mark=mark;
    scene.add(ghost);
  }
}
function addPlaced(type,x,z,rot,announce=true,meta={}){
  const id=BUILD_ID_RE.test(meta.id||'')?meta.id
    :(announce?newBuildId():buildIdFor(type,x,z,rot));
  if((S.demolishedBuilds||[]).includes(id)) return null; // tombstoned: never resurrect
  if(placed.some(p=>p.id===id)) return null;
  const owner=String(meta.owner??(announce?S.name:'')).slice(0,24);
  const g=makePiece(type); const baseY=typeof surfaceH==='function'?surfaceH(x,z):groundH(x,z); g.position.set(x,(type==='floor'?groundH(x,z):baseY)+(type==='roof'?2.55:0),z); g.rotation.y=rot;
  g.userData.pieceId=id;
  scene.add(g);
  const piece={type,group:g,rot,id,owner};
  placed.push(piece);
  if(announce) netSend({type:'build',piece:type,id,owner:S.name,x:+x.toFixed(2),z:+z.toFixed(2),rot:+rot.toFixed(3),
    text:`${S.name} 蓋了${BUILD_DEFS[type].name}`});
  save(true); // building: local now, cloud right away
  return piece;
}
function addRemoteBuild(b){
  if(!b||!BUILD_DEFS[b.piece]) return false;
  const id=BUILD_ID_RE.test(b.id||'')?b.id:buildIdFor(b.piece,b.x,b.z,b.rot||0);
  if((S.demolishedBuilds||[]).includes(id)) return false;
  const dup=placed.some(p=>p.id===id||(p.type===b.piece
    &&Math.abs(p.group.position.x-b.x)<.05&&Math.abs(p.group.position.z-b.z)<.05
    &&Math.abs((p.rot||0)-(b.rot||0))<.05));
  if(dup) return false;
  return !!addPlaced(b.piece,b.x,b.z,b.rot||0,false,{id,owner:b.owner||''});
}
// ---------- demolish （拆除） ----------
let demolishTarget=null, demolishMark=null, pendingDemolish=null;
function removePlaced(piece,{announce=false,refund=false}={}){
  const i=placed.indexOf(piece); if(i<0) return false;
  placed.splice(i,1); scene.remove(piece.group);
  if(!S.demolishedBuilds.includes(piece.id)){
    S.demolishedBuilds=cleanBuildIds([...S.demolishedBuilds,piece.id]);
  }
  if(demolishTarget===piece) demolishTarget=null;
  if(pendingDemolish===piece) pendingDemolish=null;
  _dynCache=null; // colliders rebuild without it
  let refundText='';
  if(refund){
    const back=demolishRefund(BUILD_DEFS[piece.type].cost);
    for(const [k,v] of Object.entries(back)) S.inv[k]=(S.inv[k]||0)+v;
    refundText='，退回 '+costTextPlain(back);
  }
  if(announce) netSend({type:'demolish',piece:piece.type,id:piece.id,
    x:+piece.group.position.x.toFixed(2),z:+piece.group.position.z.toFixed(2),
    rot:+(piece.rot||0).toFixed(3),
    text:`${S.name} 拆除了${BUILD_DEFS[piece.type].name}`});
  save(true);
  return refundText;
}
function findPlacedForDemolish(m){
  if(!m) return null;
  return placed.find(p=>m.id&&p.id===m.id)
    ||placed.find(p=>p.type===(m.piece??m.type)
      &&Math.abs(p.group.position.x-m.x)<.1&&Math.abs(p.group.position.z-m.z)<.1)
    ||null;
}
// aim assist: nearest placed piece in front of the player (<=9m)
function updateDemolishAim(){
  demolishTarget=null;
  if(S.buildMode&&S.demolishMode){
    const fwd={x:Math.sin(player.rotation.y),z:Math.cos(player.rotation.y)};
    let best=1e9;
    for(const pc of placed){
      const dx=pc.group.position.x-player.position.x;
      const dz=pc.group.position.z-player.position.z;
      const d=Math.hypot(dx,dz); if(d>9) continue;
      const dot=d>.01?(dx*fwd.x+dz*fwd.z)/d:1;
      if(dot<.3&&d>2.2) continue;
      const score=d-dot*3;
      if(score<best){ best=score; demolishTarget=pc; }
    }
  }
  if(demolishTarget){
    if(!demolishMark||demolishMark.userData.type!==demolishTarget.type){
      if(demolishMark) scene.remove(demolishMark);
      demolishMark=makeFootprintMark(demolishTarget.type,0xff5f6d);
      demolishMark.userData.type=demolishTarget.type;
      scene.add(demolishMark);
    }
    const p=demolishTarget.group.position;
    demolishMark.position.set(p.x,(demolishTarget.type==='roof'?p.y-2.55:p.y)+.05,p.z);
    demolishMark.rotation.y=demolishTarget.rot||0;
    demolishMark.visible=true;
  } else if(demolishMark) demolishMark.visible=false;
  return demolishTarget;
}
function requestDemolish(piece){
  if(!piece){ toast('🧨 先面對要拆的建築，紅框框住它再按拆除',2600); beep(200,.15); return; }
  if(!canDemolishPiece(piece.owner,S.name)){
    toast(`🚫 這是 ${piece.owner} 蓋的，不能拆對方的建築`,3200); beep(200,.15); return;
  }
  pendingDemolish=piece;
  const def=BUILD_DEFS[piece.type];
  const back=demolishRefund(def.cost);
  $('demolishBody').innerHTML=`<h3>🧨 拆除 ${def.icon} ${def.name}？</h3>`
    +`<p class="panelNote">${piece.owner?`蓋的人：${piece.owner}`:'共同建築'}`
    +`・距離 ${Math.hypot(piece.group.position.x-player.position.x,piece.group.position.z-player.position.z).toFixed(1)} 公尺<br>`
    +`退回一半材料：<b>${costTextPlain(back)}</b>（無條件進位）</p>`
    +`<div class="matHintBtns"><button class="wideBtn primary" id="demolishYes">🧨 確認拆除</button>`
    +`<button class="wideBtn" id="demolishNo">取消</button></div>`;
  $('demolishConfirm').classList.remove('hidden');
  $('demolishNo').onclick=()=>{ pendingDemolish=null;
    $('demolishConfirm').classList.add('hidden'); };
  $('demolishYes').onclick=()=>{
    $('demolishConfirm').classList.add('hidden');
    const target=pendingDemolish; pendingDemolish=null;
    if(!target||!placed.includes(target)) return;
    const refundText=removePlaced(target,{announce:true,refund:true});
    beep(160,.18,'square',.07);
    toast(`🧨 ${def.name} 已拆除${refundText}`,3200);
    refreshHUD();
  };
}
suppressSave = true;
(S.savedBuilds||[]).forEach(b=>{ if(BUILD_DEFS[b.type]) addPlaced(b.type,b.x,b.z,b.rot||0,false,{id:b.id,owner:b.owner}); });
suppressSave = false;
BODY_FACILITIES.forEach(f=>{
  const g=makePiece(f.kind);
  g.position.set(f.x,groundH(f.x,f.z),f.z);
  if(f.kind==='treadmill') g.rotation.y=Math.PI;
  scene.add(g);
});


// ---------- collision / surface height (1.9.3 穿模 fix) ----------
// Before: no colliders at all and ground height = terrain only, so feet /
// wheels sank into pads & floors and the camera clipped through structures.
// Now: surfaceH() = terrain + walkable platforms (parking pad, garden,
// runway, dock, bathroom/gym mats, placed floors/beds/tables);
// resolveCollisions() pushes the player out of solid things;
// cameraCollide() pulls the third-person camera in before geometry.
const PARKING_BASE_Y=groundH(PARKING_POS.x,PARKING_POS.z);
const GARDEN_BASE_Y=groundH(GARDEN_POS.x,GARDEN_POS.z);
const BATH_BASE_Y=groundH(-10.5,-8.2), GYM_BASE_Y=groundH(12.8,14.6),
      TOWNGYM_BASE_Y=groundH(144,157);
const PIECE_FOOTPRINT={wall:[1.5,.17],window:[1.5,.17],door:[1.5,.17],
  fence:[1.5,.1],table:[.9,.6],bed:[.8,1.3],gardenBed:[1.3,1.15],
  toilet:[.45,.6],shower:[.8,.8],sink:[.6,.45],treadmill:[.55,1.2],
  benchPress:[.6,1.1],dumbbells:[.9,.5],lamp:[.2,.2]};
function inRectXZ(x,z,cx,cz,hw,hd,rot=0){
  let dx=x-cx,dz=z-cz;
  if(rot){ const c=Math.cos(-rot),sn=Math.sin(-rot);
    const lx=dx*c-dz*sn,lz=dx*sn+dz*c; dx=lx;dz=lz; }
  return Math.abs(dx)<=hw&&Math.abs(dz)<=hd;
}
function surfaceH(x,z){
  let h=groundH(x,z);
  if(typeof roadSurfaceH==='function'){ const rh=roadSurfaceH(x,z);
    if(rh!=null) h=Math.max(h,rh); }                    // road deck
  if(inRectXZ(x,z,PARKING_POS.x,PARKING_POS.z,7.5,5.5))
    h=Math.max(h,PARKING_BASE_Y+.14);                    // 停車地坪頂面
  if(inRectXZ(x,z,GARDEN_POS.x,GARDEN_POS.z,7.25,5.5)){
    h=Math.max(h,GARDEN_BASE_Y+.11);                     // 菜園地坪
    for(let i=0;i<12;i++){ const pp=plotPos(i);
      if(inRectXZ(x,z,pp.x,pp.z,1.25,1.1))
        h=Math.max(h,GARDEN_BASE_Y+.37); }               // 菜畦土面
  }
  if(Math.abs(x-RUNWAY.x)<=RUNWAY.len/2&&Math.abs(z-RUNWAY.z)<=RUNWAY.wid/2)
    h=Math.max(h,.67);                                   // 跑道面 (.55+.12)
  if(inRectXZ(x,z,DOCK_POS.x+8.5,DOCK_POS.z,9.5,1.5))
    h=Math.max(h,.64);                                   // 碼頭棧橋面
  if(inRectXZ(x,z,-10.5,-8.2,3.2,2.3)) h=Math.max(h,BATH_BASE_Y+.16);
  if(inRectXZ(x,z,12.8,14.6,3.1,2.6)) h=Math.max(h,GYM_BASE_Y+.12);
  if(inRectXZ(x,z,144,157,4,3)) h=Math.max(h,TOWNGYM_BASE_Y+.12);
  for(const pc of placed){
    const px=pc.group.position.x,pz=pc.group.position.z;
    if(Math.abs(px-x)>2.4||Math.abs(pz-z)>2.4) continue;
    if(pc.type==='floor'&&inRectXZ(x,z,px,pz,1.5,1.5,pc.rot))
      h=Math.max(h,pc.group.position.y+.18);
    else if(pc.type==='bed'&&inRectXZ(x,z,px,pz,.75,1.25,pc.rot))
      h=Math.max(h,pc.group.position.y+.67);
    else if(pc.type==='table'&&inRectXZ(x,z,px,pz,.85,.52,pc.rot))
      h=Math.max(h,pc.group.position.y+.83);
  }
  return h;
}
// Solid colliders: {x,z,r} circles or {x,z,hw,hd,rot} boxes, y0..y1 height span
const STATIC_COLLIDERS=[];
{
  const addC=(x,z,r,y0,y1)=>STATIC_COLLIDERS.push({x,z,r,y0,y1});
  const addB=(x,z,hw,hd,rot,y0,y1)=>STATIC_COLLIDERS.push({x,z,hw,hd,rot:rot||0,y0,y1});
  // parking canopy posts + tool cabinet + tire stack; canopy slab (camera)
  [[-6.8,-4.6],[3.2,-4.6],[-6.8,4.6],[3.2,4.6]].forEach(([x,z])=>
    addC(PARKING_POS.x+x,PARKING_POS.z+z,.24,PARKING_BASE_Y,PARKING_BASE_Y+3.6));
  addB(PARKING_POS.x+6.2,PARKING_POS.z-4.4,1.1,.4,0,PARKING_BASE_Y,PARKING_BASE_Y+1.6);
  addC(PARKING_POS.x+6.4,PARKING_POS.z-2.6,.55,PARKING_BASE_Y,PARKING_BASE_Y+1.1);
  addB(PARKING_POS.x-1.8,PARKING_POS.z,5.5,5,0,PARKING_BASE_Y+3.55,PARKING_BASE_Y+3.9);
  addC(campfirePos.x,campfirePos.z,.95,campfirePos.y,campfirePos.y+1.1);
  // bathroom walls (open front stays open)
  addB(-10.5,-10.45,3.2,.12,0,BATH_BASE_Y,BATH_BASE_Y+2.6);
  addB(-13.65,-8.2,.12,2.3,0,BATH_BASE_Y,BATH_BASE_Y+2.6);
  addB(-10.5,-8.2,3.3,2.4,0,BATH_BASE_Y+2.6,BATH_BASE_Y+2.85);
  // body facilities are solid furniture
  for(const f of BODY_FACILITIES){ const fp=PIECE_FOOTPRINT[f.kind]||[.6,.6];
    addB(f.x,f.z,fp[0],fp[1],f.kind==='treadmill'?Math.PI:0,
      groundH(f.x,f.z),groundH(f.x,f.z)+1.6); }
  // gas stations: pumps + shop + canopy posts (rotated groups)
  for(const gs of GAS_STATIONS){ const rot=gs.x>100?2.2:-.4, by=groundH(gs.x,gs.z);
    const local=(lx,lz)=>[gs.x+lx*Math.cos(rot)+lz*Math.sin(rot),
                           gs.z-lx*Math.sin(rot)+lz*Math.cos(rot)];
    [-2.6,0,2.6].forEach(lx=>{ const [wx,wz]=local(lx,0);
      addB(wx,wz,.42,.32,rot,by,by+1.4); });
    const [sx,sz]=local(0,-6.4); addB(sx,sz,2.5,1.8,rot,by,by+2.9);
    [[-4.8,-3.2],[4.8,-3.2],[-4.8,3.2],[4.8,3.2]].forEach(([lx,lz])=>{
      const [wx,wz]=local(lx,lz); addC(wx,wz,.22,by,by+4.4); });
    addB(gs.x,gs.z,5.5,4,rot,by+4.1,by+4.8);
  }
  // dock hut + hangar
  addB(DOCK_POS.x-4,DOCK_POS.z+4.6,2.75,2,0,0,2.7);
  addB(HANGAR_POS.x,HANGAR_POS.z,8.5,6.5,0,.55,6.1);
}
let _dynCache=null,_dynCacheAt=0;
function dynamicColliders(){
  const now=performance.now();
  if(_dynCache&&now-_dynCacheAt<220) return _dynCache;
  const out=[];
  for(const h of harvestables){ if(h.hp<=0) continue;
    out.push({x:h.group.position.x,z:h.group.position.z,
      r:h.kind==='tree'?.42:h.r*.72,
      y0:h.group.position.y,y1:h.group.position.y+(h.kind==='tree'?2.6:1.4)}); }
  for(const pc of placed){ const fp=PIECE_FOOTPRINT[pc.type]; if(!fp) continue;
    // beds/tables are standable surfaces, not walls (surfaceH handles them)
    if(pc.type==='bed'||pc.type==='table') continue;
    out.push({x:pc.group.position.x,z:pc.group.position.z,hw:fp[0],hd:fp[1],
      rot:pc.rot||0,y0:pc.group.position.y,
      y1:pc.group.position.y+(pc.type==='fence'?1.05:2.7)}); }
  for(const v of vehicles){ if(S.vehicle===v) continue;
    const r=v.kind==='truck'?2.6:v.kind==='boat'?3.4:v.kind==='plane'?2.4
      :v.kind==='car'?1.55:.62;
    out.push({x:v.group.position.x,z:v.group.position.z,r,
      y0:v.group.position.y,y1:v.group.position.y+(v.kind==='truck'?3.4:1.7)}); }
  _dynCache=out; _dynCacheAt=now;
  return out;
}
const PLAYER_R=.36;
function pushOutOf(pos,c,feetY){
  if(feetY>=c.y1-.25) return false;        // standing on top of it: fine
  if(feetY+1.7<=c.y0+.1) return false;     // entirely below it (canopy/roof)
  if(c.r!==undefined){
    const dx=pos.x-c.x,dz=pos.z-c.z,d=Math.hypot(dx,dz),min=c.r+PLAYER_R;
    if(d<min){ const k=d>.001?min/d:0;
      pos.x=d>.001?c.x+dx*k:c.x+min; pos.z=d>.001?c.z+dz*k:c.z; return true; }
    return false;
  }
  // oriented box: work in local space, push along smallest penetration
  let dx=pos.x-c.x,dz=pos.z-c.z;
  const cs=Math.cos(-(c.rot||0)),sn=Math.sin(-(c.rot||0));
  let lx=dx*cs-dz*sn,lz=dx*sn+dz*cs;
  const px=c.hw+PLAYER_R-Math.abs(lx),pz=c.hd+PLAYER_R-Math.abs(lz);
  if(px<=0||pz<=0) return false;
  if(px<pz) lx=(lx>=0?1:-1)*(c.hw+PLAYER_R);
  else lz=(lz>=0?1:-1)*(c.hd+PLAYER_R);
  const bc=Math.cos(c.rot||0),bs=Math.sin(c.rot||0);
  pos.x=c.x+lx*bc-lz*bs; pos.z=c.z+lx*bs+lz*bc;
  return true;
}
function resolveCollisions(pos,feetY){
  for(let pass=0;pass<2;pass++){
    for(const c of STATIC_COLLIDERS){
      if(Math.abs(c.x-pos.x)>14||Math.abs(c.z-pos.z)>14) continue;
      pushOutOf(pos,c,feetY);
    }
    for(const c of dynamicColliders()){
      if(Math.abs(c.x-pos.x)>8||Math.abs(c.z-pos.z)>8) continue;
      pushOutOf(pos,c,feetY);
    }
  }
}
function pointBlocked(x,y,z,pad=0){
  if(y<surfaceH(x,z)+.3) return true;
  const test={x,z};
  for(const c of STATIC_COLLIDERS){
    if(Math.abs(c.x-x)>14||Math.abs(c.z-z)>14) continue;
    if(y>c.y0-pad&&y<c.y1+pad){
      const save={...test};
      if(pushOutOf(test,{...c,r:c.r!==undefined?c.r+pad:undefined,
        hw:c.hw!==undefined?c.hw+pad:undefined,
        hd:c.hd!==undefined?c.hd+pad:undefined},y-1.0)) return true;
      test.x=save.x;test.z=save.z;
    }
  }
  for(const c of dynamicColliders()){
    if(Math.abs(c.x-x)>8||Math.abs(c.z-z)>8) continue;
    if(y>c.y0-pad&&y<c.y1+pad){
      const t2={x,z};
      if(pushOutOf(t2,{...c,r:c.r!==undefined?c.r+pad:undefined,
        hw:c.hw!==undefined?c.hw+pad:undefined,
        hd:c.hd!==undefined?c.hd+pad:undefined},y-1.0)) return true;
    }
  }
  return false;
}
// Pull camera in along target->desired until the segment is clear of
// geometry (sphere-cast approximated by padded point sampling + refine).
function cameraCollide(target,desired){
  const dir=desired.clone().sub(target),dist=dir.length();
  if(dist<.01) return desired;
  dir.divideScalar(dist);
  let clear=dist;
  const steps=28;
  for(let i=2;i<=steps;i++){
    const t=dist*i/steps;
    const px=target.x+dir.x*t,py=target.y+dir.y*t,pz=target.z+dir.z*t;
    if(pointBlocked(px,py,pz,.32)){ clear=Math.max(.85,dist*(i-1)/steps-.15); break; }
  }
  const out=target.clone().addScaledVector(dir,clear);
  out.y=Math.max(out.y,surfaceH(out.x,out.z)+.45);
  return out;
}
// Find a nearby spot that is not inside anything (spawn/respawn/exit vehicle)
function safeSpot(x,z){
  const pos={x,z};
  resolveCollisions(pos,surfaceH(x,z));
  if(!pointBlocked(pos.x,surfaceH(pos.x,pos.z)+.9,pos.z,0))
    return {x:pos.x,z:pos.z,y:surfaceH(pos.x,pos.z)};
  for(let r=1.2;r<=7;r+=1.2) for(let i=0;i<10;i++){
    const a=i/10*Math.PI*2,tx=x+Math.cos(a)*r,tz=z+Math.sin(a)*r;
    const cand={x:tx,z:tz}; resolveCollisions(cand,surfaceH(tx,tz));
    if(!pointBlocked(cand.x,surfaceH(cand.x,cand.z)+.9,cand.z,0))
      return {x:cand.x,z:cand.z,y:surfaceH(cand.x,cand.z)};
  }
  return {x:0,z:2,y:surfaceH(0,2)};
}
// Vehicle ground pose from 4 wheel contact points (slopes/pads: no sinking)
function vehicleGroundPose(v,x,z,rot){
  const dims=v.kind==='truck'?[.95,2.6,-2.9]:v.kind==='car'?[.78,1.45,-1.45]
    :v.kind==='moto'?[0,.72,-.72]:[.8,1.6,-1.6];
  const [hw,fz,rz]=dims,cs=Math.cos(rot),sn=Math.sin(rot);
  const at=(lx,lz)=>surfaceH(x+lx*cs+lz*sn,z-lx*sn+lz*cs);
  const fl=at(-hw,fz),fr=at(hw,fz),rl=at(-hw,rz),rr=at(hw,rz);
  return {y:(fl+fr+rl+rr)/4,
    pitch:Math.atan2(((rl+rr)/2)-((fl+fr)/2),fz-rz),
    roll:Math.atan2(((fr+rr)/2)-((fl+rl)/2),Math.max(.4,hw*2))};
}
function canPlacePiece(type,x,z,rot){
  const fp=PIECE_FOOTPRINT[type];
  if(Math.hypot(x-player.position.x,z-player.position.z)<1.1)
    return {ok:false,why:'太靠近你了，退後一點再蓋'};
  for(const v of vehicles)
    if(Math.hypot(x-v.group.position.x,z-v.group.position.z)<2.2)
      return {ok:false,why:'那裡有車，先把車開走'};
  if(type==='floor'||type==='roof') return {ok:true};
  for(const pc of placed){
    if(pc.type==='floor'||pc.type==='roof') continue;
    const d=Math.hypot(x-pc.group.position.x,z-pc.group.position.z);
    const other=PIECE_FOOTPRINT[pc.type]||[.6,.6];
    const minD=Math.min(fp?fp[0]+other[0]:1.2,1.9);
    if(d<minD*.72) return {ok:false,why:'跟已經蓋的東西重疊了'};
  }
  for(const h of harvestables){ if(h.hp<=0) continue;
    if(Math.hypot(x-h.group.position.x,z-h.group.position.z)<1.2)
      return {ok:false,why:'那裡有樹/石頭，先清掉再蓋'}; }
  if(inRectXZ(x,z,PARKING_POS.x,PARKING_POS.z,7.5,5.5))
    return {ok:false,why:'停車區不能蓋東西'};
  return {ok:true};
}
// initial placement fixes: player/partner/vehicles sit ON surfaces, not in them
{
  const sp=safeSpot(player.position.x,player.position.z);
  player.position.set(sp.x,sp.y,sp.z);
  partner.position.y=surfaceH(partner.position.x,partner.position.z);
  for(const v of vehicles){
    if(v.kind==='boat'||v.kind==='plane') continue;
    const pose=vehicleGroundPose(v,v.group.position.x,v.group.position.z,
      v.group.rotation.y);
    v.group.position.y=pose.y; v.group.rotation.x=pose.pitch;
    v.group.rotation.z=pose.roll;
  }
}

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

// engine sound: saw osc + lowpass, pitch follows RPM (ETS feel)
let engineNodes=null;
function engineSound(on,rpm01=0){
  try{
    if(!on||S.muted){ if(engineNodes){ engineNodes.gain.gain.value=0; } return; }
    audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)();
    if(audioCtx.state==='suspended') audioCtx.resume();
    if(!engineNodes){
      const osc=audioCtx.createOscillator(); osc.type='sawtooth';
      const osc2=audioCtx.createOscillator(); osc2.type='square';
      const filt=audioCtx.createBiquadFilter(); filt.type='lowpass'; filt.frequency.value=420;
      const gain=audioCtx.createGain(); gain.gain.value=0;
      osc.connect(filt); osc2.connect(filt); filt.connect(gain).connect(audioCtx.destination);
      osc.start(); osc2.start();
      engineNodes={osc,osc2,filt,gain};
    }
    const f=52+rpm01*165;
    engineNodes.osc.frequency.setTargetAtTime(f,audioCtx.currentTime,.06);
    engineNodes.osc2.frequency.setTargetAtTime(f*.5+2,audioCtx.currentTime,.06);
    engineNodes.filt.frequency.setTargetAtTime(320+rpm01*900,audioCtx.currentTime,.08);
    engineNodes.gain.gain.setTargetAtTime(.035+rpm01*.05,audioCtx.currentTime,.09);
  }catch(e){}
}
function horn(){
  if(!S.vehicle) return;
  beep(S.vehicle.kind==='truck'?196:370,.55,'square',.09);
  setTimeout(()=>beep(S.vehicle.kind==='truck'?147:294,.4,'square',.07),60);
  toast('📯 叭——',900);
}
function toggleCamMode(){
  S.camMode=S.camMode==='first'?'third':'first';
  toast(S.camMode==='first'
    ? (S.vehicle?'📷 第一人稱駕駛艙（V 切回）':'📷 第一人稱（V 切回）')
    : '📷 第三人稱（V 切換第一人稱）');
  beep(620,.09,'triangle',.06); save();
}

// ---------- 射擊操作狀態（姿勢/跳躍/瞄準/換彈） ----------
const STANCE_LABELS={stand:'🧍 站立',crouch:'🦵 蹲下',prone:'🛌 趴下'};
let stance='stand', vy=0, airborne=false;
let adsMouse=false, adsTouch=false, firingTouch=false, sprintTouch=false;
let reloadTimer=0, reloadTotal=0, layoutEditing=false, layoutSelected='fire';
let qualityAutoLevel='high'; // default higher; auto-drop only on sustained low FPS
const isADS=()=> (adsMouse||adsTouch)&&!S.vehicle&&S.weapon!=='melee'&&!S.buildMode;
const magOf=id=>WEAPONS[id]?.mag? (S.mags[id]??WEAPONS[id].mag) : null;
function setStance(next,announce=true){
  if(S.vehicle||!['stand','crouch','prone'].includes(next)) return;
  stance=next;
  if(announce) toast(STANCE_LABELS[next],900);
  refreshShooterHUD();
}
function toggleCrouch(){ setStance(stance==='crouch'?'stand':'crouch'); }
function toggleProne(){ setStance(stance==='prone'?'stand':'prone'); }
function jump(){
  if(!S.started||S.vehicle||S.fishing||layoutEditing) return;
  if(stance!=='stand'){ setStance('stand'); return; }
  if(airborne) return;
  vy=5.4; airborne=true; beep(420,.08,'sine',.04);
}
function startReload(){
  const w=WEAPONS[S.weapon];
  if(!S.started||S.vehicle||reloadTimer>0||!w.mag) return false;
  if(magOf(S.weapon)>=w.mag){ toast('彈匣是滿的',900); return false; }
  if(w.ammo&&S.inv.ammo<=0){
    toast('🧨 沒備用子彈了！按 C 開工作台，一鐵一石做 24 發'); beep(200,.15);
    return false;
  }
  reloadTotal=reloadTimer=w.reload||1.2;
  beep(340,.1,'square',.05); refreshShooterHUD();
  return true;
}
function finishReload(){
  const w=WEAPONS[S.weapon];
  if(!w.mag) return;
  const moved=reloadAmount(magOf(S.weapon),w.mag,S.inv.ammo,!!w.ammo);
  S.mags[S.weapon]=magOf(S.weapon)+moved;
  if(w.ammo) S.inv.ammo-=moved;
  beep(720,.12,'triangle',.07);
  toast(`⟳ 換彈完成 ${S.mags[S.weapon]}/${w.mag}`,1100);
  refreshHUD(); save();
}
function slotWeaponId(n){
  return n===1?S.weaponSlots.primary:n===2?S.weaponSlots.secondary:'melee';
}
function equipSlot(n){
  const id=slotWeaponId(n);
  if(!id||!S.weapons.includes(id)){
    toast(n===2?'🔫 還沒有副武器：按 C 在工作台造一把手槍':'還沒有這把武器');
    beep(220,.12); return;
  }
  equipWeapon(id);
}
function refreshShooterHUD(){
  const w=WEAPONS[S.weapon]; if(!w) return;
  const ammoEl=$('ammoHud');
  if(ammoEl){
    const mag=magOf(S.weapon);
    const reserve=w.ammo?S.inv.ammo:(w.mag?'∞':'—');
    const magText=mag===null?'∞':mag;
    const low=mag!==null&&mag<=Math.max(1,Math.floor(w.mag*.25));
    ammoEl.innerHTML=`<div class="ammoWeapon">${w.icon} ${w.name}</div>`
      +`<div class="ammoCount ${low?'low':''}">${magText}<span> / ${reserve}</span></div>`
      +(reloadTimer>0
        ?`<div class="ammoHint">⟳ 換彈中…</div><div class="reloadBar"><div style="width:${Math.round((1-reloadTimer/Math.max(reloadTotal,.01))*100)}%"></div></div>`
        :mag===0?`<div class="ammoHint warn">按 R / 換彈鍵換彈</div>`
        :`<div class="ammoHint">${w.mag?'R 換彈':'不用換彈'}</div>`);
  }
  const stEl=$('stanceHud');
  if(stEl) stEl.textContent=(STANCE_LABELS[stance]||stance)
    +(isADS()?'・🎯 瞄準中':'')+(sprintTouch?'・🏃 衝刺':'')
    +(airborne?'・⬆ 空中':'');
  document.querySelectorAll('.slotBtn').forEach(b=>{
    const n=+b.dataset.slot, id=slotWeaponId(n);
    const sw=id?WEAPONS[id]:null;
    b.classList.toggle('sel',!!id&&S.weapon===id);
    b.classList.toggle('empty',!sw);
    b.innerHTML=`<span class="slotKey">${n}</span><span class="slotIcon">${sw?sw.icon:'—'}</span>`
      +`<span class="slotName">${sw?sw.name:(n===2?'副武器':'空')}</span>`
      +(sw&&sw.mag?`<span class="slotMag">${magOf(id)}/${sw.mag}</span>`:'');
  });
  const ch=$('crosshair');
  if(ch){ ch.classList.toggle('ads',isADS());
    ch.classList.toggle('reloading',reloadTimer>0);
    ch.classList.toggle('hidden',!S.started||!!S.vehicle||(S.buildMode&&!S.demolishMode)); }
  const setOn=(id,on)=>{ const el=$(id); if(el) el.classList.toggle('on',!!on); };
  setOn('btnAds',isADS()); setOn('btnCrouch',stance==='crouch');
  setOn('btnProne',stance==='prone'); setOn('btnSprint',sprintTouch);
  setOn('btnShoot',firingTouch);
  const comp=$('compass');
  if(comp&&typeof camYaw!=='undefined'){
    const fwdX=-Math.sin(camYaw), fwdZ=-Math.cos(camYaw);
    let deg=Math.atan2(fwdX,-fwdZ)*180/Math.PI; if(deg<0) deg+=360;
    const names=['北','東北','東','東南','南','西南','西','西北'];
    comp.textContent=`🧭 ${names[Math.round(deg/45)%8]} ${Math.round(deg)}°`;
  }
}

// ---------- UI ----------
const INV_LABELS={wood:'🪵 木材',stone:'🪨 石頭',iron:'🔩 鐵料',ammo:'🧨 子彈',fish:'🐟 生魚',meat:'🍖 生肉',grilledFish:'🍽️ 烤魚',stew:'🍲 燉肉',berry:'🫐 野莓',hide:'🧶 皮革',seed:'🌱 種子',part:'⚙️ 改裝零件',repairKit:'🧰 維修包',waterBottle:'💧 水瓶',bandage:'🩹 繃帶',splint:'🦴 夾板',medicine:'💊 藥膏藥丸',tomato:'🍅 番茄',cabbage:'🥬 高麗菜',carrot:'🥕 紅蘿蔔',corn:'🌽 玉米',pumpkin:'🎃 南瓜',vegSoup:'🥣 蔬菜湯',grilledCorn:'🍢 烤玉米',pumpkinStew:'🍛 南瓜燉肉'};
let toastTimer=null;
function pushFeed(msg){
  const feed=$('activityFeed'); if(!feed) return;
  const item=document.createElement('div'); item.className='feedItem';
  item.textContent=msg; feed.prepend(item);
  while(feed.children.length>5) feed.lastChild.remove();
  setTimeout(()=>{ item.classList.add('fade');
    setTimeout(()=>item.remove(),650); },5200);
}
function toast(msg,ms=2600){ const t=$('toast'); t.textContent=msg; t.classList.remove('hidden');
  pushFeed(msg);
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.add('hidden'),ms); }
function questObjective(){
  if(typeof NAV!=='undefined'&&NAV.dest)
    return `🧭 前往 ${NAV.dest.name}・剩 ${Math.round(NAV.remain)}m`;
  if(S.hp<35) return '🩹 生命偏低：吃東西或按 O 治療';
  if(Math.min(S.hunger,S.thirst)<25) return '🍗 又餓又渴：按 Q 吃東西、喝水';
  if(S.toiletNeed<25) return '🚽 想上廁所：回家裡浴室';
  if(S.energy<25) return '😴 太累了：找床睡覺';
  if(!placed.some(b=>b.type==='bed')){
    const miss=missingMaterials(BUILD_DEFS.bed.cost);
    if(miss.length){ const m=miss[0],src=nearestMaterialSource(m);
      return `🛏️ 蓋床缺${ITEM_DEFS[m].icon}${ITEM_DEFS[m].name}：${MATERIAL_SOURCES[m].short}`
        +(src?`（最近約 ${Math.round(src.dist)}m，點材料可導航）`:''); }
    return '🎯 先蓋一張床：按 B 建造，材料已夠';
  }
  return '🌅 自由生活：M 大地圖探索新區域';
}
function refreshHUD(){
  $('hpFill').style.width=clamp(S.hp,0,100)+'%'; $('hpText').textContent=Math.round(S.hp);
  $('hungerFill').style.width=clamp(S.hunger,0,100)+'%'; $('hungerText').textContent=Math.round(S.hunger);
  for(const [fill,text,key] of [['thirstFill','thirstText','thirst'],
      ['toiletFill','toiletText','toiletNeed'],['hygieneFill','hygieneText','hygiene'],
      ['energyFill','energyText','energy']]){
    const f=$(fill),tx=$(text); if(f) f.style.width=clamp(S[key],0,100)+'%';
    if(tx) tx.textContent=Math.round(S[key]);
  }
  const stMax=staminaMax();
  if($('staminaFill')) $('staminaFill').style.width=clamp(S.stamina/stMax*100,0,100)+'%';
  if($('staminaText')) $('staminaText').textContent=Math.round(S.stamina);
  if($('bodyStatus')){ const m=bodyMood();
    $('bodyStatus').textContent=`${m.icon} ${m.text}・🏋️ 健身 ${Math.round(S.fitness)}`; }
  const bagUsed=backpackSlotsUsed(), bagCap=backpackCapacity();
  $('inventory').innerHTML=`<div class="invItem">🎒 背包 <b>${bagUsed}/${bagCap}</b>（I）</div>`
    +['wood','stone','iron','ammo'].map(k=>
      `<div class="invItem">${INV_LABELS[k]} <b>${S.inv[k]}</b></div>`).join('');
  const w=WEAPONS[S.weapon];
  const bw=$('btnWeapon'); if(bw) bw.textContent=w.icon;
  const setText=(id,txt)=>{ const el=$(id);
    if(el&&el.textContent!==txt) el.textContent=txt; };
  setText('hudName',S.name||'云卿');
  setText('hudLevel',`🌅 曙光家園・第 ${S.day} 天・🏋️${Math.round(S.fitness)}`);
  setText('hudHpNum',String(Math.round(S.hp)));
  setText('avatarFace',outfitById(S.outfit)?.icon||'🧑');
  setText('questText',questObjective());
  if(typeof currentZone==='function') setText('zoneLabel',currentZone().name);
  refreshShooterHUD();
}
function costText(cost){ // clickable material chips: tap -> where to gather + navigate
  return Object.entries(cost).map(([k,v])=>{
    const have=S.inv[k]||0, lack=have<v;
    return `<span class="matChip${lack?' lack':''}" data-mat="${k}" title="點看去哪採集">${INV_LABELS[k]}×${v}${lack?`（缺${v-have}）`:''}</span>`;
  }).join(' ');
}
function costTextPlain(cost){ return Object.entries(cost).map(([k,v])=>`${INV_LABELS[k]}×${v}`).join(' '); }
function missingMaterials(cost){ return Object.entries(cost).filter(([k,v])=>(S.inv[k]||0)<v).map(([k])=>k); }
// ---- 材料去哪採：every item's source + nearest node for navigation ----
const MATERIAL_SOURCES={
  wood:{short:'砍樹',how:'靠近🌲樹按 E 砍樹，每下 +2 木材（霧松森林、竹林最多）',node:'tree',nodeName:'最近的樹'},
  stone:{short:'敲岩石',how:'靠近🪨岩石按 E 挖礦，每下 +2 石頭（曙光丘陵、雪峰山最多）',node:'rock',nodeName:'最近的岩石'},
  iron:{short:'撿廢鐵／挖礦',how:'靠近🔩廢鐵堆按 E 撿，每下 +2 鐵料（小鎮遺跡最多）；挖岩石也有機率掉鐵料',node:'scrap',nodeName:'最近的廢鐵堆'},
  hide:{short:'打獵',how:'打獵🦌鹿／🐗野豬／🐰兔子取得皮革，做床和升級背包要用',node:'animal',nodeName:'最近的獵物'},
  meat:{short:'打獵',how:'打獵🦌鹿／🐗野豬取得生肉，拿去營火煮更好吃',node:'animal',nodeName:'最近的獵物'},
  berry:{short:'砍樹掉落',how:'砍樹時有機率掉野莓，食物補給箱也有',node:'tree',nodeName:'最近的樹'},
  fish:{short:'湖邊釣魚',how:'到🎣明鏡湖／蘆葦湖／海灣岸邊按 E 釣魚',node:'shore',nodeName:'最近的湖岸'},
  seed:{short:'補給箱／收成',how:'地圖上的📦食物補給箱、稀有寶箱會掉種子；菜園收成也會回收種子',node:'loot',nodeName:'最近的補給箱'},
  part:{short:'零件箱',how:'地圖上的⚙️改裝零件箱和🎁稀有寶箱掉落（地圖上有光柱）',node:'loot',nodeName:'最近的補給箱'},
  ammo:{short:'工作台製作',how:'到🔫工作台製作：一鐵一石做 24 發；🧨彈藥箱也會掉',node:'bench',nodeName:'最近的工作台'},
  repairKit:{short:'維修介面製作',how:'按 U 開維修介面，用木材+鐵料+零件做維修包',node:'bench',nodeName:'最近的工作台'},
  waterBottle:{short:'湖邊裝水',how:'到湖邊或家裡洗手台免費裝滿水瓶',node:'shore',nodeName:'最近的湖岸'},
  bandage:{short:'工作台製作',how:'到🔫工作台用木材+野莓製作繃帶',node:'bench',nodeName:'最近的工作台'},
  splint:{short:'工作台製作',how:'到🔫工作台用木材製作夾板',node:'bench',nodeName:'最近的工作台'},
  medicine:{short:'工作台製作',how:'到🔫工作台用野莓製作藥膏藥丸',node:'bench',nodeName:'最近的工作台'},
  tomato:{short:'菜園種植',how:'在家園菜園種番茄，澆水等成熟收成',node:'garden',nodeName:'家園菜園'},
  cabbage:{short:'菜園種植',how:'在家園菜園種高麗菜，澆水等成熟收成',node:'garden',nodeName:'家園菜園'},
  carrot:{short:'菜園種植',how:'在家園菜園種紅蘿蔔，澆水等成熟收成',node:'garden',nodeName:'家園菜園'},
  corn:{short:'菜園種植',how:'在家園菜園種玉米，澆水等成熟收成',node:'garden',nodeName:'家園菜園'},
  pumpkin:{short:'菜園種植',how:'在家園菜園種南瓜，澆水等成熟收成',node:'garden',nodeName:'家園菜園'},
  grilledFish:{short:'營火烹飪',how:'帶生魚到🔥營火烹飪成烤魚',node:'campfire',nodeName:'營火'},
  stew:{short:'營火烹飪',how:'帶生肉+野莓到🔥營火煮燉肉',node:'campfire',nodeName:'營火'},
  vegSoup:{short:'營火烹飪',how:'帶番茄+高麗菜到🔥營火煮蔬菜湯',node:'campfire',nodeName:'營火'},
  grilledCorn:{short:'營火烹飪',how:'帶玉米到🔥營火烤玉米',node:'campfire',nodeName:'營火'},
  pumpkinStew:{short:'營火烹飪',how:'帶南瓜+生肉到🔥營火煮南瓜燉肉',node:'campfire',nodeName:'營火'},
};
function nearestMaterialSource(item){
  const src=MATERIAL_SOURCES[item]; if(!src) return null;
  const p=player.position; let best=null,bd=1e18;
  const consider=(x,z,label)=>{ const d=Math.hypot(x-p.x,z-p.z);
    if(d<bd){ bd=d; best={x,z,label,dist:d}; } };
  if(src.node==='tree'||src.node==='rock'||src.node==='scrap'){
    for(const h of harvestables) if(h.kind===src.node&&h.hp>0)
      consider(h.group.position.x,h.group.position.z,src.nodeName);
  } else if(src.node==='animal'){
    for(const a of animals) if(a.hp>0)
      consider(a.group.position.x,a.group.position.z,`${src.nodeName}（${a.name||'動物'}）`);
  } else if(src.node==='shore'){
    for(const L of [LAKE,POND,SEA]){
      const dx=p.x-L.x,dz=p.z-L.z,d=Math.hypot(dx,dz)||1;
      consider(L.x+dx/d*(L.r+2),L.z+dz/d*(L.r+2),src.nodeName);
    }
  } else if(src.node==='loot'){
    for(const l of loots) if((l.contents[item]||0)>0||l.table==='rare'||l.table==='parts')
      consider(l.group.position.x,l.group.position.z,`${l.icon} ${l.name}`);
    if(!best) for(const l of loots) consider(l.group.position.x,l.group.position.z,`${l.icon} ${l.name}`);
  } else if(src.node==='bench'){
    for(const b of BENCHES) consider(b.x,b.z,b.name);
  } else if(src.node==='garden') consider(GARDEN_POS.x,GARDEN_POS.z,src.nodeName);
  else if(src.node==='campfire') consider(campfirePos.x,campfirePos.z,src.nodeName);
  return best;
}
function showMaterialHint(item){
  const d=ITEM_DEFS[item],src=MATERIAL_SOURCES[item]; if(!d||!src) return;
  const near=nearestMaterialSource(item);
  const zone=near?ZONES.reduce((a,z)=>Math.hypot(near.x-z.x,near.z-z.z)<Math.hypot(near.x-a.x,near.z-a.z)?z:a,ZONES[0]):null;
  $('matHintBody').innerHTML=`<h3>${d.icon} ${d.name}・去哪採集</h3>
    <p class="panelNote">${src.how}</p>
    <p class="panelNote">目前有 <b>${S.inv[item]||0}</b> 個`
    +(near?`・${near.label}在 <b>${zone?zone.name:''}</b>，距離約 <b>${Math.round(near.dist)} 公尺</b>`:'')
    +`</p><div class="matHintBtns">`
    +(near?`<button class="wideBtn primary" id="matNavBtn">🧭 導航去採集（${Math.round(near.dist)}m）</button>`:'')
    +`<button class="wideBtn" id="matMapBtn">🗺️ 開大地圖看位置</button></div>`;
  $('matHint').classList.remove('hidden');
  const nav=$('matNavBtn');
  if(nav) nav.onclick=()=>{ $('matHint').classList.add('hidden');
    setDestination({id:'mat-'+item,icon:d.icon,name:`${near.label}・採${d.name}`,x:near.x,z:near.z}); };
  $('matMapBtn').onclick=()=>{ $('matHint').classList.add('hidden');
    if($('mapPanel').classList.contains('hidden')) toggleMap();
    if(near){ MAPVIEW.cx=near.x; MAPVIEW.cz=near.z; MAPVIEW.zoom=Math.max(MAPVIEW.zoom,2.4); drawBigMap(); } };
}
document.addEventListener('click',e=>{
  const chip=e.target.closest&&e.target.closest('[data-mat]');
  if(chip){ e.stopPropagation(); e.preventDefault(); showMaterialHint(chip.dataset.mat); }
},true);
function canAfford(cost){ return Object.entries(cost).every(([k,v])=>S.inv[k]>=v); }
function payCost(cost){ Object.entries(cost).forEach(([k,v])=>S.inv[k]-=v); }
function refreshPlaceBtn(){
  const bp=$('btnPlace'); if(!bp) return;
  bp.innerHTML=S.demolishMode
    ?'<span class="ctlIcon">🧨</span><span class="ctlLabel">拆除</span>'
    :'<span class="ctlIcon">📌</span><span class="ctlLabel">確認放置</span>';
  bp.classList.toggle('demolishBtn',!!S.demolishMode);
}
function toggleDemolish(force){
  S.demolishMode=force!==undefined?force:!S.demolishMode;
  if(!S.demolishMode){ demolishTarget=null; pendingDemolish=null;
    $('demolishConfirm').classList.add('hidden');
    if(demolishMark) demolishMark.visible=false; }
  refreshGhost(); refreshPlaceBtn(); buildBarRender();
  toast(S.demolishMode?'🧨 拆除模式：面對建築，紅框框住後按「拆除」或點它（退回一半材料）'
    :'🔨 建造模式：綠框是可以放的位置',3400);
}
function buildBarRender(){
  const sel=BUILD_DEFS[S.buildSel];
  if(S.demolishMode){
    $('buildBar').innerHTML=`<div class="buildHead demolishHead"><span>🧨 拆除模式</span>`
      +`<span class="buildCost">面對建築・紅框框住・退回一半材料</span>`
      +`<button class="buildBtn" id="demolishOffBtn">🔨 回建造</button>`
      +`<button class="buildBtn buildDone" id="exitBuildBtn">✓ 完成</button>`
      +`<button class="buildBtn buildX" id="exitBuildX" aria-label="關閉建造">✕</button></div>`;
    $('demolishOffBtn').onclick=()=>toggleDemolish(false);
    $('exitBuildBtn').onclick=()=>toggleBuild(false);
    $('exitBuildX').onclick=()=>toggleBuild(false);
    return;
  }
  $('buildBar').innerHTML=`<div class="buildHead"><span>🔨 建造：${sel.icon} ${sel.name}</span>`
    +`<span class="buildCost">${costText(sel.cost)}</span>`
    +`<button class="buildBtn" id="rotateBtn">↻ 旋轉</button>`
    +`<button class="buildBtn demolishToggle" id="demolishBtn">🧨 拆除</button>`
    +`<button class="buildBtn buildDone" id="exitBuildBtn">✓ 完成</button>`
    +`<button class="buildBtn buildX" id="exitBuildX" aria-label="關閉建造">✕</button></div>`
    +`<div class="buildItems">`+Object.entries(BUILD_DEFS).map(([k,d],i)=>
    `<button class="buildBtn ${S.buildSel===k?'sel':''}${canAfford(d.cost)?'':' cant'}" data-build="${k}">${i+1} ${d.icon} ${d.name}<br><small>${costText(d.cost)}</small></button>`).join('')
    +`</div>`;
  document.querySelectorAll('[data-build]').forEach(b=>b.onclick=()=>{ S.buildSel=b.dataset.build; refreshGhost(); buildBarRender(); });
  $('rotateBtn').onclick=()=>{ S.buildRot+=Math.PI/4; };
  $('demolishBtn').onclick=()=>toggleDemolish(true);
  $('exitBuildBtn').onclick=()=>toggleBuild(false);
  $('exitBuildX').onclick=()=>toggleBuild(false);
}
function toggleBuild(force){
  S.buildMode=force!==undefined?force:!S.buildMode;
  if(!S.buildMode&&S.demolishMode) toggleDemolish(false);
  $('placeHint').classList.toggle('hidden',!S.buildMode);
  $('buildBar').classList.toggle('hidden',!S.buildMode);
  $('btnPlace').classList.toggle('hidden',!S.buildMode);
  // 建造鍵 stays visible as the toggle-off (✓完成) so build mode can never trap
  const bb=$('btnBuild');
  bb.innerHTML=S.buildMode?'<span class="ctlIcon">✓</span><span class="ctlLabel">完成</span>'
    :'<span class="ctlIcon">🔨</span><span class="ctlLabel">建造</span>';
  bb.classList.toggle('on',S.buildMode);
  if(S.buildMode) $('hud').classList.add('showMore');
  if(S.buildMode) buildBarRender();
  refreshGhost(); refreshShooterHUD();
  refreshPlaceBtn();
  if(S.buildMode) toast('🔨 建造模式：綠框是放置位置，紅框不能放（R／↻ 旋轉，🧨 可拆除）');
}
// ---------- 背包 / 車輛儲物 ----------
let bagTab='全部', bagSelected=null; // {source:'bag'|'vehicle',kind:'item'|'weapon'|'outfit',id}
const backpackCapacity=()=>BACKPACK_TIERS[S.backpackTier].slots+Math.floor((S.fitness||0)/25)*5; // 健身增加負重
function backpackSlotsUsed(){
  let used=S.weapons.filter(id=>id!=='melee').length; // 近戰刀不佔格，其餘武器各 1 格
  for(const k of ITEM_KEYS) if(S.inv[k]>0) used+=Math.ceil(S.inv[k]/ITEM_DEFS[k].stack);
  return used;
}
const backpackFreeSlots=()=>Math.max(0,backpackCapacity()-backpackSlotsUsed());
function maxAddToBackpack(item){
  const stack=ITEM_DEFS[item]?.stack; if(!stack) return 0;
  if(backpackSlotsUsed()>=backpackCapacity()) return 0; // overflow kept, no adding until under limit
  const cur=S.inv[item]||0;
  const remainder=cur===0?0:(stack-(cur%stack))%stack;
  return remainder+backpackFreeSlots()*stack;
}
const canAddToBackpack=(item,n)=>maxAddToBackpack(item)>=n;
function vehicleStorageCapacity(kind){
  const mods=modsFor(S.vehicleSel[kind]);
  return (VEHICLE_STORAGE_SLOTS[kind]||0)+VEHICLE_STORAGE_BONUS[mods.storage||0];
}
function maxAddToVehicle(kind,key){
  const store=S.vehicleStorage[kind]||{};
  const free=Math.max(0,vehicleStorageCapacity(kind)-storageSlotsUsed(store));
  if(key.startsWith('weapon_')) return free;
  const stack=ITEM_DEFS[key]?.stack; if(!stack) return 0;
  const cur=store[key]||0;
  const remainder=cur===0?0:(stack-(cur%stack))%stack;
  return remainder+free*stack;
}
function nearestVehicleForStorage(){
  if(S.vehicle) return S.vehicle;
  let best=null,bd=10;
  for(const v of vehicles){ const d=dist2D(player.position,v.group.position);
    const lim=v.kind==='boat'?10:v.kind==='plane'?8:4.8;
    if(d<lim&&d<bd){ bd=d; best=v; } }
  return best;
}
function backpackFullHint(){
  const v=nearestVehicleForStorage();
  return v?`🎒 背包滿了！按 T 把東西搬到${v.name}上放（${vehicleStorageCapacity(v.kind)} 格）`
    :'🎒 背包滿了！走到機車／汽車／卡車旁按 T 搬上車，或按 C 在工作台升級大背包';
}
function addToBackpack(item,n){
  const added=Math.max(0,Math.min(n,maxAddToBackpack(item)));
  if(added>0) S.inv[item]+=added;
  return added;
}
function transferToVehicle(kind,key,requested){
  const store=S.vehicleStorage[kind]; if(!store) return 0;
  let available=0;
  if(key.startsWith('weapon_')){
    const id=key.slice(7);
    available=(id!=='bow'&&id!==S.weapon&&S.weapons.includes(id))?1:0;
  } else available=S.inv[key]||0;
  const moved=Math.max(0,Math.min(requested,available,maxAddToVehicle(kind,key)));
  if(moved<=0){
    toast(available<=0?'這個不能搬上車（使用中的武器先換下來）'
      :`🚙 車上空間滿了（${vehicleStorageCapacity(kind)} 格），卡車空間最大`);
    return 0;
  }
  if(key.startsWith('weapon_')) S.weapons=S.weapons.filter(w=>w!==key.slice(7));
  else S.inv[key]-=moved;
  store[key]=(store[key]||0)+moved;
  afterStorageChange(`🚙 已搬 ${moved} 個到車上`);
  return moved;
}
function transferFromVehicle(kind,key,requested){
  const store=S.vehicleStorage[kind]; if(!store) return 0;
  const available=store[key]||0;
  let room=0;
  if(key.startsWith('weapon_')){
    const id=key.slice(7);
    room=(!S.weapons.includes(id)&&backpackFreeSlots()>=1)?1:0;
    if(S.weapons.includes(id)){ toast('🎒 背包裡已經有這把武器了'); return 0; }
  } else room=maxAddToBackpack(key);
  const moved=Math.max(0,Math.min(requested,available,room));
  if(moved<=0){ toast(backpackFullHint()); return 0; }
  store[key]-=moved; if(store[key]<=0) delete store[key];
  if(key.startsWith('weapon_')) S.weapons.push(key.slice(7));
  else S.inv[key]+=moved;
  afterStorageChange(`🎒 已從車上拿回 ${moved} 個`);
  return moved;
}
function afterStorageChange(msg){
  if(msg) toast(msg,1800);
  beep(620,.1,'triangle',.06);
  refreshHUD(); backpackRender(); save(true);
  netSend({type:'storage',mode:'update',vehicleStorage:cleanVehicleStorage(S.vehicleStorage),
    text:`${S.name} 整理車上儲物 🚙`});
}
function bagEntries(){
  const entries=[];
  for(const k of ITEM_KEYS){
    let left=S.inv[k]||0;
    while(left>0){ const n=Math.min(left,ITEM_DEFS[k].stack);
      entries.push({source:'bag',kind:'item',id:k,count:n,total:S.inv[k],
        name:ITEM_DEFS[k].name,icon:ITEM_DEFS[k].icon,cat:ITEM_DEFS[k].cat});
      left-=n; }
  }
  for(const id of S.weapons) entries.push({source:'bag',kind:'weapon',id,count:1,total:1,
    name:WEAPONS[id].name,icon:WEAPONS[id].icon,cat:'武器',equipped:S.weapon===id});
  return entries;
}
function vehicleEntries(kind){
  const entries=[];
  for(const [key,total] of Object.entries(S.vehicleStorage[kind]||{})){
    if(key.startsWith('weapon_')){
      const id=key.slice(7);
      for(let i=0;i<total;i++) entries.push({source:'vehicle',kind:'weapon',id,count:1,total,
        name:WEAPONS[id].name,icon:WEAPONS[id].icon,cat:'武器'});
    } else {
      let left=total;
      while(left>0){ const n=Math.min(left,ITEM_DEFS[key].stack);
        entries.push({source:'vehicle',kind:'item',id:key,count:n,total,
          name:ITEM_DEFS[key].name,icon:ITEM_DEFS[key].icon,cat:ITEM_DEFS[key].cat});
        left-=n; }
    }
  }
  return entries;
}
function slotHtml(e,i){
  const sel=bagSelected&&bagSelected.source===e.source&&bagSelected.kind===e.kind&&bagSelected.id===e.id;
  return `<button class="bagSlot ${sel?'sel':''}" data-bag-source="${e.source}" data-bag-kind="${e.kind}" data-bag-id="${e.id}" title="${e.name}">
    ${e.equipped?'<span class="bagTag">使用中</span>':''}
    <span class="bagIcon">${e.icon}</span>${e.name}
    <span class="bagCount">${e.count>1?'×'+e.count:''}</span></button>`;
}
function backpackRender(){
  const panel=$('backpackPanel'); if(!panel||panel.classList.contains('hidden')) return;
  const used=backpackSlotsUsed(), cap=backpackCapacity();
  $('backpackCap').innerHTML=`<span>🎒 ${BACKPACK_TIERS[S.backpackTier].name} <b>${used} / ${cap} 格</b></span>
    <span>${used>cap?'⚠️ 超出上限：物品不會消失，搬上車或用掉後才能再拿':used>=cap?'⚠️ 滿了：靠近車輛按 T 搬上車':'材料自動堆疊，武器各佔 1 格'}</span>`;
  const fill=$('backpackCapFill');
  fill.style.width=Math.min(100,used/cap*100)+'%';
  fill.className=used>=cap?'full':'';
  const tabs=['全部','材料','食物','武器','衣服'];
  $('backpackTabs').innerHTML=tabs.map(t=>
    `<button class="bagTab ${bagTab===t?'sel':''}" data-bag-tab="${t}">${t}</button>`).join('');
  document.querySelectorAll('[data-bag-tab]').forEach(b=>b.onclick=()=>{
    bagTab=b.dataset.bagTab; backpackRender(); });
  let html='';
  if(bagTab==='衣服'){
    html=OUTFITS.map(o=>slotHtml({source:'bag',kind:'outfit',id:o.id,count:1,
      name:o.name,icon:o.icon,cat:o.cat,equipped:S.outfit===o.id})).join('');
  } else {
    const entries=bagEntries().filter(e=>bagTab==='全部'||e.cat===bagTab);
    html=entries.map(slotHtml).join('');
    if(bagTab==='全部'){
      const empty=Math.max(0,cap-used);
      html+=Array.from({length:empty},()=>'<div class="bagSlot empty"><span class="bagIcon">·</span>空格</div>').join('');
    } else if(!entries.length) html='<div class="storageHint">這類物品目前是空的，去收集看看吧。</div>';
  }
  $('backpackGrid').innerHTML=html;
  // vehicle storage section
  const v=nearestVehicleForStorage();
  const box=$('vehicleStorageBox');
  if(v){
    const vUsed=storageSlotsUsed(S.vehicleStorage[v.kind]);
    const vCap=vehicleStorageCapacity(v.kind);
    const entries=vehicleEntries(v.kind);
    box.innerHTML=`<h4>${v.icon} ${v.name}儲物空間</h4>
      <div id="vehicleCap"><b>${vUsed} / ${vCap} 格</b>（機車 40 ＜ 汽車 100 ＜ 卡車 240，改裝擴充另計）・同房間夥伴可共用</div>
      <div class="capBar"><div style="width:${Math.min(100,vUsed/vCap*100)}%" class="${vUsed>=vCap?'full':''}"></div></div>
      <div id="vehicleGrid">${entries.map(slotHtml).join('')
        +Array.from({length:Math.max(0,vCap-vUsed)},()=>'<div class="bagSlot empty"><span class="bagIcon">·</span>空格</div>').join('')}</div>`;
  } else {
    box.innerHTML=`<h4>🚙 車輛儲物</h4><div class="storageHint">背包滿了不用丟東西：走到機車（40 格）、汽車（100 格）或卡車（240 格）旁邊，再開背包就能把物品搬上車放。</div>`;
  }
  document.querySelectorAll('[data-bag-id]').forEach(b=>b.onclick=()=>{
    bagSelected={source:b.dataset.bagSource,kind:b.dataset.bagKind,id:b.dataset.bagId};
    backpackRender();
  });
  backpackDetailRender(v);
}
function backpackDetailRender(vehicle){
  const el=$('backpackDetail');
  if(!bagSelected){ el.innerHTML='點一個格子，可以使用、吃、裝備、丟棄，或搬到車上／從車上拿回。'; return; }
  const {source,kind,id}=bagSelected;
  const v=vehicle||nearestVehicleForStorage();
  let title='',desc='',actions='';
  if(kind==='item'){
    const d=ITEM_DEFS[id];
    const total=source==='bag'?(S.inv[id]||0):(v?(S.vehicleStorage[v.kind][id]||0):0);
    if(total<=0){ bagSelected=null; el.innerHTML='這個物品已經不在這裡了。'; return; }
    title=`${d.icon} ${d.name} × ${total}`;
    desc=d.desc+(d.food?'・可以吃':'')
      +(MATERIAL_SOURCES[id]?`・來源：${MATERIAL_SOURCES[id].how}`:'');
    if(MATERIAL_SOURCES[id]) actions+=`<button class="bagAction" data-bag-act="matHint">🧭 去哪採集／導航</button>`;
    if(source==='bag'&&d.food) actions+=`<button class="bagAction" data-bag-act="eat">🍽️ 吃掉 1 個</button>`;
    if(source==='bag'&&v) actions+=`
      <button class="bagAction" data-bag-act="toVehicle1">🚙 搬 1 上車</button>
      <button class="bagAction" data-bag-act="toVehicle10">搬 10 上車</button>
      <button class="bagAction" data-bag-act="toVehicleAll">全部搬上車</button>`;
    if(source==='vehicle'&&v) actions+=`
      <button class="bagAction" data-bag-act="fromVehicle1">🎒 拿 1 回背包</button>
      <button class="bagAction" data-bag-act="fromVehicle10">拿 10 回背包</button>
      <button class="bagAction" data-bag-act="fromVehicleAll">全部拿回</button>`;
    if(source==='bag') actions+=`
      <button class="bagAction danger" data-bag-act="discard1">丟棄 1</button>
      <button class="bagAction danger" data-bag-act="discardAll">全部丟棄</button>`;
  } else if(kind==='weapon'){
    const w=WEAPONS[id];
    title=`${w.icon} ${w.name}${source==='bag'&&S.weapon===id?'（使用中）':''}`;
    desc=`${w.desc}・威力 ${w.dmg}・射程 ${w.range}m${w.mag?`・彈匣 ${magOf(id)}/${w.mag}`:''}${w.ammo?'・使用子彈':''}`;
    if(source==='bag'){
      if(S.weapon!==id) actions+=`<button class="bagAction" data-bag-act="equipWeapon">裝備</button>`;
      if(v&&id!=='bow'&&id!=='melee'&&S.weapon!==id) actions+=`<button class="bagAction" data-bag-act="toVehicle1">🚙 放到車上</button>`;
      if(id!=='bow'&&id!=='melee'&&S.weapon!==id) actions+=`<button class="bagAction danger" data-bag-act="discardWeapon">丟棄武器</button>`;
    } else if(v) actions+=`<button class="bagAction" data-bag-act="fromVehicle1">🎒 拿回背包</button>`;
  } else if(kind==='outfit'){
    const o=outfitById(id);
    title=`${o.icon} ${o.name}（${o.cat}）${S.outfit===id?'・穿著中':''}`;
    desc='衣櫃收藏，不佔背包格子，隨時可以換上。';
    if(S.outfit!==id) actions+=`<button class="bagAction" data-bag-act="equipOutfit">👕 換上這套</button>`;
  }
  el.innerHTML=`<b>${title}</b><small>${desc}</small><div class="bagActions">${actions}</div>`;
  el.querySelectorAll('[data-bag-act]').forEach(b=>b.onclick=()=>{
    const act=b.dataset.bagAct;
    if(act==='matHint') showMaterialHint(id);
    else if(act==='eat') eatItem(id);
    else if(act==='equipWeapon') equipWeapon(id);
    else if(act==='equipOutfit'){
      S.outfit=id; applyOutfit(player,id); save(true);
      toast(`👕 換上${outfitById(id).icon} ${outfitById(id).name}`);
      netSend({type:'action',text:`${S.name} 換上${outfitById(id).name} ${outfitById(id).icon}`});
    }
    else if(act.startsWith('toVehicle')&&v){
      const n=act==='toVehicle1'?1:act==='toVehicle10'?10:999999;
      transferToVehicle(v.kind,kind==='weapon'?'weapon_'+id:id,n);
    }
    else if(act.startsWith('fromVehicle')&&v){
      const n=act==='fromVehicle1'?1:act==='fromVehicle10'?10:999999;
      transferFromVehicle(v.kind,kind==='weapon'?'weapon_'+id:id,n);
    }
    else if(act==='discard1'||act==='discardAll'){
      const n=act==='discard1'?1:S.inv[id];
      S.inv[id]-=n; toast(`🗑️ 丟棄 ${ITEM_DEFS[id].name} × ${n}`); save(true);
    }
    else if(act==='discardWeapon'){
      S.weapons=S.weapons.filter(w=>w!==id); bagSelected=null;
      toast(`🗑️ 丟棄 ${WEAPONS[id].name}`); save(true);
    }
    refreshHUD(); backpackRender();
  });
}
function openBackpack(){
  $('backpackPanel').classList.remove('hidden');
  backpackRender();
}
function toggleBackpack(){
  const p=$('backpackPanel');
  if(p.classList.contains('hidden')) openBackpack(); else p.classList.add('hidden');
}
function openVehicleStorage(){
  const v=nearestVehicleForStorage();
  openBackpack();
  if(v) toast(`${v.icon} ${v.name}儲物 ${storageSlotsUsed(S.vehicleStorage[v.kind])}/${vehicleStorageCapacity(v.kind)} 格：點背包物品搬上車，點車上物品拿回`);
  else toast('🚙 先走到機車、汽車或卡車旁邊，再按 T 搬東西上車',3400);
}
// ---------- 新手教學（短，6 步，可跳過） ----------
const TUTORIAL_STEPS=[
  {icon:'🛏️',title:'第一步：先蓋一張床',text:'先按 B 建造一張床放在家裡（材料一開始就夠）。以後受傷昏倒或出事，都會在自己的床上醒來；沒床只能在營火旁醒。'},
  {icon:'🧭',title:'移動和鏡頭',text:'電腦用 WASD 移動、拖曳畫面轉鏡頭；手機用左邊搖桿，拖曳右半畫面看四周。按 M 可以看大地圖。'},
  {icon:'🪓',title:'收集和互動',text:'靠近樹、石頭、廢鐵、湖邊或營火，按 E（手機按「互動」）就能砍樹、挖礦、釣魚和煮飯。'},
  {icon:'🎒',title:'背包和製作',text:'按 I 開大背包，東西會自動堆疊。按 C 開工作台，可以造槍、做子彈，也能便宜升級更大的背包。'},
  {icon:'🏠',title:'蓋自己的家',text:'按 B 進建造模式，選地板、牆壁、屋頂等建材，移到想要的位置放置。材料不夠就先去收集。'},
  {icon:'🚗',title:'開車兜風',text:'靠近機車、汽車或卡車按 E 上車，WASD 駕駛。按 V 切換第一／第三人稱，第一人稱有歐卡式駕駛艙。'},
  {icon:'🚙',title:'背包滿了搬上車',text:'背包滿了不用丟：走到車旁按 T，把東西搬到車上。機車 40 格起、汽車 100 格起、卡車 240 格起，夥伴也能共用。'},
  {icon:'🌱',title:'車庫和菜園',text:'家旁邊有停車區，按 P 選車和改裝；菜園按 E 種菜澆水收成。地圖上還會隨機出現補給箱，靠近按 E 撿。'},
  {icon:'🧭',title:'導航和儀表板',text:'按 M 開大地圖，點地圖或選地點就會導航，車內有大導航機和擬真儀表（時速、轉速、油量、故障燈）。故障燈亮按 U 維修，車庫和加油站修車很便宜。東邊碼頭有大遊艇，南邊機場有小飛機。'},
  {icon:'🧍',title:'照顧身體',text:'左上角有血條、飽食、口渴、廁所、清潔、精力和體力。按 O 看身體狀態：吃東西、喝水、去家裡浴室上廁所洗澡、健身角運動、睡覺補精力。'},
  {icon:'🩹',title:'受傷和野獸',text:'摔傷、車禍、野豬衝撞、狼和熊攻擊會流血、骨折或燒傷，走路變慢還會掉血。工作台便宜做繃帶、夾板、藥膏藥丸治療。野獸靠近會警告，別貼太近。'},
  {icon:'⚠️',title:'拋錨和死亡掉落',text:'車、遊艇、飛機久沒保養可能半路拋錨（故障燈和異音先警告）。飛機引擎故障就滑翔迫降，遊艇漏水快用維修包。真的出事會在床上醒來，背包掉在原地 1 小時，地圖有 🎒 標記可回去撿，夥伴也能幫你守／撿。'},
];
let tutorialIndex=0;
function tutorialRender(){
  const step=TUTORIAL_STEPS[tutorialIndex];
  $('tutorialStep').textContent=`🎓 新手教學 ${tutorialIndex+1} / ${TUTORIAL_STEPS.length}`;
  $('tutorialTitle').textContent=`${step.icon} ${step.title}`;
  $('tutorialText').textContent=step.text;
  $('tutorialNext').textContent=tutorialIndex===TUTORIAL_STEPS.length-1?'開始玩 ▶':'下一步 ▶';
}
function startTutorial(){
  tutorialIndex=0;
  $('tutorialPanel').classList.remove('hidden');
  tutorialRender();
}
function finishTutorial(skipped=false){
  $('tutorialPanel').classList.add('hidden');
  S.tutorialDone=true; save(true);
  toast(skipped?'🎓 已跳過教學，之後在「？」說明裡可以重看':'🎓 教學完成，開始過日子吧！');
}
$('tutorialNext').onclick=()=>{
  if(tutorialIndex>=TUTORIAL_STEPS.length-1) finishTutorial(false);
  else { tutorialIndex++; tutorialRender(); }
};
$('tutorialSkip').onclick=()=>finishTutorial(true);
// ---------- 工作台造槍 ----------
function equipWeapon(id,announce=true){
  if(!WEAPONS[id]||!S.weapons.includes(id)) return;
  if(id==='pistol') S.weaponSlots.secondary=id;
  else if(id!=='melee') S.weaponSlots.primary=id;
  S.weapon=id; reloadTimer=0; setHeldWeapon(player,id); refreshHUD(); save();
  if(announce) toast(`${WEAPONS[id].icon} 換上${WEAPONS[id].name}`,1200);
}
function cycleWeapon(){
  const owned=WEAPON_ORDER.filter(w=>S.weapons.includes(w));
  const next=owned[(owned.indexOf(S.weapon)+1)%owned.length];
  equipWeapon(next);
}
function backpackUpgradeHtml(){
  const next=BACKPACK_TIERS[S.backpackTier+1];
  if(!next) return `<div class="craftRow"><div>🎒 <b>${BACKPACK_TIERS[S.backpackTier].name}</b>
    <small>已經是最大背包，共 ${backpackCapacity()} 格</small></div>
    <button class="craftBtn owned" disabled>已最大</button></div>`;
  return `<div class="craftRow"><div>🎒 <b>升級${next.name}</b>
    <small>背包 ${backpackCapacity()} 格 → ${next.slots} 格，材料便宜</small>
    <small>材料：${costText(next.cost)}</small></div>
    <button class="craftBtn" id="craftBackpack" ${canAfford(next.cost)?'':'disabled'}>製作升級</button></div>`;
}
function craftRender(){
  const rows=WEAPON_ORDER.filter(id=>WEAPONS[id].cost).map(id=>{
    const w=WEAPONS[id], owned=S.weapons.includes(id);
    return `<div class="craftRow"><div>${w.icon} <b>${w.name}</b>${owned?'（已有）':''}
      <small>${w.desc}・威力 ${w.dmg}・射程 ${w.range}m${w.mag?`・彈匣 ${w.mag} 發`:''}${w.ammo?'・用子彈':''}</small>
      <small>材料：${costText(w.cost)}</small></div>
      ${owned
        ? `<button class="craftBtn owned" data-equip="${id}">${S.weapon===id?'使用中':'裝備'}</button>`
        : `<button class="craftBtn" data-craft="${id}" ${canAfford(w.cost)&&backpackFreeSlots()>=1?'':'disabled'}>製作</button>`}
      </div>`;
  }).join('');
  $('craftList').innerHTML=rows+`<div class="craftRow"><div>${AMMO_RECIPE.icon} <b>${AMMO_RECIPE.name}</b>
    <small>${AMMO_RECIPE.desc}・目前子彈 ${S.inv.ammo} 發</small>
    <small>材料：${costText(AMMO_RECIPE.cost)}</small></div>
    <button class="craftBtn" id="craftAmmo" ${canAfford(AMMO_RECIPE.cost)&&canAddToBackpack('ammo',AMMO_RECIPE.gain)?'':'disabled'}>製作</button></div>`
    +[['bandage','🩹 繃帶',{wood:1,berry:1},'止血，治療流血'],
       ['splint','🦴 夾板',{wood:2},'固定骨折，恢復走路'],
       ['medicine','💊 藥膏藥丸',{berry:2},'治燒傷、回血']]
      .map(([id,name,cost,desc])=>`<div class="craftRow"><div>${name}
        <small>${desc}・目前 ${S.inv[id]} 個・材料：${costText(cost)}</small></div>
        <button class="craftBtn" data-med="${id}" ${canAfford(cost)&&canAddToBackpack(id,1)?'':'disabled'}>製作</button></div>`).join('')
    +backpackUpgradeHtml()
    +`<p class="panelNote">🎒 背包 ${backpackSlotsUsed()}/${backpackCapacity()} 格・目前材料：🪵 ${S.inv.wood}　🪨 ${S.inv.stone}　🔩 ${S.inv.iron}（挖石頭、撿小鎮廢鐵都拿得到鐵料）</p>`;
  document.querySelectorAll('[data-craft]').forEach(b=>b.onclick=()=>{
    const id=b.dataset.craft,w=WEAPONS[id];
    if(S.weapons.includes(id)||!canAfford(w.cost)) return;
    if(backpackFreeSlots()<1){ toast(backpackFullHint()); return; }
    payCost(w.cost); S.weapons.push(id); equipWeapon(id,false);
    beep(880,.2,'triangle',.09);     toast(`🔫 做好了 ${w.icon} ${w.name}！按 F／開火鍵射擊、1/2/3 切換武器槽、R 換彈`);
    netSend({type:'action',text:`${S.name} 造了一把${w.name} ${w.icon}`});
    refreshHUD(); craftRender(); save(true);
  });
  document.querySelectorAll('[data-equip]').forEach(b=>b.onclick=()=>{ equipWeapon(b.dataset.equip); craftRender(); });
  $('craftAmmo').onclick=()=>{
    if(!canAfford(AMMO_RECIPE.cost)) return;
    if(!canAddToBackpack('ammo',AMMO_RECIPE.gain)){ toast(backpackFullHint()); return; }
    payCost(AMMO_RECIPE.cost); S.inv.ammo+=AMMO_RECIPE.gain;
    beep(760,.14,'triangle',.08); toast(`🧨 子彈 +${AMMO_RECIPE.gain}（共 ${S.inv.ammo} 發）`);
    refreshHUD(); craftRender(); save();
  };
  document.querySelectorAll('[data-med]').forEach(b=>b.onclick=()=>{
    const costs={bandage:{wood:1,berry:1},splint:{wood:2},medicine:{berry:2}};
    const id=b.dataset.med;
    if(!canAfford(costs[id])||!canAddToBackpack(id,1)) return;
    payCost(costs[id]); S.inv[id]++;
    beep(820,.15,'triangle',.08);
    toast(`🩹 做好了 ${ITEM_DEFS[id].name}（共 ${S.inv[id]} 個），按 O 治療傷勢`);
    refreshHUD(); craftRender(); save();
  });
  const bpBtn=$('craftBackpack');
  if(bpBtn) bpBtn.onclick=()=>{
    const next=BACKPACK_TIERS[S.backpackTier+1];
    if(!next||!canAfford(next.cost)) return;
    payCost(next.cost); S.backpackTier++;
    beep(880,.2,'triangle',.09);
    toast(`🎒 升級成${next.name}！背包變成 ${next.slots} 格`);
    netSend({type:'action',text:`${S.name} 升級了${next.name} 🎒`});
    refreshHUD(); craftRender(); save(true);
  };
}
function openCraft(){ craftRender(); $('craftPanel').classList.remove('hidden'); }
// ---------- 衣櫃 ----------
function wardrobeRender(){
  const cats=['西式','中式','休閒'];
  $('outfitList').innerHTML=cats.map(cat=>
    `<div class="outfitCat">${cat==='西式'?'🎩':cat==='中式'?'🏮':'👕'} ${cat}</div>
     <div class="outfitGrid">${OUTFITS.filter(o=>o.cat===cat).map(o=>
       `<button class="outfitBtn ${S.outfit===o.id?'sel':''}" data-outfit="${o.id}">
          <span class="sw" style="background:linear-gradient(90deg,#${o.shirt.toString(16).padStart(6,'0')} 55%,#${o.accent.toString(16).padStart(6,'0')})"></span>
          ${o.icon} ${o.name}</button>`).join('')}</div>`).join('');
  document.querySelectorAll('[data-outfit]').forEach(b=>b.onclick=()=>{
    S.outfit=b.dataset.outfit; applyOutfit(player,S.outfit);
    beep(700,.12,'triangle',.07);
    toast(`👕 換上${outfitById(S.outfit).icon} ${outfitById(S.outfit).name}`);
    netSend({type:'action',text:`${S.name} 換上${outfitById(S.outfit).name} ${outfitById(S.outfit).icon}`});
    wardrobeRender(); save(true);
  });
}
function openWardrobe(){ wardrobeRender(); $('wardrobePanel').classList.remove('hidden'); }
// ---------- 車庫：選車 + 改裝 ----------
let garageKind='car';
function garageRender(){
  const kind=garageKind, sel=S.vehicleSel[kind], mods=modsFor(sel);
  $('garageTabs').innerHTML=[['car','🚗 汽車'],['moto','🏍️ 機車'],['truck','🚛 卡車'],['boat','🛥️ 遊艇'],['plane','🛩️ 飛機']]
    .map(([k,label])=>`<button class="bagTab ${kind===k?'sel':''}" data-garage-kind="${k}">${label}</button>`).join('');
  document.querySelectorAll('[data-garage-kind]').forEach(b=>b.onclick=()=>{ garageKind=b.dataset.garageKind; garageRender(); });
  $('vehicleList').innerHTML=VEHICLE_MODELS[kind].map(m=>{
    const owned=S.ownedVehicles.includes(m.id), active=sel===m.id;
    const paint=modsFor(m.id).paint??m.color;
    return `<div class="craftRow"><div>
      <span class="paintSwatch" style="background:#${paint.toString(16).padStart(6,'0')}"></span>
      ${m.icon} <b>${m.name}</b>${active?'（使用中）':owned?'（已擁有）':''}
      <small>${m.desc}${m.speed?'・速度更快':''}</small>
      ${!owned?`<small>解鎖材料：${costText(m.cost||{})}（很便宜）</small>`:''}</div>
      ${active?`<button class="craftBtn owned" data-spawn-vehicle="${kind}">${kind==='boat'?'停到碼頭':kind==='plane'?'停到機棚':'停到停車區'}</button>`
        :owned?`<button class="craftBtn" data-select-vehicle="${m.id}">選這台</button>`
        :`<button class="craftBtn" data-unlock-vehicle="${m.id}" ${canAfford(m.cost||{})?'':'disabled'}>解鎖</button>`}
      </div>`;
  }).join('');
  document.querySelectorAll('[data-select-vehicle]').forEach(b=>b.onclick=()=>{
    S.vehicleSel[kind]=b.dataset.selectVehicle;
    const v=vehicles.find(x=>x.kind===kind);
    rebuildVehicle(v); if(S.vehicle!==v) spawnVehicleAtParking(v);
    const m=vehicleModel(kind,b.dataset.selectVehicle);
    toast(`${m.icon} 換成${m.name}，已停在${kind==='boat'?'海灣碼頭':kind==='plane'?'小機場機棚':'家園停車區'}`);
    netSend({type:'action',text:`${S.name} 換了${m.name} ${m.icon}`});
    beep(760,.15,'triangle',.08); refreshHUD(); garageRender(); save(true);
  });
  document.querySelectorAll('[data-unlock-vehicle]').forEach(b=>b.onclick=()=>{
    const m=vehicleModel(kind,b.dataset.unlockVehicle);
    if(!canAfford(m.cost||{})) return;
    payCost(m.cost||{}); S.ownedVehicles.push(m.id); S.vehicleSel[kind]=m.id;
    const v=vehicles.find(x=>x.kind===kind); rebuildVehicle(v); spawnVehicleAtParking(v);
    toast(`🎉 解鎖${m.icon} ${m.name}！已停到${kind==='boat'?'碼頭':kind==='plane'?'機棚':'停車區'}`);
    netSend({type:'action',text:`${S.name} 解鎖了${m.name} ${m.icon}`});
    beep(980,.22,'triangle',.09); refreshHUD(); garageRender(); save(true);
  });
  document.querySelectorAll('[data-spawn-vehicle]').forEach(b=>b.onclick=()=>{
    const v=vehicles.find(x=>x.kind===kind);
    if(S.vehicle===v){ toast('你正在開這台，先下車再停回停車區'); return; }
    spawnVehicleAtParking(v); toast(`${v.icon} ${v.name} 已停回停車區`); save(true);
  });
  // paint + mods for selected model
  const curPaint=mods.paint??vehicleModel(kind,sel).color;
  $('paintList').innerHTML=PAINTS.map(c=>
    `<button class="paintBtn ${curPaint===c?'sel':''}" data-paint="${c}"
      style="background:#${c.toString(16).padStart(6,'0')}" title="烤漆（木材×2）"></button>`).join('')
    +`<span class="panelNote">點顏色換烤漆（木材 ×2）</span>`;
  document.querySelectorAll('[data-paint]').forEach(b=>b.onclick=()=>{
    const c=+b.dataset.paint;
    if(c===curPaint) return;
    if(S.inv.wood<2){ toast('🪵 烤漆需要木材 ×2，砍樹就有'); return; }
    S.inv.wood-=2;
    S.vehicleMods[sel]={...modsFor(sel),paint:c};
    rebuildVehicle(vehicles.find(x=>x.kind===kind));
    toast('🎨 烤漆完成，夥伴也看得到新顏色');
    netSend({type:'action',text:`${S.name} 把${vehicleModel(kind,sel).name}烤了新漆 🎨`});
    beep(820,.15,'triangle',.08); refreshHUD(); garageRender(); save(true);
  });
  $('modList').innerHTML=MOD_DEFS.map(d=>{
    const val=mods[d.id];
    const maxed=d.type==='level'&&val>=d.max;
    const owned=d.type==='toggle'&&val;
    return `<div class="craftRow"><div>${d.icon} <b>${d.name}</b>
      ${d.type==='level'?` Lv.${val}/${d.max}`:owned?'（已安裝）':''}
      <small>${d.desc}</small>
      ${!maxed&&!owned?`<small>材料：${costText(d.cost)}（便宜）</small>`:''}</div>
      ${owned?`<button class="craftBtn owned" data-mod-off="${d.id}">拆下</button>`
        :maxed?`<button class="craftBtn owned" disabled>已滿級</button>`
        :`<button class="craftBtn" data-mod="${d.id}" ${canAfford(d.cost)?'':'disabled'}>${d.type==='level'?'升級':'安裝'}</button>`}
      </div>`;
  }).join('')
    +`<p class="panelNote">目前材料：🪵 ${S.inv.wood}　🪨 ${S.inv.stone}　🔩 ${S.inv.iron}　⚙️ ${S.inv.part}　🧶 ${S.inv.hide}
      ・${vehicleModel(kind,sel).name}儲物 ${vehicleStorageCapacity(kind)} 格</p>`;
  document.querySelectorAll('[data-mod]').forEach(b=>b.onclick=()=>{
    const d=MOD_DEFS.find(x=>x.id===b.dataset.mod);
    if(!canAfford(d.cost)) return;
    payCost(d.cost);
    const m={...modsFor(sel)};
    if(d.type==='level') m[d.id]=Math.min(d.max,(m[d.id]||0)+1); else m[d.id]=true;
    S.vehicleMods[sel]=m;
    rebuildVehicle(vehicles.find(x=>x.kind===kind));
    toast(`🔧 ${d.icon} ${d.name} ${d.type==='level'?'Lv.'+m[d.id]:'安裝完成'}！`);
    netSend({type:'action',text:`${S.name} 改裝了${vehicleModel(kind,sel).name}：${d.name} 🔧`});
    beep(920,.18,'triangle',.09); refreshHUD(); garageRender(); save(true);
  });
  document.querySelectorAll('[data-mod-off]').forEach(b=>b.onclick=()=>{
    const m={...modsFor(sel)}; m[b.dataset.modOff]=false; S.vehicleMods[sel]=m;
    rebuildVehicle(vehicles.find(x=>x.kind===kind));
    toast('🔧 已拆下（之後可免費再裝回？材料要再付一次喔）');
    garageRender(); save(true);
  });
}
function openGarage(){
  if(S.vehicle) garageKind=S.vehicle.kind;
  garageRender(); $('garagePanel').classList.remove('hidden');
}
// ---------- 菜園 ----------
function gardenRender(){
  const nowH=S.day*24+S.time;
  $('gardenList').innerHTML=S.garden.plots.map((plot,i)=>{
    const unlocked=i<gardenPlotCount();
    if(!unlocked) return `<div class="craftRow"><div>🔒 <b>菜畦 ${i+1}</b><small>尚未開墾，擴建菜園後解鎖</small></div></div>`;
    if(!plot.crop){
      const btns=Object.entries(CROPS).map(([id,c])=>
        `<button class="bagAction" data-plant="${i}:${id}" ${S.inv.seed<1?'disabled':''}>${c.icon} ${c.name}</button>`).join('');
      return `<div class="craftRow"><div>🌱 <b>菜畦 ${i+1}（空）</b>
        <small>種子 ×${S.inv.seed}，選一種種下（用 1 顆種子）</small>
        <div class="bagActions">${btns}</div></div></div>`;
    }
    const c=CROPS[plot.crop], stage=cropStage(plot);
    const growH=c.hours*(plot.watered?.72:1);
    const left=Math.max(0,growH-(nowH-plot.plantedAt));
    const stageText=['剛發芽','成長中','快成熟了','可以收成！'][stage];
    return `<div class="craftRow"><div>${c.icon} <b>菜畦 ${i+1}・${c.name}</b>
      <small>${stageText}${stage<3?`・約再 ${left.toFixed(1)} 小時（遊戲時間）`:''}${plot.watered?'・已澆水💧':''}</small></div>
      <div>${stage<3&&!plot.watered?`<button class="craftBtn" data-water="${i}">💧 澆水加速</button>`:''}
      ${stage===3?`<button class="craftBtn" data-harvest="${i}">🧺 收成</button>`:''}</div></div>`;
  }).join('')
    +`<div class="craftRow"><div>🚧 <b>菜園圍欄</b><small>${S.garden.fence?'已圍好，菜園整整齊齊':'木材 ×8 圍一圈圍欄，好看又防動物'}</small></div>
      ${S.garden.fence?'<button class="craftBtn owned" disabled>已建造</button>'
        :`<button class="craftBtn" id="buildFence" ${S.inv.wood>=8?'':'disabled'}>建造圍欄</button>`}</div>`
    +`<div class="craftRow"><div>🌱 <b>擴建菜畦</b><small>目前 ${gardenPlotCount()} 塊${S.garden.expanded>=4?'（已最大 12 塊）':'，木材 ×6＋石頭 ×2 多開 1 塊'}</small></div>
      ${S.garden.expanded>=4?'<button class="craftBtn owned" disabled>已最大</button>'
        :`<button class="craftBtn" id="expandGarden" ${S.inv.wood>=6&&S.inv.stone>=2?'':'disabled'}>開墾新菜畦</button>`}</div>`
    +`<div class="craftRow"><div>🌱 <b>買種子 ×5</b><small>木材 ×2 換 5 顆種子（目前 ${S.inv.seed} 顆）・收成和撿箱子也會掉種子</small></div>
      <button class="craftBtn" id="buySeeds" ${S.inv.wood>=2?'':'disabled'}>換種子</button></div>`
    +`<p class="panelNote">蔬菜可直接吃，也能去營火煮蔬菜湯、烤玉米、南瓜燉肉。澆水後長得快約三成。</p>`;
  document.querySelectorAll('[data-plant]').forEach(b=>b.onclick=()=>{
    const [i,crop]=b.dataset.plant.split(':');
    if(S.inv.seed<1||S.garden.plots[+i].crop) return;
    S.inv.seed--;
    S.garden.plots[+i]={crop,plantedAt:S.day*24+S.time,watered:false};
    toast(`🌱 種下${CROPS[crop].icon} ${CROPS[crop].name}，記得澆水`);
    beep(700,.14,'triangle',.08); gardenSync(); refreshHUD(); gardenRender();
  });
  document.querySelectorAll('[data-water]').forEach(b=>b.onclick=()=>{
    S.garden.plots[+b.dataset.water].watered=true;
    toast('💧 澆好水了，蔬菜長得更快');
    beep(560,.16,'sine',.07); gardenSync(); gardenRender();
  });
  document.querySelectorAll('[data-harvest]').forEach(b=>b.onclick=()=>{
    const i=+b.dataset.harvest, plot=S.garden.plots[i];
    if(!plot.crop||cropStage(plot)<3) return;
    const c=CROPS[plot.crop];
    const added=addToBackpack(plot.crop,c.yield);
    if(added<=0){ toast(backpackFullHint()); return; }
    if(Math.random()<.7) addToBackpack('seed',1);
    S.garden.plots[i]={crop:null,plantedAt:0,watered:false};
    toast(`🧺 收成${c.icon} ${c.name} ×${added}！去營火煮好吃的`);
    netSend({type:'action',text:`${S.name} 在菜園收成${c.name} ${c.icon}`});
    beep(980,.2,'triangle',.09); gardenSync(); refreshHUD(); gardenRender();
  });
  const fenceBtn=$('buildFence');
  if(fenceBtn) fenceBtn.onclick=()=>{
    if(S.inv.wood<8) return; S.inv.wood-=8; S.garden.fence=true;
    toast('🚧 菜園圍欄蓋好了'); beep(760,.16,'triangle',.08);
    gardenSync(); refreshHUD(); gardenRender();
  };
  const expandBtn=$('expandGarden');
  if(expandBtn) expandBtn.onclick=()=>{
    if(S.inv.wood<6||S.inv.stone<2) return;
    S.inv.wood-=6; S.inv.stone-=2; S.garden.expanded++;
    toast(`🌱 開墾新菜畦！現在共 ${gardenPlotCount()} 塊`);
    beep(860,.16,'triangle',.08); gardenSync(); refreshHUD(); gardenRender();
  };
  const seedBtn=$('buySeeds');
  if(seedBtn) seedBtn.onclick=()=>{
    if(S.inv.wood<2) return;
    if(!canAddToBackpack('seed',5)){ toast(backpackFullHint()); return; }
    S.inv.wood-=2; S.inv.seed+=5;
    toast(`🌱 種子 +5（共 ${S.inv.seed} 顆）`); refreshHUD(); gardenRender(); save(true);
  };
}
function openGarden(){ refreshGardenVisuals(); gardenRender(); $('gardenPanel').classList.remove('hidden'); }
// ---------- 地圖隨機撿拾（補給箱） ----------
const loots=[];
const claimedLootIds=new Set();
let lootSeq=0;
const LOOT_TABLES=[
  {id:'crate',name:'補給箱',icon:'📦',color:0xb98a58,weight:34,
   roll:()=>({wood:6+Math.random()*8|0,stone:3+Math.random()*5|0,iron:2+Math.random()*4|0})},
  {id:'supply',name:'食物補給',icon:'🥫',color:0x3e7d5a,weight:24,
   roll:()=>({berry:2+Math.random()*3|0,grilledFish:1,seed:2+Math.random()*3|0})},
  {id:'ammo',name:'彈藥箱',icon:'🧨',color:0x4a5568,weight:18,
   roll:()=>({ammo:24+Math.random()*25|0,iron:2+Math.random()*3|0})},
  {id:'parts',name:'改裝零件箱',icon:'⚙️',color:0xd97706,weight:16,
   roll:()=>({part:2+Math.random()*4|0,iron:3+Math.random()*4|0})},
  {id:'rare',name:'稀有寶箱',icon:'🎁',color:0x8e2a5c,weight:8,
   roll:()=>({part:5+Math.random()*5|0,hide:2,seed:4,ammo:36})},
];
function rollLootTable(){
  const total=LOOT_TABLES.reduce((a,t)=>a+t.weight,0);
  let r=Math.random()*total;
  for(const t of LOOT_TABLES){ r-=t.weight; if(r<=0) return t; }
  return LOOT_TABLES[0];
}
function lootSpawnPos(){
  for(let t=0;t<50;t++){
    const zone=ZONES[Math.random()*ZONES.length|0];
    const [x,z]=scatterPos(zone.x,zone.z,zone.r*.85);
    if(Math.hypot(x,z)<WORLD_R-10
      &&Math.hypot(x-LAKE.x,z-LAKE.z)>LAKE.r+4
      &&Math.hypot(x-POND.x,z-POND.z)>POND.r+4
      &&Math.hypot(x-PARKING_POS.x,z-PARKING_POS.z)>9
      &&Math.hypot(x-GARDEN_POS.x,z-GARDEN_POS.z)>9) return [x,z];
  }
  return [60,-40];
}
function spawnLoot(x,z){
  const table=rollLootTable();
  const [lx,lz]=(x===undefined)?lootSpawnPos():[x,z];
  const g=new THREE.Group();
  const mat=new THREE.MeshStandardMaterial({color:table.color,roughness:.65});
  g.add(box(1.05,.72,.8,mat,0,.42,0));
  g.add(box(1.14,.16,.88,M.woodDark,0,.84,0));
  g.add(box(.16,.78,.84,M.woodDark,0,.44,0));
  g.add(box(.3,.24,.08,new THREE.MeshStandardMaterial({color:0xd9a441,metalness:.75,roughness:.3}),0,.62,.44));
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(.32,.55,7,12,1,true),
    new THREE.MeshBasicMaterial({color:table.id==='rare'?0xff8fab:0xffe9a8,transparent:true,opacity:.16,side:THREE.DoubleSide,depthWrite:false}));
  beam.position.y=3.8; g.add(beam);
  const label=nameSprite(`${table.icon} ${table.name}`,'#ffe9b8');
  label.position.y=1.75; label.scale.set(2.1,.52,1); g.add(label);
  g.position.set(lx,groundH(lx,lz),lz); g.rotation.y=rand(0,6.28);
  scene.add(g);
  const loot={id:`loot-${Date.now().toString(36)}-${lootSeq++}-${Math.random().toString(36).slice(2,7)}`,
    table:table.id,name:table.name,icon:table.icon,contents:table.roll(),group:g,beam,phase:rand(0,6.28)};
  loots.push(loot);
  return loot;
}
for(let i=0;i<52;i++) spawnLoot();
function nearestLoot(){
  let best=null,bd=3.4;
  for(const loot of loots){
    const d=dist2D(player.position,loot.group.position);
    if(d<bd){ bd=d; best=loot; }
  }
  return best;
}
function removeLoot(loot,respawn=true){
  const i=loots.indexOf(loot); if(i>=0) loots.splice(i,1);
  scene.remove(loot.group);
  if(respawn) setTimeout(()=>spawnLoot(),rand(150000,330000)); // 2.5–5.5 分鐘後別處刷新
}
function pickupLoot(loot){
  let took=[],left=false;
  for(const [item,n] of Object.entries(loot.contents)){
    if(n<=0) continue;
    const added=addToBackpack(item,n);
    if(added>0) took.push(`${ITEM_DEFS[item].icon}${ITEM_DEFS[item].name}×${added}`);
    loot.contents[item]-=added;
    if(loot.contents[item]>0) left=true;
  }
  if(!took.length){ toast(backpackFullHint(),4200); return; }
  beep(1020,.2,'triangle',.09);
  toast(`🎁 撿到${loot.name}：${took.join('、')}${left?'（背包滿了，剩下的還在箱子裡）':''}`,4200);
  refreshHUD(); save(true);
  if(!left){
    claimedLootIds.add(loot.id);
    netSend({type:'loot',lootId:loot.id,text:`${S.name} 撿了${loot.name} ${loot.icon}`});
    removeLoot(loot);
  }
}
const RECIPES=[
  {id:'grilledFish',name:'🍽️ 香烤湖魚',need:{fish:1},desc:'飽食 +45'},
  {id:'stew',name:'🍲 野味燉肉',need:{meat:1,berry:1},desc:'飽食 +70、生命 +15'},
  {id:'grilledFish',name:'🍢 烤肉串',need:{meat:1},desc:'飽食 +50（成品計入烤魚欄）'},
  {id:'vegSoup',name:'🥣 蔬菜湯',need:{tomato:1,cabbage:1},desc:'飽食 +65、生命 +18（菜園蔬菜）'},
  {id:'grilledCorn',name:'🍢 烤玉米',need:{corn:1},desc:'飽食 +55（菜園玉米）'},
  {id:'pumpkinStew',name:'🍛 南瓜燉肉',need:{pumpkin:1,meat:1},desc:'飽食 +85、生命 +25（菜園南瓜）'},
];
function cookRender(){
  $('recipes').innerHTML=RECIPES.map((r,i)=>
    `<div class="recipe"><div>${r.name}<small>需要 ${costText(r.need)}・${r.desc}</small></div>
     <button class="cookBtn" data-cook="${i}" ${canAfford(r.need)?'':'disabled'}>烹飪</button></div>`).join('');
  document.querySelectorAll('[data-cook]').forEach(b=>b.onclick=()=>{
    const r=RECIPES[+b.dataset.cook]; if(!canAfford(r.need)) return;
    // Ingredients leave the bag first, so check the dish fits afterwards.
    const before={...S.inv}; payCost(r.need);
    if(!canAddToBackpack(r.id,1)){ S.inv=before; toast(backpackFullHint()); return; }
    S.inv[r.id]++; beep(880,.15,'triangle',.08);
    toast(`🔥 做好了 ${r.name}！按 Q 吃掉`); refreshHUD(); cookRender(); save();
    netSend({type:'action',text:`${S.name} 煮了${r.name}`});
  });
}
// ---- 1.9.1 panel close system: X on every panel, tap-outside, Esc/back.
// No panel/menu can trap the player.
const PANEL_IDS=[...document.querySelectorAll('.panel')].map(el=>el.id)
  .concat(['layoutEditor','menuDrawer','tutorialPanel']);
function closePanel(id){
  const el=$(id); if(!el||el.classList.contains('hidden')) return false;
  if(id==='fishPanel') S.fishing=false;
  if(id==='layoutEditor'){ closeLayoutEditor(true); return true; }
  if(id==='tutorialPanel'){ finishTutorial(true); return true; }
  el.classList.add('hidden');
  syncPanelChrome();
  return true;
}
function openPanels(){ return PANEL_IDS.filter(id=>!$(id).classList.contains('hidden')); }
function syncPanelChrome(){
  const open=openPanels();
  $('hud').classList.toggle('panelOpen',open.length>0);
  $('hud').classList.toggle('mapOpen',open.includes('mapPanel'));
}
function closeTopPanel(){
  const open=openPanels();
  if(open.length) return closePanel(open[open.length-1]);
  if(S.buildMode){ toggleBuild(false); return true; }
  if($('hud').classList.contains('showMore')){
    $('hud').classList.remove('showMore'); $('btnMore').classList.remove('on'); return true; }
  return false;
}
for(const id of PANEL_IDS){
  const el=$(id); if(!el||el.querySelector('.panelCloseX')) continue;
  const x=document.createElement('button');
  x.className='panelCloseX'; x.textContent='✕';
  x.setAttribute('aria-label','關閉'); x.title='關閉（Esc）';
  x.onclick=e=>{ e.stopPropagation(); closePanel(id); };
  el.prepend(x);
}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>closePanel(b.dataset.close));
new MutationObserver(syncPanelChrome).observe($('hud'),
  {attributes:true,attributeFilter:['class'],subtree:true});
// tap outside a panel (on the dimmed HUD backdrop / 3D view) closes it
$('hud').addEventListener('pointerdown',e=>{
  if(e.target===$('hud')&&openPanels().length) closeTopPanel();
});
renderer.domElement.addEventListener('pointerdown',()=>{
  if(openPanels().length&&!S.buildMode) closeTopPanel();
},true);
// Android/browser back closes the top panel instead of leaving the game
let backArmed=false;
function armBackGuard(){
  if(backArmed||!S.started) return; backArmed=true;
  try{ history.pushState({dawnPanelGuard:1},''); }catch(err){}
}
addEventListener('popstate',()=>{
  backArmed=false;
  if(closeTopPanel()) armBackGuard();
});
document.addEventListener('pointerdown',armBackGuard,true);

// ---------- input ----------
const keys={}; let camYaw=.6, camPitch=.34, camDist=10.5;
addEventListener('keydown',e=>{
  if(!S.started) return;
  const k=e.key.toLowerCase(); keys[k]=true;
  if(k==='escape'){ if(closeTopPanel()){ e.preventDefault(); return; } }
  if(layoutEditing){ if(k==='escape') closeLayoutEditor(true);
    if(['arrowup','arrowdown',' '].includes(k)) e.preventDefault(); return; }
  if(k==='control'&&!e.repeat&&!S.vehicle){ toggleCrouch(); e.preventDefault(); }
  if(k===' '&&!e.repeat){ jump(); e.preventDefault(); }
  if(k==='e') interact();
  if(k==='enter'&&S.vehicle) toggleEngine();
  if(k==='y'&&S.vehicle){ S.seatbelt=!S.seatbelt;
    toast(S.seatbelt?'💺 安全帶繫好了':'💺 安全帶解開'); beep(760,.1,'triangle',.06); }
  if(k==='o') $('bodyPanel').classList.contains('hidden')?openBody():$('bodyPanel').classList.add('hidden');
  if(k==='4') drinkWater();
  if(k==='u') $('repairPanel').classList.contains('hidden')?openRepair():$('repairPanel').classList.add('hidden');
  if(k==='f'&&S.vehicle?.kind==='plane'){
    S.vehicle.flaps=[0,15,30][([0,15,30].indexOf(S.vehicle.flaps||0)+1)%3];
    toast(`🛩️ 襟翼 ${S.vehicle.flaps}°${S.vehicle.flaps?'（起降更穩、速度上限降低）':''}`);
  }
  else if(k==='f'&&S.vehicle?.kind==='boat'&&Math.abs(S.vehicle.speed)<1.2) startFishing();
  else if(k==='f') S.vehicle?horn():shoot();
  if(k==='q') eat();
  if(k==='b') toggleBuild();
  if(k==='r'&&S.buildMode) S.buildRot+=Math.PI/4;
  else if(k==='r'&&!e.repeat) startReload();
  if(!S.buildMode&&!e.repeat&&['1','2','3'].includes(k)) equipSlot(+k);
  if(k==='7') cycleWeapon();
  if(k==='i'||k==='tab'){ toggleBackpack(); e.preventDefault(); }
  if(k==='t') openVehicleStorage();
  if(k==='m') toggleMap();
  if(k==='c') $('craftPanel').classList.contains('hidden')?openCraft():$('craftPanel').classList.add('hidden');
  if(k==='p') $('garagePanel').classList.contains('hidden')?openGarage():$('garagePanel').classList.add('hidden');
  if(k==='j') $('gardenPanel').classList.contains('hidden')?openGarden():$('gardenPanel').classList.add('hidden');
  if(k==='g'&&S.vehicle?.kind==='plane'){
    if((S.vehicle.alt||0)<3&&!S.vehicle.gearDown){ toast('🛬 太低了，起落架保持放下'); }
    else { S.vehicle.gearDown=!S.vehicle.gearDown;
      toast(S.vehicle.gearDown?'🛬 起落架已放下':'🛩️ 起落架已收起（降落前記得按 G 放下）'); }
  }
  else if(k==='g') $('wardrobePanel').classList.contains('hidden')?openWardrobe():$('wardrobePanel').classList.add('hidden');
  if(k==='v') toggleCamMode();
  if(k==='l'&&S.vehicle){ S.headlights=!(S.headlights??(sun.intensity<.45));
    toast(S.headlights?'💡 車燈開':'💡 車燈關'); }
  if(k==='z'&&S.vehicle){ S.indicator=S.indicator===-1?0:-1; beep(880,.06,'square',.04); }
  else if(k==='z'&&!e.repeat) toggleProne();
  if(k==='x'&&S.vehicle){ S.indicator=S.indicator===1?0:1; beep(880,.06,'square',.04); }
  else if(k==='x'&&S.buildMode&&!e.repeat) toggleDemolish();
  if(k==='h') $('helpPanel').classList.toggle('hidden');
  if(k==='n'){ S.muted=!S.muted; toast(S.muted?'🔇 已靜音':'🔊 音效開啟'); }
  const bi=parseInt(k)-1, bkeys=Object.keys(BUILD_DEFS);
  if(S.buildMode&&bi>=0&&bi<bkeys.length){ S.buildSel=bkeys[bi]; refreshGhost(); buildBarRender(); }
  if(['arrowup','arrowdown',' '].includes(k)) e.preventDefault();
});
addEventListener('keyup',e=>keys[e.key.toLowerCase()]=false);
let dragging=false,lastPX=0,lastPY=0,dragMoved=0,camPid=null;
// 1.8.0 input manager: every active pointer is tracked by id, so
// joystick + fire + camera drag work simultaneously and a cancelled /
// lost pointer can never leave a button stuck on.
const activePointers=new Map();
function releaseAllInputs(){
  activePointers.clear();
  dragging=false; camPid=null;
  try{ joy.active=false; joy.x=joy.y=0; }catch(err){}
  const stick=$('stick'); if(stick) stick.style.transform='translate(-50%,-50%)';
  firingTouch=false; adsMouse=false;
  try{ for(const k in touchDrive) touchDrive[k]=false; }catch(err){}
  document.querySelectorAll('.ctlBtn.pressed,#driveTouch button.pressed')
    .forEach(el=>el.classList.remove('pressed'));
  for(const k in keys) keys[k]=false;
  if(typeof refreshShooterHUD==='function') refreshShooterHUD();
}
addEventListener('pointerdown',e=>activePointers.set(e.pointerId,e.pointerType),true);
const forgetPointer=e=>activePointers.delete(e.pointerId);
addEventListener('pointerup',forgetPointer,true);
addEventListener('pointercancel',e=>{ forgetPointer(e); },true);
addEventListener('blur',releaseAllInputs);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden) releaseAllInputs(); });
renderer.domElement.style.touchAction='none';
renderer.domElement.addEventListener('pointerdown',e=>{
  if(e.button===2){ adsMouse=true; refreshShooterHUD(); return; }
  if(e.button!==0&&e.pointerType==='mouse') return;
  if(camPid!==null) return; // one camera finger at a time
  camPid=e.pointerId; dragging=true;
  lastPX=e.clientX; lastPY=e.clientY; dragMoved=0;
  try{ renderer.domElement.setPointerCapture(camPid); }catch(err){}
});
addEventListener('pointerup',e=>{
  if(e.button===2){ adsMouse=false; refreshShooterHUD(); } });
addEventListener('contextmenu',e=>{ if(S.started) e.preventDefault(); });
renderer.domElement.addEventListener('pointermove',e=>{
  if(!dragging||e.pointerId!==camPid) return;
  const dx=e.clientX-lastPX, dy=e.clientY-lastPY; lastPX=e.clientX; lastPY=e.clientY;
  dragMoved+=Math.abs(dx)+Math.abs(dy);
  camYaw-=dx*.0052; camPitch=clamp(camPitch+dy*.004,-.08,1.15);
});
const endCamDrag=e=>{
  if(e.pointerId!==camPid) return;
  if(dragging&&S.buildMode&&dragMoved<6){
    if(S.demolishMode){
      // tap directly on a structure to select it for demolish
      const ndc=new THREE.Vector2((e.clientX/innerWidth)*2-1,-(e.clientY/innerHeight)*2+1);
      const rc=new THREE.Raycaster(); rc.setFromCamera(ndc,camera);
      const hits=rc.intersectObjects(placed.map(p=>p.group),true);
      let picked=null;
      if(hits.length){ let o=hits[0].object;
        while(o&&!o.userData.pieceId) o=o.parent;
        if(o) picked=placed.find(p=>p.id===o.userData.pieceId)||null; }
      requestDemolish(picked||demolishTarget);
    } else placePiece();
  }
  dragging=false; camPid=null;
};
renderer.domElement.addEventListener('pointerup',endCamDrag);
renderer.domElement.addEventListener('pointercancel',endCamDrag);
renderer.domElement.addEventListener('lostpointercapture',endCamDrag);
addEventListener('wheel',e=>{ camDist=clamp(camDist+e.deltaY*.01,5,17); },{passive:true});
// joystick
const joy={x:0,y:0,active:false};
{ const el=$('joystick'), stick=$('stick'); let pid=null;
  const setStick=(dx,dy)=>{ stick.style.transform=`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px))`; };
  const move=e=>{ if(e.pointerId!==pid) return;
    const r=el.getBoundingClientRect(), cx=r.left+r.width/2, cy=r.top+r.height/2;
    let dx=e.clientX-cx, dy=e.clientY-cy; const len=Math.hypot(dx,dy), max=r.width*.36;
    if(len>max){ dx*=max/len; dy*=max/len; }
    const dead=.12, nx=dx/max, ny=dy/max;
    joy.x=Math.abs(nx)<dead?0:nx; joy.y=Math.abs(ny)<dead?0:ny; setStick(dx,dy); };
  el.addEventListener('pointerdown',e=>{ if(layoutEditing||pid!==null) return;
    e.preventDefault(); pid=e.pointerId; joy.active=true;
    try{ el.setPointerCapture(pid); }catch(err){} move(e); });
  el.addEventListener('pointermove',move);
  const end=e=>{ if(e.pointerId!==pid) return; pid=null; joy.active=false; joy.x=joy.y=0; setStick(0,0); };
  el.addEventListener('pointerup',end); el.addEventListener('pointercancel',end);
  el.addEventListener('lostpointercapture',end);
}
$('btnInteract').onclick=()=>{ if(!layoutEditing) interact(); };
{ // 開火鍵：按住連發（射速由武器冷卻決定），追蹤手指 id 防卡住
  const el=$('btnShoot'); let pid=null;
  const on=e=>{ if(layoutEditing||pid!==null) return; e.preventDefault();
    pid=e.pointerId; firingTouch=true; el.classList.add('pressed');
    try{ el.setPointerCapture(pid); }catch(err){}
    shoot(); refreshShooterHUD(); };
  const off=e=>{ if(e.pointerId!==pid) return; pid=null;
    firingTouch=false; el.classList.remove('pressed'); refreshShooterHUD(); };
  el.addEventListener('pointerdown',on);
  el.addEventListener('pointerup',off);
  el.addEventListener('pointercancel',off);
  el.addEventListener('lostpointercapture',off);
}
$('btnAds').onclick=()=>{ if(layoutEditing) return;
  adsTouch=!adsTouch; beep(adsTouch?820:520,.07,'sine',.04); refreshShooterHUD(); };
$('btnJump').onclick=()=>jump();
$('btnCrouch').onclick=()=>{ if(!layoutEditing) toggleCrouch(); };
$('btnProne').onclick=()=>{ if(!layoutEditing) toggleProne(); };
$('btnSprint').onclick=()=>{ if(layoutEditing) return;
  sprintTouch=!sprintTouch;
  if(sprintTouch&&stance!=='stand') setStance('stand',false);
  toast(sprintTouch?'🏃 衝刺開（再按一次關）':'🏃 衝刺關',900);
  refreshShooterHUD(); };
$('btnReload').onclick=()=>{ if(!layoutEditing) startReload(); };
document.querySelectorAll('.slotBtn').forEach(b=>
  b.onclick=()=>{ if(!layoutEditing) equipSlot(+b.dataset.slot); });
$('btnBuild').onclick=()=>{ if(!layoutEditing) toggleBuild(); };
$('btnEat').onclick=()=>{ if(!layoutEditing) eat(); };
$('btnPlace').onclick=()=>{ if(!layoutEditing) placePiece(); };
$('btnHelp').onclick=()=>$('helpPanel').classList.contains('hidden')?$('helpPanel').classList.remove('hidden'):closePanel('helpPanel');
$('btnBackpack').onclick=()=>toggleBackpack();
$('btnMap').onclick=()=>toggleMap();
$('replayTutorialBtn').onclick=()=>{ $('helpPanel').classList.add('hidden'); startTutorial(); };
$('btnCraft').onclick=()=>$('craftPanel').classList.contains('hidden')?openCraft():closePanel('craftPanel');
$('btnWardrobe').onclick=()=>$('wardrobePanel').classList.contains('hidden')?openWardrobe():closePanel('wardrobePanel');
$('btnGarage').onclick=()=>$('garagePanel').classList.contains('hidden')?openGarage():closePanel('garagePanel');
$('btnGarden').onclick=()=>$('gardenPanel').classList.contains('hidden')?openGarden():closePanel('gardenPanel');
$('btnWeapon').onclick=()=>cycleWeapon();
$('btnCam').onclick=()=>toggleCamMode();
$('btnNav').onclick=()=>toggleMap();
$('btnRepairTop').onclick=()=>$('repairPanel').classList.contains('hidden')?openRepair():closePanel('repairPanel');
$('btnBody').onclick=()=>$('bodyPanel').classList.contains('hidden')?openBody():closePanel('bodyPanel');
$('btnRepair').onclick=()=>openRepair();
$('btnEngine').onclick=()=>toggleEngine();
$('btnSeatbelt').onclick=()=>{ S.seatbelt=!S.seatbelt;
  toast(S.seatbelt?'💺 安全帶繫好了':'💺 安全帶解開'); };
$('btnHazard').onclick=()=>{ S.hazard=!S.hazard;
  toast(S.hazard?'⚠️ 雙黃燈開（故障警示）':'⚠️ 雙黃燈關'); };
$('navCancel').onclick=()=>cancelNavigation();
$('minimap').onclick=()=>{ if(!layoutEditing) toggleMap(); };

// ---------- 自訂控制配置 ----------
const CONTROL_ELEMENTS={joystick:'joystick',fire:'btnShoot',ads:'btnAds',
  jump:'btnJump',crouch:'btnCrouch',prone:'btnProne',sprint:'btnSprint',
  interact:'btnInteract',reload:'btnReload',build:'btnBuild',eat:'btnEat',
  place:'btnPlace',weapons:'weaponWrap'};
function activeLayout(){ return S.controls.layouts[S.controls.active]; }
function applyControlLayout(){
  S.controls=cleanControlLayouts(S.controls);
  const layout=activeLayout();
  const cs=getComputedStyle(document.documentElement);
  const sal=parseFloat(cs.getPropertyValue('--sal'))||0,
        sar=parseFloat(cs.getPropertyValue('--sar'))||0,
        sat=parseFloat(cs.getPropertyValue('--sat'))||0,
        sab=parseFloat(cs.getPropertyValue('--sab'))||0;
  for(const cid of CONTROL_IDS){
    const el=$(CONTROL_ELEMENTS[cid]); if(!el) continue;
    const e=layout[cid];
    el.style.opacity=e.opacity;
    el.style.transform=`translate(-50%,-50%) scale(${e.scale})`;
    const [bw,bh]=CONTROL_SIZES[cid];
    const w=bw*e.scale, h=bh*e.scale;
    // default = edge-anchored px; user-dragged (c:1) = % of screen
    let [cx,cy]=e.c?[e.x/100*innerWidth,e.y/100*innerHeight]
                    :defaultControlPos(cid,innerWidth,innerHeight);
    cx=clamp(cx,sal+4+w/2,Math.max(sal+4+w/2,innerWidth-sar-4-w/2));
    cy=clamp(cy,sat+4+h/2,Math.max(sat+4+h/2,innerHeight-sab-4-h/2));
    el.style.left=cx+'px'; el.style.top=cy+'px';
    el.dataset.control=cid;
    el.dataset.label=CONTROL_LABELS[cid];
    el.classList.toggle('ctlSelected',layoutEditing&&layoutSelected===cid);
  }
  const sel=$('layoutSelectedName');
  if(sel) sel.textContent='已選：'+(CONTROL_LABELS[layoutSelected]||layoutSelected);
  const entry=layout[layoutSelected];
  if(entry){
    if($('layoutScale')) $('layoutScale').value=entry.scale;
    if($('layoutOpacity')) $('layoutOpacity').value=entry.opacity;
    if($('layoutScaleVal')) $('layoutScaleVal').textContent=Math.round(entry.scale*100)+'%';
    if($('layoutOpacityVal')) $('layoutOpacityVal').textContent=Math.round(entry.opacity*100)+'%';
  }
  document.querySelectorAll('[data-layout-tab]').forEach(b=>
    b.classList.toggle('sel',b.dataset.layoutTab===S.controls.active));
}
addEventListener('resize',()=>applyControlLayout());
addEventListener('orientationchange',()=>setTimeout(applyControlLayout,60));
function openLayoutEditor(){
  layoutEditing=true; firingTouch=false; adsTouch=false;
  $('hud').classList.add('editing');
  $('layoutEditor').classList.remove('hidden');
  applyControlLayout();
  toast('🎛️ 拖曳按鈕到想要的位置，點選後可調大小和透明度',3200);
}
function closeLayoutEditor(saveIt=true){
  layoutEditing=false;
  $('hud').classList.remove('editing');
  $('layoutEditor').classList.add('hidden');
  applyControlLayout();
  if(saveIt){ save(true); toast('✅ 控制配置已儲存（本機＋雲端）'); }
}
$('btnLayout').onclick=()=>{ $('menuDrawer').classList.add('hidden');
  layoutEditing?closeLayoutEditor(true):openLayoutEditor(); };
$('btnMenu').onclick=()=>$('menuDrawer').classList.toggle('hidden');
$('btnMore').onclick=()=>{ const on=$('hud').classList.toggle('showMore');
  $('btnMore').classList.toggle('on',on); };
document.querySelectorAll('#menuDrawer button').forEach(b=>
  b.addEventListener('click',()=>$('menuDrawer').classList.add('hidden')));
$('layoutDone').onclick=()=>closeLayoutEditor(true);
$('layoutReset').onclick=()=>{
  const lid=S.controls.active;
  const preset=CONTROL_PRESETS[lid==='shooter'?'shooter':'default'];
  for(const cid of CONTROL_IDS)
    S.controls.layouts[lid][cid]=cleanControlEntry(null,preset[cid]);
  applyControlLayout(); save(true);
  toast(`↩️ 「${LAYOUT_LABELS[lid]}」已重置`);
};
document.querySelectorAll('[data-layout-tab]').forEach(b=>b.onclick=()=>{
  S.controls.active=b.dataset.layoutTab;
  applyControlLayout(); save(true);
});
$('layoutScale').addEventListener('input',e=>{
  activeLayout()[layoutSelected].scale=clamp(+e.target.value,.7,1.3);
  applyControlLayout();
});
$('layoutOpacity').addEventListener('input',e=>{
  activeLayout()[layoutSelected].opacity=clamp(+e.target.value,.25,1);
  applyControlLayout();
});
{ // drag controls while editing; actions are suppressed by the guards above
  let dragId=null,dragPid=null;
  for(const cid of CONTROL_IDS){
    const el=$(CONTROL_ELEMENTS[cid]); if(!el) continue;
    el.addEventListener('pointerdown',e=>{
      if(!layoutEditing) return;
      e.preventDefault(); e.stopPropagation();
      dragId=cid; dragPid=e.pointerId; layoutSelected=cid;
      try{ el.setPointerCapture(dragPid); }catch(err){}
      applyControlLayout();
    });
    el.addEventListener('pointermove',e=>{
      if(!layoutEditing||dragId!==cid||e.pointerId!==dragPid) return;
      e.preventDefault();
      const entry=activeLayout()[cid];
      entry.x=clamp(e.clientX/innerWidth*100,3,97);
      entry.y=clamp(e.clientY/innerHeight*100,4,96);
      entry.c=1; // user-dragged: keep % position from now on
      applyControlLayout();
    });
    const end=e=>{ if(dragId===cid&&e.pointerId===dragPid){
      dragId=null; dragPid=null; save(true); } };
    el.addEventListener('pointerup',end);
    el.addEventListener('pointercancel',end);
    el.addEventListener('click',e=>{ if(layoutEditing){
      e.preventDefault(); e.stopPropagation(); } },true);
  }
}

// ---------- 畫質（高/中/低/自動） ----------
function applyQualityChoice(choice,announce=true){
  S.quality=cleanQuality(choice);
  const level=S.quality==='auto'?qualityAutoLevel:S.quality;
  applyGraphicsQuality(level);
  const btn=$('btnQuality');
  if(btn) btn.textContent='畫質・'+QUALITY_LABELS[S.quality]
    +(S.quality==='auto'?`(${QUALITY_LABELS[level]})`:'');
  document.querySelectorAll('[data-quality]').forEach(b=>
    b.classList.toggle('sel',b.dataset.quality===S.quality));
  if(announce) toast(`🖼️ 畫質：${QUALITY_LABELS[S.quality]}`
    +(S.quality==='auto'?`（目前${QUALITY_LABELS[level]}，會依流暢度自動調整）`:''),1800);
}
$('btnQuality').onclick=()=>{
  const order=['auto','ultra','high','medium','low'];
  applyQualityChoice(order[(order.indexOf(S.quality)+1)%order.length]);
  save(true);
};
document.querySelectorAll('[data-quality]').forEach(b=>b.onclick=()=>{
  applyQualityChoice(b.dataset.quality); save(true);
});
applyControlLayout();
applyQualityChoice(S.quality,false);

const touchDrive={gas:false,brake:false,left:false,right:false};
for(const [id,key] of [['btnGas','gas'],['btnBrake','brake'],['btnSteerL','left'],['btnSteerR','right']]){
  const el=$(id); const pids=new Set();
  const on=e=>{ e.preventDefault(); pids.add(e.pointerId);
    touchDrive[key]=true; el.classList.add('pressed');
    try{ el.setPointerCapture(e.pointerId); }catch(err){} };
  const off=e=>{ pids.delete(e.pointerId);
    if(!pids.size){ touchDrive[key]=false; el.classList.remove('pressed'); } };
  el.addEventListener('pointerdown',on);
  el.addEventListener('pointerup',off);
  el.addEventListener('pointercancel',off);
  el.addEventListener('lostpointercapture',off);
}
$('btnHorn').onclick=()=>horn();

// ---------- actions ----------
function gain(item,n,msg){
  const added=addToBackpack(item,n);
  refreshHUD(); save();
  if(added<n){
    toast(added>0?`🎒 背包快滿了，只放得下 ${ITEM_DEFS[item].name} × ${added}。${backpackFullHint()}`
      :backpackFullHint(),4200);
  } else if(msg) toast(msg);
  return added;
}
function eatItem(item){
  const food=ITEM_DEFS[item]?.food;
  if(!food||S.inv[item]<=0) return false;
  S.inv[item]--;
  S.hunger=clamp(S.hunger+(food.hunger||0),0,100);
  S.toiletNeed=clamp(S.toiletNeed-8,0,100);
  S.thirst=clamp(S.thirst+4,0,100);
  S.hp=clamp(S.hp+(food.hp||0),0,100);
  const msgs={stew:'🍲 燉肉真香，整個人都暖了',grilledFish:'🍽️ 烤魚外酥內嫩',
    berry:'🫐 野莓酸酸甜甜',fish:'🤢 生魚…還是煮熟比較好',meat:'🤢 生肉下肚，肚子怪怪的'};
  toast(msgs[item]||`🍽️ 吃了${ITEM_DEFS[item].name}`);
  beep(520,.12,'triangle',.07); refreshHUD(); save();
  return true;
}
function eat(){
  for(const item of ['pumpkinStew','stew','vegSoup','grilledCorn','grilledFish','tomato','cabbage','carrot','corn','pumpkin','berry','fish','meat'])
    if(eatItem(item)) return;
  toast('🎒 沒東西可吃，去釣魚打獵吧');
}
function nearestInteract(){
  const p=player.position;
  if(S.vehicle) return {kind:'exitVehicle',label:`E 下${S.vehicle.name}`};
  if(S.dropBag&&Math.hypot(player.position.x-S.dropBag.x,player.position.z-S.dropBag.z)<3.4)
    return {kind:'dropbag',label:'E 撿回掉落包 🎒'};
  if(remoteDropBag&&Math.hypot(player.position.x-remoteDropBag.bag.x,player.position.z-remoteDropBag.bag.z)<3.4)
    return {kind:'remoteDropbag',label:`E 幫 ${remoteDropBag.bag.owner||'夥伴'} 撿掉落包 🎒`};
  const facility=nearestBodyFacility();
  if(facility) return {kind:'body',facility,
    label:facility.kind==='toilet'?`E 上廁所 🚽`
      :facility.kind==='shower'?`E 洗澡 🚿`
      :facility.kind==='sink'?`E 洗手／裝水 🚰`
      :`E 健身 ${facility.icon} ${facility.name}`};
  const loot=nearestLoot();
  if(loot) return {kind:'loot',loot,label:`E 撿${loot.name} ${loot.icon}`};
  for(const v of vehicles) if(dist2D(p,v.group.position)<(v.kind==='boat'?9:v.kind==='plane'?7:3.4))
    return {kind:'vehicle',v,label:v.kind==='boat'?`E 上${v.name} ${v.icon}（W/S 油門桿、A/D 舵）`
      :v.kind==='plane'?`E 上${v.name} ${v.icon}（W 油門、↓ 拉機頭起飛）`
      :`E 駕駛${v.name} ${v.icon}`};
  if(Math.hypot(p.x-DOCK_POS.x,p.z-DOCK_POS.z)<10)
    return {kind:'garage',label:'E 海灣碼頭・選遊艇／維修 ⛵'};
  if(Math.hypot(p.x-HANGAR_POS.x,p.z-HANGAR_POS.z)<14)
    return {kind:'garage',label:'E 小機場機棚・選飛機／維修 🛩️'};
  if(Math.hypot(p.x-PARKING_POS.x,p.z-PARKING_POS.z)<8.5)
    return {kind:'garage',label:'E 車庫・選車／改裝 🚙'};
  if(Math.hypot(p.x-GARDEN_POS.x,p.z-GARDEN_POS.z)<8)
    return {kind:'garden',label:'E 家園菜園・種菜 🌱'};
  for(const gs of GAS_STATIONS) if(Math.hypot(p.x-gs.x,p.z-gs.z)<9)
    return {kind:'refuel',gs,label:`E ${gs.name}加油 ⛽（目前 ${Math.round(S.fuel)}%）`};
  for(const b of BENCHES) if(Math.hypot(p.x-b.x,p.z-b.z)<3.4)
    return {kind:'craft',label:`E ${b.name}・造槍 🔫`};
  if(dist2D(p,campfirePos)<3.2) return {kind:'cook',label:'E 營火烹飪 🔥'};
  const dLake=Math.hypot(p.x-LAKE.x,p.z-LAKE.z);
  const dPond=Math.hypot(p.x-POND.x,p.z-POND.z);
  if(dLake<LAKE.r+4.5||dPond<POND.r+4.5) return {kind:'fish',label:'E 釣魚 🎣'};
  let best=null,bd=3.2;
  for(const h of harvestables){ if(h.hp<=0) continue; const d=dist2D(p,h.group.position); if(d<bd){bd=d;best=h;} }
  if(best) return {kind:'harvest',h:best,label:best.kind==='tree'?'E 砍樹 🪓':best.kind==='scrap'?'E 撿廢鐵 🔩':'E 挖礦 ⛏️'};
  return null;
}
function interact(){
  if(!S.started||S.fishing) return;
  const it=nearestInteract(); if(!it) return;
  if(it.kind==='exitVehicle'){
    const v=S.vehicle;
    if(v.kind==='plane'&&(v.alt||0)>3){ toast('🛩️ 還在天上，先降落再下飛機'); return; }
    if(Math.abs(v.speed)>6){ toast('⚠️ 速度太快，先停下來再下車'); return; }
    S.vehicle=null; S.seatbelt=false;
    stance='stand'; adsTouch=false; sprintTouch=false; vy=0; airborne=false;
    player.visible=true;
    const sideDist=v.kind==='boat'?3.4:v.kind==='plane'?2.6:1.9;
    const side=new THREE.Vector3(sideDist,0,0).applyAxisAngle(new THREE.Vector3(0,1,0),v.group.rotation.y);
    const exitSpot=safeSpot(v.group.position.x+side.x,v.group.position.z+side.z);
    player.position.set(exitSpot.x,exitSpot.y,exitSpot.z);
    engineSound(false); S.indicator=0;
    toast(`下車了，兜風愉快 🌤️`); save(); return;
  }
  if(it.kind==='vehicle'){
    S.vehicle=it.v; player.visible=false; toggleBuild(false);
    stance='stand'; adsTouch=false; adsMouse=false; sprintTouch=false;
    firingTouch=false; reloadTimer=0; vy=0; airborne=false;
    if(!it.v.dash.engineOn) toggleEngine();
    const h=healthForVehicle(it.v), warns=warningLightsFor(it.v);
    toast(it.v.kind==='boat'
      ? `${it.v.icon} ${it.v.name}：W/S 油門桿、A/D 舵、V 駕駛艙、停船按 F 甲板釣魚、M 導航（油量 ${Math.round(S.fuel)}%）`
      : it.v.kind==='plane'
      ? `${it.v.icon} ${it.v.name}：W 加油門加速、↓ 拉機頭起飛、A/D 傾斜、F 襟翼、G 起落架、V 駕駛艙（油量 ${Math.round(S.fuel)}%）`
      : `${it.v.icon} 駕駛${it.v.name}：WASD 行駛、V 第一人稱大儀表、Y 安全帶、M 導航、U 維修（油量 ${Math.round(S.fuel)}%）`,
      5200);
    if(warns.some(w=>w.level==='red'))
      setTimeout(()=>toast(`⚠️ 故障燈亮：${warns.filter(w=>w.level==='red').map(w=>w.label).join('、')}，按 U 維修`,4600),900);
    beep(220,.25,'sawtooth',.06); return;
  }
  if(it.kind==='refuel'){
    if(S.fuel>96){ toast('⛽ 油箱已經滿了'); return; }
    S.fuel=100; beep(520,.25,'triangle',.08);
    toast(`⛽ ${it.gs.name}加滿油！免費的，安心兜風`); save(true); return;
  }
  if(it.kind==='dropbag'){ recoverDropBag(false); return; }
  if(it.kind==='remoteDropbag'){ recoverDropBag(true); return; }
  if(it.kind==='body'){
    const f=it.facility;
    if(f.kind==='toilet') useToilet();
    else if(f.kind==='shower') takeShower();
    else if(f.kind==='sink'){ washHands(); fillWaterBottles(); }
    else workout(f.kind);
    return;
  }
  if(it.kind==='loot'){ pickupLoot(it.loot); return; }
  if(it.kind==='garage'){ openGarage(); return; }
  if(it.kind==='garden'){ openGarden(); return; }
  if(it.kind==='craft'){ openCraft(); return; }
  if(it.kind==='cook'){ cookRender(); $('cookPanel').classList.remove('hidden'); return; }
  if(it.kind==='fish'){ startFishing(); return; }
  if(it.kind==='harvest'){
    const h=it.h; h.hp--; beep(h.kind==='tree'?180:240,.08,'square',.05);
    h.group.rotation.z=rand(-.05,.05);
    // Generous yields on purpose: 造槍材料不會很難拿.
    if(h.kind==='tree'){ gain('wood',2); if(Math.random()<.35) gain('berry',1);
      toast('🪵 木材 +2',1100); }
    else if(h.kind==='scrap'){ gain('iron',2); toast('🔩 鐵料 +2',1100); }
    else { gain('stone',2); if(Math.random()<.75){ gain('iron',1); toast('🪨 石頭 +2、🔩 鐵料 +1',1100); }
      else toast('🪨 石頭 +2',1100); }
    if(h.hp<=0){ scene.remove(h.group);
      toast(h.kind==='tree'?'🌲 樹倒下了':h.kind==='scrap'?'🔩 廢鐵撿完了':'⛰️ 石頭挖完了');
      setTimeout(()=>{ // nodes regrow so materials never run dry
        const [x,z]=scatterPos(h.group.position.x,h.group.position.z,26);
        if(clearOfWaterRoad(x,z))
          (h.kind==='tree'?makeTree:h.kind==='scrap'?makeScrap:makeRock)(x,z);
      },45000);
    }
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
  if(!S.started||S.vehicle||S.fishing||shootCooldown>0||layoutEditing) return;
  if(reloadTimer>0) return;
  const w=WEAPONS[S.weapon];
  if(w.mag&&magOf(S.weapon)<=0){
    beep(200,.12,'square',.05); shootCooldown=.35;
    if(!startReload()) toast('彈匣空了，按 R 換彈',1400);
    refreshShooterHUD(); return;
  }
  if(w.mag) S.mags[S.weapon]=magOf(S.weapon)-1;
  shootCooldown=w.cd; aimingUntil=performance.now()+900;
  const eyeH=stance==='prone'?.55:stance==='crouch'?1.1:1.45;
  const origin=player.position.clone(); origin.y+=eyeH;
  // face camera direction
  const fwd=new THREE.Vector3(-Math.sin(camYaw),0,-Math.cos(camYaw));
  player.rotation.y=Math.atan2(fwd.x,fwd.z);
  beep(S.weapon==='melee'?260:w.ammo?130:900,
    S.weapon==='melee'?.09:w.ammo?.16:.07,w.ammo?'square':'sine',.07);
  refreshShooterHUD();
  // projectile visual (melee is a swing: no projectile)
  const pellets=S.weapon==='melee'?0:S.weapon==='shotgun'?6:1;
  for(let i=0;i<pellets;i++){
    const pr=new THREE.Mesh(new THREE.SphereGeometry(w.ammo?.05:.07,8,8),
      new THREE.MeshBasicMaterial({color:w.ammo?0xffd166:0xffffff}));
    pr.position.copy(origin); scene.add(pr);
    const dir=fwd.clone();
    if(pellets>1){ const sp=isADS()?.03:.06; dir.x+=rand(-sp,sp); dir.z+=rand(-sp,sp); dir.normalize(); }
    projectiles.push({mesh:pr,vel:dir.multiplyScalar(w.ammo?85:42),life:w.range/70+.6});
  }
  // hit test: animal near aim line
  let hit=null,bestScore=1e9;
  for(const a of animals){ if(a.hp<=0) continue;
    const to=a.group.position.clone().sub(player.position); to.y=0;
    const d=to.length(); if(d>w.range) continue;
    const dot=to.normalize().dot(new THREE.Vector3(Math.sin(player.rotation.y),0,Math.cos(player.rotation.y)));
    const cone=S.weapon==='melee'?.45
      :Math.min(.995,(S.weapon==='shotgun'?.93:S.weapon==='sniper'?.985:.965)
        +(isADS()?(S.weapon==='shotgun'?.03:.018):0));
    if(dot>cone&&d<bestScore){ bestScore=d; hit=a; } }
  if(hit){
    hit.hp-=w.dmg+(S.weapon==='shotgun'&&bestScore<12?2:0);
    if(['boar','wolf','bear'].includes(hit.kind)&&hit.hp>2){ hit.state='attack'; hit.timer=6; }
    else { hit.state='flee'; hit.timer=3.5; }
    hit.dir=Math.atan2(hit.group.position.x-player.position.x,hit.group.position.z-player.position.z);
    if(hit.hp<=0){
      scene.remove(hit.group);
      if(hit.kind==='deer'){ gain('meat',2); gain('hide',1); toast('🦌 獵到鹿！生肉 +2、皮革 +1'); }
      else if(hit.kind==='boar'){ gain('meat',3); gain('hide',1); toast('🐗 獵到野豬！生肉 +3、皮革 +1'); }
      else if(hit.kind==='wolf'){ gain('meat',3); gain('hide',2); toast('🐺 獵到狼！生肉 +3、皮革 +2'); }
      else if(hit.kind==='bear'){ gain('meat',6); gain('hide',3); toast('🐻 獵到熊！生肉 +6、皮革 +3'); }
      else { gain('meat',1); toast('🐰 獵到兔子！生肉 +1'); }
      netSend({type:'action',text:`${S.name} 打獵成功 🏹`});
      setTimeout(()=>{ // respawn elsewhere
        const [sx,sz]=animalSpawn();
        const na=hit.kind==='deer'?makeDeer(sx,sz):hit.kind==='boar'?makeBoar(sx,sz):makeRabbit(sx,sz);
        animals[animals.indexOf(hit)]=na;
      },20000);
    } else toast(S.weapon==='melee'?`🔪 砍中${hit.name}！`:`🎯 命中${hit.name}！牠逃跑了，快追`);
  }
  if(w.mag&&magOf(S.weapon)===0)
    setTimeout(()=>toast('彈匣空了，按 R / 換彈鍵換彈',1600),60);
}
function placePiece(){
  if(S.buildMode&&S.demolishMode){ requestDemolish(demolishTarget); return; }
  if(!S.buildMode||!ghost) return;
  const def=BUILD_DEFS[S.buildSel];
  if(!canAfford(def.cost)){ const miss=missingMaterials(def.cost);
    toast(`材料不夠：需要 ${costTextPlain(def.cost)}`,3600); beep(200,.15);
    if(miss.length) showMaterialHint(miss[0]); return; }
  const placeCheck=canPlacePiece(S.buildSel,ghost.position.x,ghost.position.z,S.buildRot);
  if(!placeCheck.ok){ toast(`🚫 ${placeCheck.why}`,3200); beep(200,.15); return; }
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
    const bodySprite=nameSprite('😊','#ffffff');
    bodySprite.scale.set(.9,.55,1); bodySprite.position.y=2.85; av.add(bodySprite);
    av.userData.bodySprite=bodySprite; av.userData._bodyIcon='😊';
    av.position.set(m.x||0,m.y||0,m.z||0);
    av.userData.target=new THREE.Vector3(m.x||0,m.y||0,m.z||0);
    av.userData.netSpeed=0; av.userData.remoteName=m.name||'隊友';
    if(OUTFIT_IDS.has(m.outfit)) applyOutfit(av,m.outfit);
    if(WEAPONS[m.weapon]) setHeldWeapon(av,m.weapon);
    scene.add(av); remotes.set(m.from,av);
  }
  return av;
}
function syncRemoteVehicle(av,m){
  const kind=['car','moto','truck','boat','plane'].includes(m.veh)?m.veh:null;
  if(!kind){
    if(av.userData.vehicleGroup){ scene.remove(av.userData.vehicleGroup); av.userData.vehicleGroup=null; av.userData.vehicleSig=''; }
    av.visible=true; return;
  }
  const model=vehicleModel(kind,m.vehModel);
  const mods=cleanMods({[model.id]:m.vehMods||{}})[model.id]||defaultMods();
  const sig=`${kind}|${model.id}|${JSON.stringify(mods)}`;
  if(av.userData.vehicleSig!==sig){
    if(av.userData.vehicleGroup) scene.remove(av.userData.vehicleGroup);
    const g=buildVehicleGroup(kind,model.id,mods);
    scene.add(g); av.userData.vehicleGroup=g; av.userData.vehicleSig=sig;
  }
  const g=av.userData.vehicleGroup;
  g.position.copy(av.position); g.position.y=groundH(av.position.x,av.position.z);
  g.rotation.y=av.rotation.y;
  av.visible=true; // driver sits on/in it (approx)
  av.position.y=g.position.y+(kind==='truck'?.85:kind==='car'?.15:kind==='boat'?1.6:kind==='plane'?.9:.55);
}
function removeRemote(id,name){
  const av=remotes.get(id); if(!av) return;
  if(av.userData.vehicleGroup) scene.remove(av.userData.vehicleGroup);
  scene.remove(av); remotes.delete(id);
  toast(`👋 ${name||av.userData.remoteName||'隊友'} 離開房間了`,3000);
}
function handleNetMessage(m){
  if(!m||m.from===myId) return;
  if(m.type==='snapshot'){
    (m.players||[]).forEach(p=>handleNetMessage({type:'state',...p}));
    let added=0; (m.builds||[]).forEach(b=>{ if(addRemoteBuild(b)) added++; });
    if(added) toast(`🏠 同步了房間裡的 ${added} 個建築`,3200);
    if(m.garden){
      const incoming=cleanGarden(m.garden);
      // shared garden: adopt room state (partner's crops are real)
      if(incoming.plots.some(pl=>pl.crop)||incoming.expanded||incoming.fence){
        S.garden=incoming; refreshGardenVisuals(); gardenRender(); save(true);
      }
    }
    if(Array.isArray(m.claimedLoot)) for(const id of m.claimedLoot){
      claimedLootIds.add(id);
      const loot=loots.find(l=>l.id===id); if(loot) removeLoot(loot,false);
    }
    if(m.vehicleStorage){
      S.vehicleStorage=cleanVehicleStorage(m.vehicleStorage);
      refreshHUD(); backpackRender(); save(true);
      toast('🚙 已同步房間共用的車上儲物',3200);
    }
  }
  else if(m.type==='join'){ ensureRemote(m); toast(`💚 ${m.name||'隊友'} 加入房間 ${S.room}`,3400);
    netSend({type:'state',x:+player.position.x.toFixed(2),y:+player.position.y.toFixed(2),
      z:+player.position.z.toFixed(2),rot:+player.rotation.y.toFixed(3),speed:0,
      outfit:S.outfit,weapon:S.weapon,stance,aiming:isADS(),
      bodyIcon:bodyIcon(),fitness:Math.round(S.fitness),...vehicleNetFields()}); }
  else if(m.type==='leave') removeRemote(m.from,m.name);
  else if(m.type==='state'){
    const av=ensureRemote(m);
    av.userData.target.set(m.x,m.y,m.z); av.rotation.y=m.rot;
    av.userData.netSpeed=m.speed||0;
    av.userData.netStance=['stand','crouch','prone'].includes(m.stance)?m.stance:'stand';
    av.userData.netAiming=!!m.aiming;
    if(OUTFIT_IDS.has(m.outfit)&&av.userData.outfitId!==m.outfit) applyOutfit(av,m.outfit);
    if(WEAPONS[m.weapon]) setHeldWeapon(av,m.weapon);
    syncRemoteVehicle(av,m);
    av.userData.vehSmoke=!!m.vehSmoke; av.userData.vehHazard=!!m.vehHazard;
    if(m.bodyIcon&&av.userData._bodyIcon!==m.bodyIcon){
      av.userData._bodyIcon=m.bodyIcon;
      if(av.userData.bodySprite) av.remove(av.userData.bodySprite);
      const sprite=nameSprite(m.bodyIcon,'#ffffff');
      sprite.scale.set(.9,.55,1); sprite.position.y=2.85;
      av.add(sprite); av.userData.bodySprite=sprite;
    }
  }
  else if(m.type==='loot'){
    claimedLootIds.add(m.lootId);
    const loot=loots.find(l=>l.id===m.lootId);
    if(loot) removeLoot(loot);
    if(m.text) toast('💬 '+m.text,3200);
  }
  else if(m.type==='garden'){
    if(m.mode==='seed'&&S.garden.plots.some(pl=>pl.crop)){
      netSend({type:'garden',mode:'update',garden:cleanGarden(S.garden)});
    } else {
      S.garden=cleanGarden(m.garden); refreshGardenVisuals(); gardenRender(); save(true);
      if(m.text) toast('💬 '+m.text,2600);
    }
  }
  else if(m.type==='build'){ if(addRemoteBuild(m)) toast('💬 '+(m.text||`${m.name||'隊友'} 蓋了東西`),3200); }
  else if(m.type==='demolish'){
    const target=findPlacedForDemolish(m);
    if(m.id&&!S.demolishedBuilds.includes(m.id))
      S.demolishedBuilds=cleanBuildIds([...S.demolishedBuilds,m.id]);
    if(target){ removePlaced(target); toast('💬 '+(m.text||`${m.name||'隊友'} 拆除了建築`),3200); }
    else save(true);
  }
  else if(m.type==='builds'){ let n=0; (m.builds||[]).forEach(b=>{ if(addRemoteBuild(b)) n++; });
    if(n) toast(`🏠 ${m.name||'隊友'} 的房子同步過來了（${n} 個建築）`,3400); }
  else if(m.type==='storage'){
    // Shared vehicle trunk: room state is authoritative, adopt as-is so
    // items a partner took out really disappear from the trunk here too.
    S.vehicleStorage=cleanVehicleStorage(m.vehicleStorage);
    refreshHUD(); backpackRender(); save(true);
    if(m.text) toast('💬 '+m.text,2600);
  }
  else if(m.type==='dropbag'){
    if(m.bag&&m.bag.expiresAt>Date.now()){
      if(remoteDropBag?.mesh) scene.remove(remoteDropBag.mesh);
      remoteDropBag={bag:m.bag,mesh:dropBagVisual(m.bag,true)};
    }
    if(m.text) toast('🎒 '+m.text,5200);
  }
  else if(m.type==='claimbag'){
    if(m.owner===S.name&&S.dropBag){
      S.dropBag=null; refreshDropBagVisual(); save(true);
    }
    if(remoteDropBag&&remoteDropBag.bag.owner===m.owner){
      if(remoteDropBag.mesh) scene.remove(remoteDropBag.mesh);
      remoteDropBag=null;
    }
    if(m.text) toast('🎒 '+m.text,4200);
  }
  else if(m.type==='action') toast('💬 '+m.text,3200);
  else if(m.type==='hello') netSend({type:'action',text:`${S.name} 也在房間裡 👋`});
}
function seedBuilds(){
  if(!placed.length) return;
  netSend({type:'builds',builds:placed.slice(0,200).map(p=>({piece:p.type,id:p.id,owner:p.owner||'',
    x:+p.group.position.x.toFixed(2),z:+p.group.position.z.toFixed(2),rot:+(p.rot||0).toFixed(3)}))});
}
function vehicleNetFields(){
  if(!S.vehicle) return {veh:null};
  const kind=S.vehicle.kind, modelId=S.vehicleSel[kind];
  return {veh:kind,vehModel:modelId,vehMods:modsFor(modelId),
    vehSmoke:!!S.vehicle._smoke,vehHazard:!!S.hazard};
}
function seedGarden(){
  netSend({type:'garden',mode:'seed',garden:cleanGarden(S.garden)});
}
function seedVehicleStorage(){
  netSend({type:'storage',mode:'seed',
    vehicleStorage:cleanVehicleStorage(S.vehicleStorage)});
}
function setupBroadcast(){
  try{
    netOnline=false;
    net=new BroadcastChannel('dawn-home-'+S.room);
    net.onmessage=e=>handleNetMessage(e.data);
    netSend({type:'hello'}); seedBuilds(); seedVehicleStorage(); seedGarden();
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
  es.onopen=()=>{ opened=true; errors=0; netSend({type:'hello'}); seedBuilds(); seedVehicleStorage(); seedGarden(); };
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
  {h:8, top:0x4a7ca8,mid:0xa9c3d4,bot:0xf2ddba,sun:2.15,fog:0xc3cdd2,hemi:.74},
  {h:16.5,top:0x47749f,mid:0xa7bfce,bot:0xf4dfba,sun:2.0,fog:0xc0c9c9,hemi:.72},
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
  sun.color.copy(dawnSunWarm).lerp(dawnSunNoon,clamp(sunI/2.4,0,1));
  renderer.toneMappingExposure=dawnExposureBase*(sunI<.45?.94:1.02);
  const ang=(t-6)/12*Math.PI; // sunrise 6h, sunset 18h
  const sp=new THREE.Vector3(Math.cos(ang)*160,Math.sin(ang)*150+8,60);
  sun.position.copy(player.position).add(sp); sun.target.position.copy(player.position);
  sunDisc.position.copy(camera.position).add(sp.clone().normalize().multiplyScalar(380));
  sunDisc.lookAt(camera.position); sunDisc.material.opacity=clamp(Math.sin(ang)*1.6,0,.95);
  skyMat.uniforms.sunDir.value.copy(sp).normalize();
  skyMat.uniforms.sunGlow.value.copy(dawnSunWarm).lerp(dawnSunNoon,clamp(sunI/2.4,0,1));
  if(typeof sunHalo!=='undefined'){ sunHalo.position.copy(sunDisc.position);
    sunHalo.lookAt(camera.position);
    sunHalo.material.opacity=clamp(Math.sin(ang),0,1)*.22; }
  moonLight.intensity=t<5.5||t>19.5?.5:0;
  moonLight.position.copy(player.position).add(new THREE.Vector3(-60,110,-40));
  stars.material.opacity=clamp(1-sunI,0,.95);
  const night=sunI<.45;
  vehicles.forEach(v=>v.group.userData.head.intensity=S.vehicle===v&&(S.headlights??night)?300:0);
  fireLight.intensity=night?22:13;
  const hh=Math.floor(t), mm=Math.floor((t-hh)*60);
  $('clock').textContent=`${night?'🌙':'☀️'} 第 ${S.day} 天 ${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
}

// ---------- 導航系統 + 擬真儀表 + 車輛故障 ----------
function healthForModel(modelId){
  if(!S.vehicleHealth[modelId]) S.vehicleHealth[modelId]=defaultVehicleHealth();
  return S.vehicleHealth[modelId];
}
function healthForVehicle(v){ return healthForModel(S.vehicleSel[v.kind]); }
function vehicleWearScore(h){
  return Math.min(h.engine,h.oil,h.coolant,h.tires,h.brakes,h.battery,h.body);
}
function warningLightsFor(v){
  const h=healthForVehicle(v), out=[];
  const add=(icon,label,level)=>out.push({icon,label,level});
  if(h.engine<45) add('🔥','引擎故障',h.engine<20?'red':'amber');
  if(h.oil<35) add('🛢️','機油不足',h.oil<15?'red':'amber');
  if((v.dash?.temp||0)>102||h.coolant<35) add('🌡️','水溫高',(v.dash?.temp||0)>112?'red':'amber');
  if(h.battery<35) add('🔋','電瓶',h.battery<15?'red':'amber');
  if(h.brakes<40) add('🛑','煞車',h.brakes<18?'red':'amber');
  if(h.tires<40) add(v.kind==='plane'?'🛞':'🛞',v.kind==='plane'?'輪胎':'胎壓/輪胎',h.tires<15?'red':'amber');
  if(S.fuel<15) add('⛽','油量低',S.fuel<6?'red':'amber');
  if(h.fuelLeak) add('💧','漏油','red');
  if(!S.seatbelt&&Math.abs(v.speed)>2&&v.kind!=='boat') add('💺','安全帶','red');
  if(S.hazard) add('⚠️','雙黃燈','amber');
  if(S.headlights) add('💡','車燈','ok');
  if(v.kind==='plane'&&v.stallWarn) add('⚠️','失速警告','red');
  if(v.kind==='plane'&&!v.gearDown&&(v.alt||0)<18&&Math.abs(v.speed)>8) add('🛬','起落架未放','red');
  if(v.kind==='boat'&&(v.depth??9)<1.2) add('⚓','水深不足','amber');
  return out;
}
function damageVehicle(v,amount,reason){
  const h=healthForVehicle(v);
  h.body=clamp(h.body-amount,0,100);
  h.engine=clamp(h.engine-amount*.55,0,100);
  h.tires=clamp(h.tires-amount*.35,0,100);
  if(amount>7&&Math.random()<.45) h.fuelLeak=true;
  if(amount>4) toast(`💥 ${reason}！車身受損${h.fuelLeak?'，還開始漏油':''}，按 U 維修`,4200);
  beep(90,.35,'square',.1); save(true);
}
function repairContext(){
  const p=player.position;
  const nearGarage=Math.hypot(p.x-PARKING_POS.x,p.z-PARKING_POS.z)<14
    ||Math.hypot(p.x-DOCK_POS.x,p.z-DOCK_POS.z)<16
    ||Math.hypot(p.x-HANGAR_POS.x,p.z-HANGAR_POS.z)<20;
  const nearGas=GAS_STATIONS.some(gs=>Math.hypot(p.x-gs.x,p.z-gs.z)<13);
  if(nearGarage) return {id:'garage',name:'🏠 家園車庫／碼頭／機棚',quality:100,costMul:1};
  if(nearGas) return {id:'gas',name:'⛽ 加油站維修',quality:100,costMul:1};
  return {id:'roadside',name:'🧰 路邊應急維修',quality:72,costMul:0};
}
const REPAIR_COSTS={engine:{part:2,iron:2},oil:{part:1},coolant:{part:1,iron:1},
  tires:{part:1,hide:1},brakes:{part:1,iron:1},battery:{part:1,iron:1},body:{wood:3,iron:2}};
let repairKind=null;
function repairVehicleKind(){
  if(S.vehicle) return S.vehicle.kind;
  const near=nearestVehicleForStorage(); if(near) return near.kind;
  return repairKind||garageKind||'car';
}
function repairRender(){
  const kind=repairVehicleKind(); repairKind=kind;
  const v=vehicles.find(x=>x.kind===kind), model=vehicleModel(kind,S.vehicleSel[kind]);
  const h=healthForVehicle(v), ctx=repairContext();
  $('repairNote').innerHTML=`${model.icon} <b>${model.name}</b>・里程 ${h.odometer.toFixed(1)} km・小計 ${h.trip.toFixed(1)} km<br>`
    +`目前：<b>${ctx.name}</b>${ctx.id==='roadside'
      ?`（用維修包 🧰×1 + 改裝零件 ⚙️×1，最多修到 ${ctx.quality}%，目前維修包 ${S.inv.repairKit} 個）`
      :'（材料很便宜，修到 100%）'}${h.fuelLeak?'<br>💧 <b style="color:#ff9d9d">正在漏油，修引擎或車身可止漏</b>':''}`;
  $('repairList').innerHTML=VEHICLE_PARTS.map(part=>{
    const val=Math.round(h[part.id]);
    const cost=ctx.id==='roadside'?{repairKit:1,part:1}:REPAIR_COSTS[part.id];
    const done=val>=ctx.quality;
    return `<div class="craftRow"><div>${part.icon} <b>${part.name} ${val}%</b>
      <small>${part.desc}${val<35?'・⚠️ 故障燈已亮':''}</small>
      <div class="healthBar"><div style="width:${val}%"></div></div>
      ${!done?`<small>維修材料：${costText(cost)}</small>`:''}</div>
      ${done?'<button class="craftBtn owned" disabled>良好</button>'
        :`<button class="craftBtn" data-repair="${part.id}" ${canAfford(cost)?'':'disabled'}>維修</button>`}
      </div>`;
  }).join('')
  +`<div class="craftRow"><div>⛽ <b>加油（目前 ${Math.round(S.fuel)}%）</b><small>${ctx.id==='roadside'?'路邊不能加油，去加油站、碼頭或機棚':'車庫／碼頭／機棚／加油站免費加滿'}</small></div>
    <button class="craftBtn" id="refuelBtn" ${ctx.id==='roadside'||S.fuel>96?'disabled':''}>加滿油</button></div>`
  +`<div class="craftRow"><div>🧰 <b>做維修包</b><small>木材×2＋鐵料×1＋改裝零件×1，路上應急修車用（目前 ${S.inv.repairKit} 個）</small></div>
    <button class="craftBtn" id="craftRepairKit" ${canAfford({wood:2,iron:1,part:1})?'':'disabled'}>製作</button></div>`
  +`<div class="craftRow"><div>✨ <b>全車保養</b><small>${ctx.id==='roadside'?'路邊只能逐項應急；回車庫或加油站可全車保養':'機油、冷卻、輪胎、煞車、電瓶一次保養好，改裝零件×3'}</small></div>
    ${ctx.id==='roadside'?'<button class="craftBtn owned" disabled>回車庫</button>'
      :`<button class="craftBtn" id="fullService" ${canAfford({part:3})?'':'disabled'}>全車保養</button>`}</div>`;
  document.querySelectorAll('[data-repair]').forEach(b=>b.onclick=()=>{
    const part=b.dataset.repair;
    const cost=ctx.id==='roadside'?{repairKit:1,part:1}:REPAIR_COSTS[part];
    if(!canAfford(cost)) return;
    payCost(cost); h[part]=ctx.quality;
    if(part==='engine'||part==='body'){ h.fuelLeak=false;
      if(v.dash){ v.dash.broken=false; v.dash.leak=false; } }
    if(part==='battery'&&v.dash) v.dash.voltage=13.8;
    toast(`🔧 ${VEHICLE_PARTS.find(x=>x.id===part).name}修好了（${ctx.quality}%）`);
    beep(920,.18,'triangle',.09);
    netSend({type:'action',text:`${S.name} 修好了${model.name}的${VEHICLE_PARTS.find(x=>x.id===part).name} 🔧`});
    refreshHUD(); repairRender(); save(true);
  });
  const refuelBtn=$('refuelBtn');
  if(refuelBtn) refuelBtn.onclick=()=>{
    if(ctx.id==='roadside'){ toast('⛽ 路邊沒油可加，去加油站、碼頭或機棚'); return; }
    S.fuel=100; v._fuelWarned=false;
    toast('⛽ 油加滿了，免費'); beep(520,.2,'triangle',.08);
    repairRender(); save(true);
  };
  const kitBtn=$('craftRepairKit');
  if(kitBtn) kitBtn.onclick=()=>{
    if(!canAfford({wood:2,iron:1,part:1})) return;
    if(!canAddToBackpack('repairKit',1)){ toast(backpackFullHint()); return; }
    payCost({wood:2,iron:1,part:1}); S.inv.repairKit++;
    toast('🧰 維修包做好了，路上故障按 U 使用'); refreshHUD(); repairRender(); save(true);
  };
  const svc=$('fullService');
  if(svc) svc.onclick=()=>{
    if(!canAfford({part:3})) return;
    payCost({part:3});
    for(const id of ['oil','coolant','tires','brakes','battery']) h[id]=100;
    if(v.dash){ v.dash.broken=false; v.dash.leak=false; }
    h.trip=0; toast(`✨ ${model.name}全車保養完成，故障燈都熄了`);
    beep(980,.22,'triangle',.09); refreshHUD(); repairRender(); save(true);
  };
}
function openRepair(){ repairRender(); $('repairPanel').classList.remove('hidden'); }
function toggleEngine(){
  const v=S.vehicle; if(!v) return;
  const h=healthForVehicle(v);
  if(v.dash.engineOn){ v.dash.engineOn=false; toast('⏻ 引擎熄火'); engineSound(false); return; }
  if(S.fuel<=0){ toast('⛽ 沒油，發不動。去加油站或請夥伴送油'); beep(180,.2); return; }
  if(h.battery<12){ toast('🔋 電瓶沒電，發不動！按 U 用維修包或回車庫換電瓶',4200); beep(160,.3,'square',.07); return; }
  if(h.engine<8){ toast('🔥 引擎壞太嚴重，發不動！先按 U 維修',4200); return; }
  if(v.dash.broken){ toast('⚠️ 故障還沒修好，先按 U 用維修包或回車庫修',4200); return; }
  v.dash.engineOn=true;
  toast(h.battery<30?'🔋 勉強發動了…電瓶快不行，記得保養':'⏻ 引擎發動');
  beep(140,.35,'sawtooth',.08);
}

// ---------- navigation ----------
const NAV={dest:null,route:[],routeDist:0,remain:0,etaMin:0,instruction:'',arrow:'⬆️',
  nextTurnDist:0,lastCalc:0,arrived:false};
function navPois(){
  const pois=[
    {id:'home',icon:'🏠',name:'家／營火',x:campfirePos.x,z:campfirePos.z},
    {id:'garage',icon:'🚙',name:'車庫停車區',x:PARKING_POS.x,z:PARKING_POS.z},
    {id:'garden',icon:'🌱',name:'家園菜園',x:GARDEN_POS.x,z:GARDEN_POS.z},
    {id:'dock',icon:'⛵',name:'海灣碼頭／遊艇',x:DOCK_POS.x,z:DOCK_POS.z},
    {id:'hangar',icon:'🛩️',name:'機棚／跑道',x:HANGAR_POS.x,z:HANGAR_POS.z},
    ...ZONES.filter(z=>z.id!=='home').map(z=>({id:'zone-'+z.id,icon:'📍',name:z.name.replace(/^\S+\s/,''),x:z.x,z:z.z})),
    ...GAS_STATIONS.map((g,i)=>({id:'gas'+i,icon:'⛽',name:g.name,x:g.x,z:g.z})),
    ...BENCHES.map((b,i)=>({id:'bench'+i,icon:'🔫',name:b.name,x:b.x,z:b.z})),
  ];
  // partner: real remote first, else AI partner
  let partnerPos=null,partnerName='夥伴';
  remotes.forEach(av=>{ if(!partnerPos){ partnerPos=av.position; partnerName=av.userData.remoteName||'夥伴'; } });
  if(!partnerPos&&S.partnerAI&&partner.visible) partnerPos=partner.position;
  if(partnerPos) pois.push({id:'partner',icon:'💗',name:partnerName,x:partnerPos.x,z:partnerPos.z,partner:true});
  return pois;
}
// Road graph for route planning (ring + inter-zone roads + highway).
const NAV_GRAPH=(()=> {
  const nodes=[],index=new Map();
  const nodeId=(x,z)=>{
    const key=`${Math.round(x/4)},${Math.round(z/4)}`;
    if(index.has(key)) return index.get(key);
    const id=nodes.length; nodes.push({x,z,edges:[]}); index.set(key,id); return id;
  };
  const addLine=(pts,close=false)=>{
    const ids=pts.map(([x,z])=>nodeId(x,z));
    const pairs=ids.slice(0,-1).map((id,i)=>[id,ids[i+1]]);
    if(close&&ids.length>2) pairs.push([ids[ids.length-1],ids[0]]);
    for(const [a,b] of pairs){
      if(a===b) continue;
      const d=Math.hypot(nodes[a].x-nodes[b].x,nodes[a].z-nodes[b].z);
      if(!nodes[a].edges.some(e=>e.to===b)) nodes[a].edges.push({to:b,d});
      if(!nodes[b].edges.some(e=>e.to===a)) nodes[b].edges.push({to:a,d});
    }
  };
  const ring=[]; for(let i=0;i<48;i++){ const a=i/48*Math.PI*2; ring.push([Math.cos(a)*62,Math.sin(a)*52]); }
  addLine(ring,true);
  ROAD_LINES.forEach(line=>{
    const dense=[];
    for(let i=0;i<line.length-1;i++){
      const [ax,az]=line[i],[bx,bz]=line[i+1];
      const steps=Math.max(1,Math.ceil(Math.hypot(bx-ax,bz-az)/22));
      for(let sIdx=0;sIdx<steps;sIdx++) dense.push([ax+(bx-ax)*sIdx/steps,az+(bz-az)*sIdx/steps]);
    }
    dense.push(line[line.length-1]); addLine(dense);
  });
  addLine(HIGHWAY.filter((_,i)=>i%4===0),true);
  addLine(HIGHWAY2.filter((_,i)=>i%5===0),true);
  for(const line of [[[206,-4],[308,-2],[402,-2]],[[-206,6],[-308,4],[-402,4]],
                     [[-4,-192],[-2,-296],[0,-388]],[[8,192],[10,296],[12,388]]])
    addLine(line);
  for(const line of [[[62,0],[130,-6],[206,-4]],[[-62,0],[-132,10],[-206,6]],
                     [[0,-52],[-8,-126],[-4,-192]],[[6,52],[14,128],[8,192]]]) addLine(line);
  // junctions: connect nearby nodes so lines actually join up
  for(let i=0;i<nodes.length;i++) for(let j=i+1;j<nodes.length;j++){
    const d=Math.hypot(nodes[i].x-nodes[j].x,nodes[i].z-nodes[j].z);
    if(d<20&&!nodes[i].edges.some(e=>e.to===j)){
      nodes[i].edges.push({to:j,d}); nodes[j].edges.push({to:i,d});
    }
  }
  return nodes;
})();
function nearestNavNode(x,z){
  let best=0,bd=1e18;
  NAV_GRAPH.forEach((n,i)=>{ const d=(n.x-x)**2+(n.z-z)**2; if(d<bd){bd=d;best=i;} });
  return best;
}
function planRoute(fromX,fromZ,dest){
  // Boats/planes navigate straight-line (sea / air); land vehicles use roads.
  if(S.vehicle&&(S.vehicle.kind==='boat'||S.vehicle.kind==='plane')){
    const pts=[{x:fromX,z:fromZ}];
    const d=Math.hypot(dest.x-fromX,dest.z-fromZ);
    const steps=Math.max(1,Math.floor(d/60));
    for(let i=1;i<steps;i++) pts.push({x:fromX+(dest.x-fromX)*i/steps,z:fromZ+(dest.z-fromZ)*i/steps});
    pts.push({x:dest.x,z:dest.z});
    return pts;
  }
  const start=nearestNavNode(fromX,fromZ), goal=nearestNavNode(dest.x,dest.z);
  const dist=new Array(NAV_GRAPH.length).fill(Infinity);
  const prev=new Array(NAV_GRAPH.length).fill(-1);
  const done=new Array(NAV_GRAPH.length).fill(false);
  dist[start]=Math.hypot(NAV_GRAPH[start].x-fromX,NAV_GRAPH[start].z-fromZ);
  for(let iter=0;iter<NAV_GRAPH.length;iter++){
    let u=-1,best=Infinity;
    for(let i=0;i<dist.length;i++) if(!done[i]&&dist[i]<best){best=dist[i];u=i;}
    if(u<0||u===goal) break;
    done[u]=true;
    for(const e of NAV_GRAPH[u].edges)
      if(dist[u]+e.d<dist[e.to]){ dist[e.to]=dist[u]+e.d; prev[e.to]=u; }
  }
  if(!isFinite(dist[goal])) return [{x:fromX,z:fromZ},{x:dest.x,z:dest.z}];
  const ids=[]; let cur=goal;
  while(cur!==-1){ ids.unshift(cur); if(cur===start) break; cur=prev[cur]; }
  const pts=[{x:fromX,z:fromZ},...ids.map(id=>({x:NAV_GRAPH[id].x,z:NAV_GRAPH[id].z})),
    {x:dest.x,z:dest.z}];
  // simplify near-duplicates
  return pts.filter((pt,i)=>i===0||Math.hypot(pt.x-pts[i-1].x,pt.z-pts[i-1].z)>4);
}
function routeLength(pts){
  let d=0; for(let i=1;i<pts.length;i++) d+=Math.hypot(pts[i].x-pts[i-1].x,pts[i].z-pts[i-1].z);
  return d;
}
function setDestination(dest,announce=true){
  NAV.dest=dest; NAV.arrived=false;
  NAV.route=planRoute(player.position.x,player.position.z,dest);
  NAV.routeDist=routeLength(NAV.route); NAV.remain=NAV.routeDist;
  NAV.lastCalc=performance.now();
  updateNav(true);
  renderNavPois();
  if(announce) toast(`🧭 導航到 ${dest.icon||'📍'} ${dest.name}，約 ${Math.round(NAV.routeDist)} 公尺`,4200);
  beep(880,.14,'triangle',.07);
}
function cancelNavigation(){
  NAV.dest=null; NAV.route=[]; NAV.instruction='';
  $('navHud').classList.add('hidden'); renderNavPois();
}
function headingDeg(rotY){ return ((Math.atan2(Math.sin(rotY),Math.cos(rotY))*180/Math.PI)+360)%360; }
function compassName(deg){
  return ['北','東北','東','東南','南','西南','西','西北'][Math.round(deg/45)%8];
}
function updateNav(force=false){
  if(!NAV.dest){ $('navHud').classList.add('hidden'); return; }
  const now=performance.now();
  const dest=NAV.dest;
  if(dest.partner){ const p=navPois().find(x=>x.id==='partner');
    if(p){ dest.x=p.x; dest.z=p.z; } }
  const directDist=Math.hypot(dest.x-player.position.x,dest.z-player.position.z);
  // reroute when off-route / partner moved / periodically while moving
  let offRoute=Infinity;
  for(const pt of NAV.route) offRoute=Math.min(offRoute,
    Math.hypot(pt.x-player.position.x,pt.z-player.position.z));
  if(force||offRoute>42||(dest.partner&&now-NAV.lastCalc>6000)){
    NAV.route=planRoute(player.position.x,player.position.z,dest);
    NAV.routeDist=routeLength(NAV.route); NAV.lastCalc=now;
  }
  // progress: nearest route point, remaining = from there to end
  let nearestI=0,nearestD=Infinity;
  NAV.route.forEach((pt,i)=>{ const d=Math.hypot(pt.x-player.position.x,pt.z-player.position.z);
    if(d<nearestD){nearestD=d;nearestI=i;} });
  let remain=nearestD;
  for(let i=nearestI+1;i<NAV.route.length;i++)
    remain+=Math.hypot(NAV.route[i].x-NAV.route[i-1].x,NAV.route[i].z-NAV.route[i-1].z);
  NAV.remain=Math.min(remain,Math.max(directDist,remain*.98));
  const speedMs=S.vehicle?Math.max(6,Math.abs(S.vehicle.speed)):5;
  NAV.etaMin=NAV.remain/speedMs/60;
  if(directDist<13&&!NAV.arrived){
    NAV.arrived=true; NAV.instruction='🎉 已到達目的地'; NAV.arrow='🏁';
    toast(`🏁 已到達 ${dest.icon||''} ${dest.name}`,4200); beep(1040,.25,'triangle',.09);
  } else if(!NAV.arrived){
    // next meaningful turn along the route
    const heading=S.vehicle?S.vehicle.group.rotation.y:player.rotation.y;
    let instruction='⬆️ 沿路線直行',arrow='⬆️',turnDist=NAV.remain;
    for(let i=Math.max(1,nearestI);i<NAV.route.length-1;i++){
      const a=NAV.route[i-1],b=NAV.route[i],c=NAV.route[i+1];
      const ang1=Math.atan2(b.x-a.x,b.z-a.z),ang2=Math.atan2(c.x-b.x,c.z-b.z);
      let diff=ang2-ang1;
      while(diff>Math.PI)diff-=Math.PI*2; while(diff<-Math.PI)diff+=Math.PI*2;
      const dToTurn=Math.hypot(b.x-player.position.x,b.z-player.position.z);
      if(Math.abs(diff)>.55&&dToTurn>10){
        turnDist=dToTurn;
        if(diff>.55){ instruction='↪️ 前方右轉'; arrow='↪️'; }
        else { instruction='↩️ 前方左轉'; arrow='↩️'; }
        break;
      }
    }
    if(turnDist===NAV.remain){
      // no turn ahead: point relative to destination bearing
      const bearing=Math.atan2(dest.x-player.position.x,dest.z-player.position.z);
      let rel=bearing-heading;
      while(rel>Math.PI)rel-=Math.PI*2; while(rel<-Math.PI)rel+=Math.PI*2;
      if(rel>.6){ instruction='↪️ 向右前方前進'; arrow='↪️'; }
      else if(rel<-.6){ instruction='↩️ 向左前方前進'; arrow='↩️'; }
      else if(Math.abs(rel)>2.6){ instruction='🔄 掉頭往回走'; arrow='🔄'; }
    }
    NAV.instruction=instruction; NAV.arrow=arrow; NAV.nextTurnDist=turnDist;
  }
  $('navHud').classList.remove('hidden');
  $('navArrow').textContent=NAV.arrow;
  $('navInstruction').textContent=NAV.instruction
    +(NAV.arrived?'':`・${Math.round(NAV.nextTurnDist)}m`);
  $('navSub').textContent=`${dest.icon||'📍'} ${dest.name}・剩 ${Math.round(NAV.remain)}m`
    +`・約 ${NAV.etaMin<1?'不到 1':Math.ceil(NAV.etaMin)} 分鐘`;
  const st=$('navMapStatus');
  if(st) st.textContent=`🧭 導航中：${dest.name}，剩 ${Math.round(NAV.remain)}m，${NAV.instruction}`;
}
function renderNavPois(){
  const el=$('navPoiList'); if(!el) return;
  el.innerHTML=navPois().map(p=>
    `<button data-nav-poi="${p.id}" class="${NAV.dest?.id===p.id?'sel':''}">${p.icon} ${p.name}</button>`).join('')
    +(NAV.dest?'<button class="cancel" data-nav-cancel="1">✕ 取消導航</button>':'');
  el.querySelectorAll('[data-nav-poi]').forEach(b=>b.onclick=()=>{
    const poi=navPois().find(x=>x.id===b.dataset.navPoi);
    if(poi) setDestination({...poi});
  });
  el.querySelectorAll('[data-nav-cancel]').forEach(b=>b.onclick=()=>cancelNavigation());
}
// Big clear in-car nav screen: same topographic map as the big map.
function drawNavScreen(canvas){
  if(!canvas) return;
  const x=canvas.getContext('2d'),W=canvas.width,H=canvas.height;
  const scale=(Math.min(W,H)/2-14)/WORLD_R;
  drawMapScene(x,W,H,0,10,scale,1.15,true);
  x.fillStyle='rgba(4,20,36,.92)'; x.fillRect(0,0,W,58);
  x.fillStyle='#fff'; x.textAlign='left';
  x.font='bold 27px "Noto Sans TC",sans-serif';
  x.fillText(NAV.dest?`${NAV.arrow} ${NAV.instruction.replace(/^\S+\s/,'')} ${NAV.arrived?'':Math.round(NAV.nextTurnDist)+'m'}`
    :'🧭 按 M 選目的地導航',16,38);
  if(NAV.dest){ x.font='bold 19px "Noto Sans TC",sans-serif'; x.fillStyle='#bfeaff';
    x.fillText(`${NAV.dest.name}・剩 ${Math.round(NAV.remain)}m・約 ${Math.ceil(NAV.etaMin)} 分鐘`,16,H-14); }
}

// ---------- 擬真儀表板（汽車 / 遊艇 / 飛機） ----------
function gaugeDial(x,cx,cy,r,value,max,label,unit,redFrom=null,ticks=6){
  x.save();
  x.fillStyle='#10151d'; x.strokeStyle='#4a5568'; x.lineWidth=3;
  x.beginPath(); x.arc(cx,cy,r,0,6.29); x.fill(); x.stroke();
  const a0=Math.PI*.78,a1=Math.PI*2.22;
  if(redFrom!==null){
    x.strokeStyle='#ff3b30'; x.lineWidth=7; x.beginPath();
    x.arc(cx,cy,r-8,a0+(a1-a0)*redFrom/max,a1); x.stroke();
  }
  x.fillStyle='#dbeafe'; x.font=`bold ${Math.max(13,r*.17)}px sans-serif`; x.textAlign='center';
  for(let i=0;i<=ticks;i++){
    const v=max*i/ticks,a=a0+(a1-a0)*i/ticks;
    const tx=cx+Math.cos(a)*(r-24),ty=cy+Math.sin(a)*(r-24);
    x.fillText(String(Math.round(v)),tx,ty+5);
    x.strokeStyle='#9fb4c4'; x.lineWidth=2; x.beginPath();
    x.moveTo(cx+Math.cos(a)*(r-10),cy+Math.sin(a)*(r-10));
    x.lineTo(cx+Math.cos(a)*(r-16),cy+Math.sin(a)*(r-16)); x.stroke();
  }
  const a=a0+(a1-a0)*clamp(value/max,0,1);
  x.strokeStyle='#ffd166'; x.lineWidth=5; x.lineCap='round'; x.beginPath();
  x.moveTo(cx-Math.cos(a)*r*.18,cy-Math.sin(a)*r*.18);
  x.lineTo(cx+Math.cos(a)*(r-18),cy+Math.sin(a)*(r-18)); x.stroke();
  x.fillStyle='#ffd166'; x.beginPath(); x.arc(cx,cy,8,0,6.29); x.fill();
  x.fillStyle='#fff'; x.font=`bold ${Math.max(15,r*.2)}px "Noto Sans TC",sans-serif`;
  x.fillText(label,cx,cy+r*.48);
  x.fillStyle='#9fd8ff'; x.font=`bold ${Math.max(13,r*.16)}px sans-serif`;
  x.fillText(unit,cx,cy+r*.72);
  x.restore();
}
function smallGauge(x,cx,cy,r,value,min,max,label,fmt){
  x.save();
  x.fillStyle='#10151d'; x.strokeStyle='#4a5568'; x.lineWidth=2.5;
  x.beginPath(); x.arc(cx,cy,r,0,6.29); x.fill(); x.stroke();
  const a0=Math.PI*.8,a1=Math.PI*2.2;
  const a=a0+(a1-a0)*clamp((value-min)/(max-min),0,1);
  x.strokeStyle='#5ff2c0'; x.lineWidth=4; x.lineCap='round'; x.beginPath();
  x.moveTo(cx,cy); x.lineTo(cx+Math.cos(a)*(r-12),cy+Math.sin(a)*(r-12)); x.stroke();
  x.fillStyle='#fff'; x.font=`bold ${Math.max(13,r*.3)}px "Noto Sans TC",sans-serif`; x.textAlign='center';
  x.fillText(label,cx,cy+r*.55);
  x.fillStyle='#ffd98a'; x.font=`bold ${Math.max(13,r*.3)}px sans-serif`;
  x.fillText(fmt(value),cx,cy+r*.88);
  x.restore();
}
function drawCluster(v){
  const canvas=$('clusterCanvas'); if(!canvas||!v) return;
  const x=canvas.getContext('2d'),W=canvas.width,H=canvas.height;
  const night=sun.intensity<.45;
  const grad=x.createLinearGradient(0,0,0,H);
  grad.addColorStop(0,night?'#1a2436':'#263142'); grad.addColorStop(1,'#0a0f16');
  x.fillStyle=grad; x.fillRect(0,0,W,H);
  const h=healthForVehicle(v), d=v.dash;
  const heading=headingDeg(v.group.rotation.y);
  x.textAlign='center';
  if(v.kind==='plane'){
    const kt=Math.abs(v.speed)*1.944;
    gaugeDial(x,118,150,104,kt,160,'空速','節 kt',135,8);
    // attitude indicator
    x.save(); x.beginPath(); x.arc(320,150,104,0,6.29); x.clip();
    x.translate(320,150); x.rotate(-(v.roll||0));
    const pitchPx=clamp((v.pitch||0)*160,-70,70);
    x.fillStyle='#3d8fc4'; x.fillRect(-130,-130+pitchPx,260,130);
    x.fillStyle='#8a5f33'; x.fillRect(-130,pitchPx,260,130);
    x.strokeStyle='#fff'; x.lineWidth=3; x.beginPath();
    x.moveTo(-130,pitchPx); x.lineTo(130,pitchPx); x.stroke();
    x.restore();
    x.strokeStyle='#4a5568'; x.lineWidth=3; x.beginPath(); x.arc(320,150,104,0,6.29); x.stroke();
    x.strokeStyle='#ffd166'; x.lineWidth=6; x.lineCap='round'; x.beginPath();
    x.moveTo(258,150); x.lineTo(300,150); x.lineTo(320,162); x.lineTo(340,150); x.lineTo(382,150); x.stroke();
    x.fillStyle='#fff'; x.font='bold 19px "Noto Sans TC",sans-serif';
    x.fillText('姿態儀',320,238);
    gaugeDial(x,522,150,104,(v.alt||0)*3.281,1000,'高度','英尺 ft',null,5);
    smallGauge(x,118,292,38,(v.vy||0)*196.85,-1000,1000,'升降',val=>Math.round(val)+'');
    smallGauge(x,238,292,38,heading,0,360,'航向',()=>compassName(heading)+' '+Math.round(heading)+'°');
    smallGauge(x,358,292,38,d.rpm/1000,0,3,'轉速',()=>Math.round(d.rpm)+'');
    smallGauge(x,478,292,38,S.fuel,0,100,'油量',val=>Math.round(val)+'%');
    x.fillStyle='#bfeaff'; x.font='bold 17px "Noto Sans TC",sans-serif';
    x.fillText(`襟翼 ${v.flaps||0}°・起落架 ${v.gearDown?'已放下':'已收起'}・${d.engineOn?'引擎運轉':'引擎熄火'}`,320,24);
  } else if(v.kind==='boat'){
    const knots=Math.abs(v.speed)*1.944;
    gaugeDial(x,150,155,118,knots,40,'船速','節 kt',32,8);
    gaugeDial(x,490,155,118,d.rpm/1000,5,'引擎轉速','x1000 rpm',4.2,5);
    // compass tape
    x.fillStyle='#10151d'; x.fillRect(238,42,164,64);
    x.strokeStyle='#4a5568'; x.strokeRect(238,42,164,64);
    x.fillStyle='#fff'; x.font='bold 30px sans-serif';
    x.fillText(compassName(heading),320,72);
    x.fillStyle='#9fd8ff'; x.font='bold 19px sans-serif';
    x.fillText(Math.round(heading)+'°',320,98);
    smallGauge(x,150,292,38,S.fuel,0,100,'油量',val=>Math.round(val)+'%');
    smallGauge(x,270,292,38,d.temp,40,130,'水溫',val=>Math.round(val)+'°C');
    smallGauge(x,390,292,38,v.depth??9,0,15,'水深',val=>val.toFixed(1)+'m');
    smallGauge(x,510,292,38,d.voltage,9,16,'電瓶',val=>val.toFixed(1)+'V');
  } else {
    const kmh=Math.abs(v.speed)*3.6;
    const maxKmh=v.kind==='truck'?140:200;
    gaugeDial(x,150,155,118,d.dispSpeed,maxKmh,'時速','km/h',maxKmh*.82,10);
    gaugeDial(x,490,155,118,d.dispRpm/1000,v.kind==='moto'?10:8,'轉速','x1000 rpm',
      v.kind==='moto'?8.5:6.5,v.kind==='moto'?10:8);
    smallGauge(x,150,292,38,S.fuel,0,100,'油量',val=>Math.round(val)+'%');
    smallGauge(x,270,292,38,d.temp,40,130,'水溫',val=>Math.round(val)+'°C');
    smallGauge(x,390,292,38,d.voltage,9,16,'電瓶',val=>val.toFixed(1)+'V');
    // gear + odometer digital
    x.fillStyle='#10151d'; x.fillRect(452,254,116,76);
    x.strokeStyle='#4a5568'; x.strokeRect(452,254,116,76);
    x.fillStyle='#ffd166'; x.font='bold 40px sans-serif';
    x.fillText(v.speed<-.3?'R':d.engineOn?(Math.abs(v.speed)>.3?'D':'N'):'P',510,300);
    x.fillStyle='#bfeaff'; x.font='bold 15px sans-serif';
    x.fillText(h.odometer.toFixed(1)+' km',510,322);
  }
  // warning lights row (DOM, big readable text)
  const warns=warningLightsFor(v);
  const wl=$('warningLights');
  const sig=warns.map(w=>w.label+w.level).join('|')+(d.engineOn?'on':'off');
  if(wl.dataset.sig!==sig){
    wl.dataset.sig=sig;
    wl.innerHTML=warns.length
      ? warns.map(w=>`<span class="warnLight ${w.level}">${w.icon} ${w.label}</span>`).join('')
      : '<span class="warnLight ok">✅ 車況良好</span>';
  }
  $('btnEngine').classList.toggle('on',!!d.engineOn);
  $('btnEngine').textContent=d.engineOn?'⏻ 熄火':'⏻ 發動';
  $('btnSeatbelt').classList.toggle('on',!!S.seatbelt);
  $('btnSeatbelt').textContent=S.seatbelt?'💺 安全帶已繫':'💺 繫安全帶';
  $('btnHazard').classList.toggle('on',!!S.hazard);
}

// ---------- 身體模擬：吃喝拉撒 / 洗澡 / 健身 / 睡覺 ----------
const BODY_NEEDS=[
  {id:'hp',icon:'❤️',name:'血條'},
  {id:'hunger',icon:'🍗',name:'飽食'},
  {id:'thirst',icon:'💧',name:'口渴'},
  {id:'toiletNeed',icon:'🚽',name:'廁所'},
  {id:'hygiene',icon:'🛁',name:'清潔'},
  {id:'energy',icon:'😴',name:'精力'},
];
function bodyMood(){
  const hasInjury=S.injuries&&Object.values(S.injuries).some(v=>v>0);
  const inj=hasInjury&&typeof injuryList==='function'?injuryList():[];
  if(inj.length) return {icon:inj[0].icon,
    text:inj.map(i=>i.name).join('、')+'，快治療（按 O）'};
  const worst=Math.min(S.hp,S.hunger,S.thirst,S.toiletNeed,S.hygiene,S.energy);
  if(S.hp<30) return {icon:'🤕',text:'身體很不舒服，快吃東西休息'};
  if(S.thirst<25) return {icon:'🥵',text:'很渴，快喝水'};
  if(S.toiletNeed<25) return {icon:'😖',text:'憋不住了，快去廁所'};
  if(S.hunger<25) return {icon:'😫',text:'肚子很餓，快吃東西'};
  if(S.energy<25) return {icon:'🥱',text:'很累，想睡覺'};
  if(S.hygiene<30) return {icon:'🤢',text:'身上髒髒的，想洗澡'};
  if(worst<55) return {icon:'😐',text:'有點累，照顧一下身體'};
  return {icon:'😊',text:'身體狀況良好'};
}
const bodyIcon=()=>bodyMood().icon;
function staminaMax(){
  const needPenalty=(S.thirst<30?18:0)+(S.hunger<30?14:0)
    +(S.energy<30?22:0)+(S.toiletNeed<25?12:0)+(S.hygiene<25?8:0);
  return clamp(70+S.fitness*.7-needPenalty,25,140);
}
function drinkWater(){
  if(S.inv.waterBottle<=0){
    // drink straight from lake/sea shore or sink when nearby
    const nearWater=waterAt(player.position.x,player.position.z)
      ||Math.hypot(player.position.x-LAKE.x,player.position.z-LAKE.z)<LAKE.r+5
      ||BODY_FACILITIES.some(f=>f.kind==='sink'
        &&Math.hypot(player.position.x-f.x,player.position.z-f.z)<3.4);
    if(!nearWater){ toast('💧 沒水瓶了，去湖邊或洗手台裝水（按 O 看身體）'); return false; }
    S.thirst=clamp(S.thirst+55,0,100);
    toast('💧 直接喝水，解渴了'); beep(620,.14,'sine',.07);
    refreshHUD(); save(); return true;
  }
  S.inv.waterBottle--;
  S.thirst=clamp(S.thirst+62,0,100);
  S.toiletNeed=clamp(S.toiletNeed-7,0,100);
  toast(`💧 喝了一瓶水，不渴了（剩 ${S.inv.waterBottle} 瓶）`);
  beep(620,.14,'sine',.07); refreshHUD(); save(); return true;
}
function fillWaterBottles(){
  const added=addToBackpack('waterBottle',3);
  if(added>0){ toast(`💧 水瓶裝滿 +${added}（共 ${S.inv.waterBottle} 瓶）`);
    beep(700,.14,'sine',.07); refreshHUD(); save(); }
  else toast(backpackFullHint());
  return added;
}
function useToilet(){
  S.toiletNeed=100; S.hygiene=clamp(S.hygiene-6,0,100);
  toast('🚽 上完廁所，舒服多了。記得去洗手台洗手');
  beep(480,.18,'sine',.06); refreshHUD(); save(true);
}
function takeShower(){
  S.hygiene=100; S.energy=clamp(S.energy+10,0,100);
  S.hp=clamp(S.hp+4,0,100);
  toast('🚿 洗完澡，乾乾淨淨、神清氣爽');
  beep(760,.2,'sine',.07); refreshHUD(); save(true);
}
function washHands(){
  S.hygiene=clamp(S.hygiene+22,0,100);
  toast('🚰 洗好手了'); beep(680,.12,'sine',.06); refreshHUD(); save();
}
function sleepNow(){
  const hours=S.energy<35?6:3;
  S.energy=100; S.hp=clamp(S.hp+26,0,100);
  S.hunger=clamp(S.hunger-16,0,100); S.thirst=clamp(S.thirst-18,0,100);
  S.toiletNeed=clamp(S.toiletNeed-22,0,100); S.hygiene=clamp(S.hygiene-6,0,100);
  S.time+=hours;
  if(S.time>=24){ S.time-=24; S.day++; }
  toast(`😴 睡了 ${hours} 小時，精力全滿（第 ${S.day} 天 ${Math.floor(S.time)} 點）`);
  beep(520,.25,'sine',.07); refreshHUD(); save(true);
}
let workoutCooldownUntil=0;
function workout(kind='treadmill'){
  if(performance.now()<workoutCooldownUntil){
    toast('🏋️ 剛運動完，休息一下再練'); return;
  }
  if(S.energy<18){ toast('🥱 太累了，先睡覺再健身'); return; }
  if(S.thirst<18){ toast('🥵 太渴了，先喝水再健身'); return; }
  workoutCooldownUntil=performance.now()+45000;
  const gain=kind==='benchPress'?2.2:kind==='dumbbells'?1.8:2.6;
  const before=S.fitness;
  S.fitness=clamp(S.fitness+gain,0,100);
  S.energy=clamp(S.energy-14,0,100);
  S.thirst=clamp(S.thirst-12,0,100);
  S.hunger=clamp(S.hunger-9,0,100);
  S.hygiene=clamp(S.hygiene-13,0,100);
  S.stamina=clamp(S.stamina-30,0,staminaMax());
  const tierBefore=Math.floor(before/25),tierAfter=Math.floor(S.fitness/25);
  toast(`🏋️ 健身完成！健身等級 ${Math.round(S.fitness)}/100`
    +(tierAfter>tierBefore?'，體力、跑速和背包空間都變好了！':'，記得喝水洗澡'),4600);
  beep(880,.2,'triangle',.09);
  netSend({type:'action',text:`${S.name} 健身了，健身等級 ${Math.round(S.fitness)} 🏋️`});
  refreshHUD(); save(true);
}
function nearestBodyFacility(){
  let best=null,bd=3.6;
  for(const f of BODY_FACILITIES){
    const d=Math.hypot(player.position.x-f.x,player.position.z-f.z);
    if(d<bd){ bd=d; best=f; }
  }
  if(best) return best;
  for(const p of placed){
    if(!['toilet','shower','sink','treadmill','benchPress','dumbbells'].includes(p.type)) continue;
    const d=dist2D(player.position,p.group.position);
    if(d<bd){ bd=d; best={kind:p.type,icon:BUILD_DEFS[p.type].icon,
      name:BUILD_DEFS[p.type].name,x:p.group.position.x,z:p.group.position.z}; }
  }
  return best;
}
function bodyRender(){
  const mood=bodyMood();
  $('bodyList').innerHTML=
    `<div class="craftRow"><div>${mood.icon} <b>${mood.text}</b>
      <small>健身等級 ${Math.round(S.fitness)}/100・體力上限 ${Math.round(staminaMax())}
      ・背包負重加成 +${Math.floor(S.fitness/25)*5} 格・水瓶 ${S.inv.waterBottle} 瓶</small></div></div>`
    +BODY_NEEDS.map(n=>{
      const val=Math.round(S[n.id]);
      return `<div class="craftRow"><div>${n.icon} <b>${n.name} ${val}%</b>
        <div class="healthBar"><div style="width:${val}%"></div></div></div></div>`;
    }).join('')
    +injuryList().map(i=>`<div class="craftRow"><div>${i.icon} <b>${i.name}（${i.level} 級）</b>
      <small>用${i.treat}治療，目前有 ${S.inv[INJURY_DEFS[i.id].item]} 個；工作台按 C 便宜製作</small></div>
      <button class="craftBtn" data-treat="${i.id}">治療</button></div>`).join('')
    +(S.dropBag?`<div class="craftRow"><div>🎒 <b>掉落包在地圖上</b>
      <small>剩 ${Math.max(0,Math.round((S.dropBag.expiresAt-Date.now())/60000))} 分鐘消失，回去按 E 撿回</small></div>
      <button class="craftBtn" data-body="dropbag">導航過去</button></div>`:'')
    +`<div class="craftRow"><div>🍽️ <b>吃東西</b><small>吃背包裡最好的食物（Q）</small></div>
      <button class="craftBtn" data-body="eat">吃</button></div>
     <div class="craftRow"><div>💧 <b>喝水</b><small>喝一瓶水解渴；湖邊／洗手台可裝水</small></div>
      <div><button class="craftBtn" data-body="drink">喝水</button>
      <button class="craftBtn" data-body="fill">裝水</button></div></div>
     <div class="craftRow"><div>🚽 <b>上廁所</b><small>去家裡浴室或自己蓋的馬桶旁按 E</small></div>
      <button class="craftBtn" data-body="toilet">找廁所導航</button></div>
     <div class="craftRow"><div>🚿 <b>洗澡</b><small>去家裡淋浴間或自己蓋的淋浴間旁按 E</small></div>
      <button class="craftBtn" data-body="shower">找浴室導航</button></div>
     <div class="craftRow"><div>🏋️ <b>健身</b><small>家園健身角／小鎮健身房：跑步機、臥推、啞鈴</small></div>
      <button class="craftBtn" data-body="gym">找健身房導航</button></div>
     <div class="craftRow"><div>😴 <b>睡覺</b><small>補滿精力、回血，時間往前走幾小時</small></div>
      <button class="craftBtn" data-body="sleep">睡覺</button></div>`;
  document.querySelectorAll('[data-treat]').forEach(b=>b.onclick=()=>{
    treatInjury(b.dataset.treat); bodyRender(); });
  document.querySelectorAll('[data-body]').forEach(b=>b.onclick=()=>{
    const act=b.dataset.body;
    if(act==='eat') eat();
    else if(act==='drink') drinkWater();
    else if(act==='fill') fillWaterBottles();
    else if(act==='sleep') sleepNow();
    else if(act==='toilet') setDestination({id:'bathroom',icon:'🚽',name:'家裡浴室',x:-10.5,z:-7.5});
    else if(act==='shower') setDestination({id:'bathroom',icon:'🚿',name:'家裡浴室',x:-12.6,z:-7.5});
    else if(act==='dropbag'&&S.dropBag) setDestination({id:'dropbag',icon:'🎒',name:'掉落包',x:S.dropBag.x,z:S.dropBag.z});
    else if(act==='gym') setDestination({id:'gym',icon:'🏋️',name:'家園健身角',x:12.8,z:14.6});
    bodyRender();
  });
}
function openBody(){ bodyRender(); $('bodyPanel').classList.remove('hidden'); }

// ---------- 受傷 / 死亡掉落 / 拋錨 ----------
const INJURY_DEFS={
  bleeding:{icon:'🩸',name:'流血',item:'bandage',treat:'繃帶'},
  fracture:{icon:'🦴',name:'骨折',item:'splint',treat:'夾板'},
  burn:{icon:'🔥',name:'燒傷',item:'medicine',treat:'藥膏藥丸'},
};
function injuryList(){
  return Object.entries(S.injuries||{}).filter(([,v])=>v>0)
    .map(([k,v])=>({...INJURY_DEFS[k],id:k,level:v}));
}
function injure(kind,amount=1,reason=''){
  if(!INJURY_DEFS[kind]) return;
  const before=S.injuries[kind]||0;
  S.injuries[kind]=clamp(before+amount,0,3);
  if(S.injuries[kind]>before){
    const d=INJURY_DEFS[kind];
    toast(`${d.icon} 你${d.name}了${reason?`（${reason}）`:''}！用${d.treat}治療（工作台可做，按 O 看身體）`,5200);
    beep(220,.3,'square',.09);
    netSend({type:'action',text:`${S.name} ${d.name}了 ${d.icon}，需要${d.treat}`});
    refreshHUD(); save(true);
  }
}
function hurtPlayer(dmg,reason='',injuryKind=null,injuryChance=.5){
  if(dmg<=0) return;
  S.hp=clamp(S.hp-dmg,0,100);
  toast(`🤕 ${reason}，生命 -${Math.round(dmg)}`,3600);
  beep(180,.25,'square',.09);
  if(injuryKind&&Math.random()<injuryChance) injure(injuryKind,1,reason);
  refreshHUD();
  if(S.hp<=0) die(reason);
}
function treatInjury(kind){
  const d=INJURY_DEFS[kind];
  if(!d||!(S.injuries[kind]>0)){ toast('🩹 這個傷已經好了'); return false; }
  if(S.inv[d.item]<=0){ toast(`${d.icon} 沒有${d.treat}，去工作台便宜做（按 C）`); return false; }
  S.inv[d.item]--;
  S.injuries[kind]=Math.max(0,S.injuries[kind]-1);
  S.hp=clamp(S.hp+(kind==='burn'?14:10),0,100);
  toast(S.injuries[kind]>0
    ?`${d.icon} ${d.name}好一點了，還需要再治療`
    :`✅ ${d.name}治好了，舒服多了`);
  beep(820,.18,'triangle',.08); refreshHUD(); save(true); return true;
}
function injurySpeedFactor(){
  let f=1;
  if(S.injuries.fracture>0) f*=.55;
  if(S.injuries.bleeding>0) f*=.88;
  if(S.injuries.burn>0) f*=.92;
  return f;
}
// death: drop backpack bag at spot for 1 real hour, respawn at own bed
let dropBagMesh=null, remoteDropBag=null;
function dropBagVisual(bag,remote=false){
  const g=new THREE.Group();
  const sack=sph(.55,new THREE.MeshStandardMaterial({color:remote?0x7a4fa3:0xb98a58,roughness:.95}),0,.5,0);
  sack.scale.set(1,1.15,1); g.add(sack);
  g.add(cyl(.16,.24,.3,M.woodDark,0,1.18,0,8));
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(.32,.5,7,10,1,true),
    new THREE.MeshBasicMaterial({color:0xffd98a,transparent:true,opacity:.2,side:THREE.DoubleSide,depthWrite:false}));
  beam.position.y=3.5; g.add(beam);
  const label=nameSprite(remote?`🎒 ${bag.owner||'夥伴'}的掉落包`:'🎒 我的掉落包','#ffd98a');
  label.scale.set(2.6,.65,1); label.position.y=2.1; g.add(label);
  g.position.set(bag.x,groundH(bag.x,bag.z),bag.z);
  scene.add(g); return g;
}
function refreshDropBagVisual(){
  if(dropBagMesh){ scene.remove(dropBagMesh); dropBagMesh=null; }
  if(S.dropBag&&S.dropBag.expiresAt>Date.now())
    dropBagMesh=dropBagVisual(S.dropBag);
  else if(S.dropBag&&S.dropBag.expiresAt<=Date.now()){
    S.dropBag=null; toast('🎒 掉落包超過 1 小時，已經消失了…',4600); save(true);
  }
}
function respawnPoint(){
  const bed=placed.find(p=>p.type==='bed');
  if(bed) return {x:bed.group.position.x+1.2,z:bed.group.position.z,bed:true};
  return {x:0,z:2,bed:false};
}
function die(reason=''){
  const spot={x:player.position.x,z:player.position.z};
  const items={};
  for(const [k,v] of Object.entries(S.inv)) if(v>0){ items[k]=v; S.inv[k]=0; }
  if(Object.keys(items).length){
    S.dropBag={x:+spot.x.toFixed(1),z:+spot.z.toFixed(1),items,
      expiresAt:Date.now()+3600_000,owner:S.name};
    refreshDropBagVisual();
    netSend({type:'dropbag',bag:S.dropBag,
      text:`${S.name} 出事了，背包掉在原地 🎒（1 小時內可撿回，夥伴也能幫忙守／撿）`});
  }
  S.vehicle=null; player.visible=true;
  stance='stand'; adsTouch=false; sprintTouch=false; vy=0; airborne=false;
  S.hp=60; S.hunger=Math.max(S.hunger,45); S.thirst=Math.max(S.thirst,45);
  S.energy=Math.max(S.energy,50); S.toiletNeed=Math.max(S.toiletNeed,55);
  S.injuries={bleeding:0,fracture:0,burn:0};
  const rp=respawnPoint();
  const rsp=safeSpot(rp.x,rp.z); player.position.set(rsp.x,rsp.y,rsp.z);
  toast(`😵 ${reason||'你出事了'}…你在${rp.bed?'自己的床':'營火旁'}醒來。`
    +(S.dropBag?'背包掉在原地，1 小時內回去撿（地圖 🎒 標記），夥伴也能幫你撿。'
      :'背包是空的，沒掉東西。')
    +(rp.bed?'':'先蓋一張床，下次就能在床上醒來。'),7200);
  beep(330,.5,'sine',.09);
  refreshHUD(); save(true);
}
function recoverDropBag(remote=false){
  const bag=remote?remoteDropBag?.bag:S.dropBag;
  if(!bag) return;
  if(bag.expiresAt<=Date.now()){
    toast('🎒 掉落包已經消失了');
    if(remote){ if(remoteDropBag.mesh) scene.remove(remoteDropBag.mesh); remoteDropBag=null; }
    else { S.dropBag=null; refreshDropBagVisual(); save(true); }
    return;
  }
  let took=[],left=false;
  for(const [item,count] of Object.entries(bag.items)){
    const added=addToBackpack(item,count);
    if(added>0) took.push(`${ITEM_DEFS[item]?.icon||''} ${ITEM_DEFS[item]?.name||item}×${added}`);
    bag.items[item]-=added;
    if(bag.items[item]>0) left=true;
  }
  if(!took.length){ toast(backpackFullHint(),4200); return; }
  toast(`🎒 撿回掉落包：${took.join('、')}${left?'（背包滿了，剩下的還在包裡）':''}`,5200);
  beep(1020,.22,'triangle',.09);
  if(!left){
    if(remote){
      netSend({type:'claimbag',owner:bag.owner,
        text:`${S.name} 幫忙撿回了 ${bag.owner||'夥伴'} 的掉落包 🎒`});
      if(remoteDropBag.mesh) scene.remove(remoteDropBag.mesh);
      remoteDropBag=null;
    } else {
      S.dropBag=null; refreshDropBagVisual();
      netSend({type:'claimbag',owner:S.name,text:`${S.name} 撿回自己的掉落包了 🎒`});
    }
  } else if(!remote){ refreshDropBagVisual(); }
  refreshHUD(); save(true);
}
// random breakdown while traveling (forgiving, wear-scaled, warned)
let breakdownCooldownUntil=0;
function maybeBreakdown(v,dt){
  const d=v.dash; if(!d||!d.engineOn) return;
  if(performance.now()<breakdownCooldownUntil) return;
  if(Math.abs(v.speed)<(v.kind==='plane'?18:v.kind==='boat'?2.5:4)) return;
  const h=healthForVehicle(v);
  const wear=100-Math.min(h.engine,h.oil,h.battery);
  // per-second chance: healthy ~0.004%/s, neglected up to ~0.12%/s
  const p=(0.00004+Math.pow(Math.max(0,wear-35)/65,2)*0.0012)*dt;
  if(Math.random()>p) return;
  breakdownCooldownUntil=performance.now()+240000;
  if(v.kind==='plane'){
    d.engineOn=false; d.broken=true;
    toast('⚠️ 引擎故障！失去動力，滑翔中——保持速度、找平地迫降，記得放起落架（G）',7200);
    beep(440,.6,'square',.1);
    netSend({type:'action',text:`${S.name} 的飛機引擎故障，正在滑翔迫降 🛩️⚠️`});
  } else if(v.kind==='boat'){
    d.engineOn=false; d.broken=true; d.leak=true; d.leakTimer=150;
    toast('⚠️ 遊艇引擎故障還開始漏水！用維修包（U）修，或靠岸擱淺保船，150 秒內處理',7200);
    beep(440,.6,'square',.1);
    netSend({type:'action',text:`${S.name} 的遊艇引擎故障漏水，快來幫忙 🛥️⚠️`});
  } else {
    d.engineOn=false; d.broken=true;
    h.engine=clamp(h.engine-18,0,100);
    toast('⚠️ 車子突然熄火拋錨了！按 U 用維修包或去車庫修，故障燈早有警告',6400);
    beep(330,.5,'square',.1);
    netSend({type:'action',text:`${S.name} 的車拋錨了 🚗⚠️`});
  }
  save(true);
}

// ---------- maps: minimap + 大地圖 ----------
function currentZone(){
  let best=ZONES[0],bd=1e9;
  for(const z of ZONES){ const d=Math.hypot(player.position.x-z.x,player.position.z-z.z)-z.r*.35;
    if(d<bd){bd=d;best=z;} }
  return best;
}
let lastZoneId='';
// ---------- 1.9.1 game map: topographic/satellite render + pan/zoom ----------
// Terrain is pre-rendered once from the real heightfield (hillshade +
// blended zone colours + water depth + forest/flower speckle), then the
// big map / minimap / car nav screen all draw from that same image.
const MAP_EXTENT=WORLD_R+52;
let mapTerrainCanvas=null;
function buildMapTerrain(){
  if(mapTerrainCanvas) return mapTerrainCanvas;
  const N=560, c=document.createElement('canvas'); c.width=c.height=N;
  const x=c.getContext('2d'), img=x.createImageData(N,N), d=img.data;
  const H=new Float32Array((N+1)*(N+1));
  for(let j=0;j<=N;j++) for(let i=0;i<=N;i++)
    H[j*(N+1)+i]=groundH(-MAP_EXTENT+2*MAP_EXTENT*i/N,-MAP_EXTENT+2*MAP_EXTENT*j/N);
  const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
  const GRASS=[96,128,72],GRASS2=[122,150,88],DEEP=[58,92,52],DRY=[158,150,96],
    FOREST=[46,84,54],FLOWER=[126,156,92],PINK=[205,150,168],TOWN=[164,150,120],
    MEADOW=[140,156,92],SAND=[203,178,132],DESERT=[214,182,116],BAMBOO=[72,128,84],
    MAPLE=[172,106,64],STONE=[160,150,124],PRAIRIE=[152,166,100],SNOW=[236,242,248],
    ROCK=[122,124,128],SHALLOW=[86,160,190],WATER=[38,104,158],DEEPW=[22,68,116],
    OCEAN=[18,58,92];
  const hash=(i,j)=>{ const s=Math.sin(i*127.1+j*311.7)*43758.5453; return s-Math.floor(s); };
  for(let j=0;j<N;j++) for(let i=0;i<N;i++){
    const wx=-MAP_EXTENT+2*MAP_EXTENT*(i+.5)/N, wz=-MAP_EXTENT+2*MAP_EXTENT*(j+.5)/N;
    const h=H[j*(N+1)+i];
    const hx=H[j*(N+1)+i+1]-h, hz=H[(j+1)*(N+1)+i]-h;
    const slope=Math.hypot(hx,hz);
    const dLake=Math.hypot(wx-LAKE.x,wz-LAKE.z), dPond=Math.hypot(wx-POND.x,wz-POND.z),
          dSea=Math.hypot(wx-SEA.x,wz-SEA.z);
    const oasis=Math.hypot(wx-338,wz+298), onsen=Math.hypot(wx-72,wz+428);
    let col;
    const waterD=Math.min(dLake-LAKE.r,dPond-POND.r,dSea-SEA.r,oasis-17,onsen-13);
    if(waterD<0&&h<1.2){
      const depth=clamp(-waterD/26,0,1);
      col=mix(SHALLOW,DEEPW,depth);
      if(onsen<15) col=mix([120,220,205],SHALLOW,depth); // 溫泉乳藍
    } else {
      col=mix(GRASS,GRASS2,(Math.sin(wx*1.7+wz*2.3)+1)/2);
      col=mix(col,DEEP,clamp(h/10,0,.45));
      const patch=Math.sin(wx*.23+Math.sin(wz*.19)*2.1)*Math.cos(wz*.21+Math.sin(wx*.17)*1.7);
      col=mix(col,patch>0?GRASS2:DEEP,Math.abs(patch)*.22);
      col=mix(col,DRY,clamp(Math.sin(wx*.11+4)*Math.cos(wz*.09)-.35,0,.55));
      col=mix(col,FOREST,gauss(wx,wz,-150,-46,74)*.8);
      col=mix(col,FLOWER,gauss(wx,wz,158,-96,68)*.7);
      col=mix(col,TOWN,gauss(wx,wz,152,142,54)*.82);
      col=mix(col,MEADOW,gauss(wx,wz,-38,168,60)*.65);
      col=mix(col,DESERT,gauss(wx,wz,338,-298,86)*.9);
      col=mix(col,BAMBOO,gauss(wx,wz,-398,150,82)*.72);
      col=mix(col,MAPLE,gauss(wx,wz,306,372,84)*.62);
      col=mix(col,STONE,gauss(wx,wz,-286,392,86)*.72);
      col=mix(col,PRAIRIE,gauss(wx,wz,36,448,82)*.66);
      col=mix(col,SAND,gauss(wx,wz,428,176,84)*.5);
      if(waterD<9) col=mix(col,SAND,clamp(1-waterD/9,0,1)*.85); // shore
      // speckle: forest canopy dots / flower dots / town rooftops / dunes
      const hs=hash(i,j);
      const foresty=Math.max(gauss(wx,wz,-150,-46,72),gauss(wx,wz,-398,150,80),
        gauss(wx,wz,306,372,82),gauss(wx,wz,0,0,80)*.55);
      if(hs<foresty*.5) col=mix(col,[34,66,40],.55);
      else if(gauss(wx,wz,158,-96,60)>.3&&hs>.86) col=mix(col,PINK,.6);
      else if(gauss(wx,wz,152,142,46)>.4&&hs>.82) col=mix(col,[150,96,70],.5);
      if(gauss(wx,wz,338,-298,84)>.4)
        col=mix(col,[232,204,140],(Math.sin(wx*.55+wz*.2)+1)/2*.35);
      col=mix(col,ROCK,clamp((slope-1.15)/2.2,0,.85));
      col=mix(col,SNOW,clamp(gauss(wx,wz,-336,-268,92)*1.15+(h-17)/13,0,.96));
    }
    // island edge -> surrounding ocean
    const edge=clamp((Math.hypot(wx,wz)-(WORLD_R+18))/30,0,1);
    if(edge>0) col=mix(col,OCEAN,edge);
    // hillshade (NW sun)
    const shade=clamp(1+(hx*-1.15+hz*.75)*.16,.62,1.28);
    const o=(j*N+i)*4;
    d[o]=clamp(col[0]*shade,0,255); d[o+1]=clamp(col[1]*shade,0,255);
    d[o+2]=clamp(col[2]*shade,0,255); d[o+3]=255;
  }
  x.putImageData(img,0,0);
  mapTerrainCanvas=c;
  return c;
}
const MAPVIEW={cx:0,cz:0,zoom:1};
const MAP_SPOKES=[[[206,-4],[308,-2],[402,-2]],[[-206,6],[-308,4],[-402,4]],
  [[-4,-192],[-2,-296],[0,-388]],[[8,192],[10,296],[12,388]],
  [[150,-140],[286,-272]],[[150,140],[288,274]],[[-150,-140],[-288,-274]],
  [[-150,140],[-288,274]],[[62,0],[130,-6],[206,-4]],[[-62,0],[-132,10],[-206,6]],
  [[0,-52],[-8,-126],[-4,-192]],[[6,52],[14,128],[8,192]]];
function mapSmoothPath(x,pts,px,py,close=false){
  if(pts.length<2) return;
  x.beginPath();
  const P=pts.map(([a,b])=>[px(a),py(b)]);
  if(close){
    let mx=(P[P.length-1][0]+P[0][0])/2, my=(P[P.length-1][1]+P[0][1])/2;
    x.moveTo(mx,my);
    for(let i=0;i<P.length;i++){
      const n=P[(i+1)%P.length];
      x.quadraticCurveTo(P[i][0],P[i][1],(P[i][0]+n[0])/2,(P[i][1]+n[1])/2);
    }
    x.closePath();
  } else {
    x.moveTo(P[0][0],P[0][1]);
    for(let i=1;i<P.length-1;i++)
      x.quadraticCurveTo(P[i][0],P[i][1],(P[i][0]+P[i+1][0])/2,(P[i][1]+P[i+1][1])/2);
    x.lineTo(P[P.length-1][0],P[P.length-1][1]);
  }
}
// Shared scene for big map / minimap / car nav screen.
// (cx,cz) = world centre, scale = device px per metre, u = UI unit (dpr-ish)
function drawMapScene(x,W,H,cx,cz,scale,u,big){
  const px=v=>W/2+(v-cx)*scale, py=v=>H/2+(v-cz)*scale;
  const grad=x.createLinearGradient(0,0,0,H);
  grad.addColorStop(0,'#1d4a5e'); grad.addColorStop(1,'#12303e');
  x.fillStyle=grad; x.fillRect(0,0,W,H);
  x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high';
  const terr=buildMapTerrain();
  x.drawImage(terr,px(-MAP_EXTENT),py(-MAP_EXTENT),
    2*MAP_EXTENT*scale,2*MAP_EXTENT*scale);
  if(big&&scale>.55){ // graticule every 100 m
    x.strokeStyle='rgba(255,255,255,.10)'; x.lineWidth=1;
    for(let m=-500;m<=500;m+=100){
      x.beginPath(); x.moveTo(px(m),0); x.lineTo(px(m),H); x.stroke();
      x.beginPath(); x.moveTo(0,py(m)); x.lineTo(W,py(m)); x.stroke();
    }
  }
  // roads: dark casing + pale fill, smooth curves
  const roadSet=[
    {lines:ROAD_LINES,w:5.6,fill:'#d9c9a3'},
    {lines:MAP_SPOKES,w:6.4,fill:'#e2d2ac'},
    {lines:[HIGHWAY],w:8.6,fill:'#f0d9a0',close:true},
    {lines:[HIGHWAY2],w:9.2,fill:'#e8cf96',close:true},
  ];
  const ring=[]; for(let i=0;i<72;i++){ const a=i/72*Math.PI*2;
    ring.push([Math.cos(a)*62,Math.sin(a)*52]); }
  roadSet.unshift({lines:[ring],w:5.4,fill:'#d9c9a3',close:true});
  x.lineCap='round'; x.lineJoin='round';
  for(const pass of [0,1]) for(const set of roadSet){
    const wpx=Math.max(big?2.2:1.4,set.w*scale);
    x.strokeStyle=pass?'rgba(74,66,56,.9)':set.fill;
    x.lineWidth=pass?wpx:wpx+Math.max(1.6,2.2*u);
    for(const line of set.lines){ mapSmoothPath(x,line,px,py,!!set.close); x.stroke(); }
  }
  if(big&&scale>1.1){ // centre dashes when zoomed in
    x.strokeStyle='rgba(255,255,255,.75)'; x.lineWidth=Math.max(1,1.4*u);
    x.setLineDash([7*u,7*u]);
    for(const set of roadSet) for(const line of set.lines){
      mapSmoothPath(x,line,px,py,!!set.close); x.stroke(); }
    x.setLineDash([]);
  }
  // runway
  x.save(); x.translate(px(RUNWAY.x),py(RUNWAY.z));
  x.fillStyle='#5a6068'; x.strokeStyle='rgba(255,255,255,.8)'; x.lineWidth=1.4*u;
  const rw=RUNWAY.len*scale, rh=Math.max(4*u,RUNWAY.wid*scale);
  x.fillRect(-rw/2,-rh/2,rw,rh); x.strokeRect(-rw/2,-rh/2,rw,rh);
  x.strokeStyle='#fff'; x.setLineDash([8*u,8*u]); x.beginPath();
  x.moveTo(-rw/2,0); x.lineTo(rw/2,0); x.stroke(); x.restore(); x.setLineDash([]);
  // POI markers
  const poiDot=(lx,lz,icon,label)=>{
    const X=px(lx),Y=py(lz);
    if(X<-30||Y<-30||X>W+30||Y>H+30) return;
    x.fillStyle='rgba(24,20,14,.82)'; x.strokeStyle='rgba(255,220,160,.9)';
    x.lineWidth=1.4*u; x.beginPath(); x.arc(X,Y,(big?11:7)*u,0,6.29); x.fill(); x.stroke();
    x.font=`${(big?12:8)*u}px sans-serif`; x.textAlign='center'; x.textBaseline='middle';
    x.fillText(icon,X,Y+.5*u);
    if(big&&label&&scale>1.35){
      x.font=`bold ${11.5*u}px "Noto Sans TC",sans-serif`;
      x.shadowColor='rgba(0,0,0,.9)'; x.shadowBlur=4*u; x.fillStyle='#fff8e6';
      x.fillText(label,X,Y-17*u); x.shadowBlur=0;
    }
    x.textBaseline='alphabetic';
  };
  poiDot(campfirePos.x,campfirePos.z,'🏠','家／營火');
  poiDot(PARKING_POS.x,PARKING_POS.z,'🚙','車庫');
  poiDot(GARDEN_POS.x,GARDEN_POS.z,'🌱','菜園');
  poiDot(DOCK_POS.x+10,DOCK_POS.z,'⛵','碼頭');
  poiDot(HANGAR_POS.x,HANGAR_POS.z,'🛩️','機場');
  if(big){
    BENCHES.forEach(b=>poiDot(b.x,b.z,'🔫','工作台'));
    GAS_STATIONS.forEach(gs=>poiDot(gs.x,gs.z,'⛽','加油站'));
    if(scale>1.6) for(const loot of loots){
      x.fillStyle=loot.table==='rare'?'#ff8fab':'rgba(255,233,168,.9)';
      x.beginPath(); x.arc(px(loot.group.position.x),py(loot.group.position.z),3*u,0,6.29); x.fill();
    }
    vehicles.forEach(v=>poiDot(v.group.position.x,v.group.position.z,'🚗',''));
  }
  // zone labels with icon pills
  if(big){
    const fs=clamp(11+scale*3.2,12,19)*u;
    x.font=`bold ${fs}px "Noto Sans TC",sans-serif`; x.textAlign='center';
    for(const z of ZONES){
      const X=px(z.x),Y=py(z.z)-z.r*scale*.42;
      if(X<-90||Y<-30||X>W+90||Y>H+30) continue;
      const tw=x.measureText(z.name).width;
      x.fillStyle='rgba(20,26,18,.55)';
      x.beginPath(); x.roundRect(X-tw/2-8*u,Y-fs*.78,tw+16*u,fs*1.5,fs*.75); x.fill();
      x.shadowColor='rgba(0,0,0,.85)'; x.shadowBlur=4*u; x.fillStyle='#fff8e6';
      x.fillText(z.name,X,Y+fs*.36); x.shadowBlur=0;
    }
  }
  // navigation route
  if(NAV.dest&&NAV.route.length>1){
    const pts=NAV.route.map(p=>[p.x,p.z]);
    x.lineJoin='round'; x.lineCap='round';
    x.strokeStyle='rgba(255,255,255,.95)'; x.lineWidth=(big?8:4.5)*u;
    mapSmoothPath(x,pts,px,py); x.stroke();
    x.strokeStyle='#12b5e5'; x.lineWidth=(big?5:3)*u;
    mapSmoothPath(x,pts,px,py); x.stroke();
    x.strokeStyle='rgba(255,255,255,.85)'; x.lineWidth=(big?2:1.4)*u;
    x.setLineDash([2*u,10*u]); x.lineDashOffset=-(Date.now()/40)%12;
    mapSmoothPath(x,pts,px,py); x.stroke(); x.setLineDash([]);
    // destination pin
    const dx=px(NAV.dest.x),dy=py(NAV.dest.z),pr=(big?13:8)*u;
    x.fillStyle='#ff3b6b'; x.strokeStyle='#fff'; x.lineWidth=2*u;
    x.beginPath(); x.moveTo(dx,dy+pr*1.15);
    x.quadraticCurveTo(dx-pr,dy-pr*.2,dx-pr*.72,dy-pr*.85);
    x.arc(dx,dy-pr*.85,pr*.72,Math.PI,0);
    x.quadraticCurveTo(dx+pr,dy-pr*.2,dx,dy+pr*1.15);
    x.fill(); x.stroke();
    x.fillStyle='#fff'; x.font=`bold ${pr}px sans-serif`; x.textAlign='center';
    x.fillText('★',dx,dy-pr*.85+pr*.36);
    if(big){ x.font=`bold ${14*u}px "Noto Sans TC",sans-serif`;
      x.shadowColor='rgba(0,0,0,.9)'; x.shadowBlur=5*u; x.fillStyle='#fff';
      x.fillText(NAV.dest.name,dx,dy-pr*2.1); x.shadowBlur=0; }
  }
  // partner
  const partnerMark=(pos,name)=>{
    const X=px(pos.x),Y=py(pos.z);
    x.fillStyle='#ff5f9e'; x.strokeStyle='#fff'; x.lineWidth=2*u;
    x.beginPath(); x.arc(X,Y,(big?11:7)*u,0,6.29); x.fill(); x.stroke();
    x.font=`${(big?12:8)*u}px sans-serif`; x.textAlign='center';
    x.fillText('💗',X,Y+(big?4:3)*u);
    if(big&&name){ x.font=`bold ${12*u}px "Noto Sans TC",sans-serif`;
      x.shadowColor='rgba(0,0,0,.9)'; x.shadowBlur=4*u; x.fillStyle='#ffd7e8';
      x.fillText(name,X,Y-(big?17:11)*u); x.shadowBlur=0; }
  };
  if(S.partnerAI&&partner.visible) partnerMark(partner.position,'夥伴');
  remotes.forEach(av=>partnerMark(av.position,av.userData.remoteName||'夥伴'));
  if(S.dropBag&&S.dropBag.expiresAt>Date.now()){
    x.font=`bold ${(big?22:14)*u}px sans-serif`; x.textAlign='center';
    x.fillText('🎒',px(S.dropBag.x),py(S.dropBag.z));
  }
  if(typeof remoteDropBag!=='undefined'&&remoteDropBag){
    x.font=`bold ${(big?22:14)*u}px sans-serif`; x.textAlign='center';
    x.fillText('🎒',px(remoteDropBag.bag.x),py(remoteDropBag.bag.z));
  }
  // player: heading cone + arrow + pulse
  const X=px(player.position.x),Y=py(player.position.z);
  const rot=S.vehicle?S.vehicle.group.rotation.y:player.rotation.y;
  const ang=Math.atan2(Math.sin(rot),Math.cos(rot))+Math.PI;
  x.save(); x.translate(X,Y); x.rotate(ang);
  const cone=x.createRadialGradient(0,0,0,0,0,44*u);
  cone.addColorStop(0,'rgba(255,217,138,.4)'); cone.addColorStop(1,'rgba(255,217,138,0)');
  x.fillStyle=cone; x.beginPath(); x.moveTo(0,0);
  x.arc(0,0,44*u,-Math.PI/2-.5,-Math.PI/2+.5); x.closePath(); x.fill();
  const r=(big?14:8)*u;
  x.fillStyle='#ffd98a'; x.strokeStyle='#7a4d00'; x.lineWidth=2*u;
  x.beginPath(); x.moveTo(0,-r); x.lineTo(r*.72,r*.85); x.lineTo(0,r*.45);
  x.lineTo(-r*.72,r*.85); x.closePath(); x.fill(); x.stroke();
  x.restore();
  x.strokeStyle='rgba(255,255,255,.85)'; x.lineWidth=2*u;
  x.beginPath(); x.arc(X,Y,(big?19:11)*u+Math.sin(Date.now()/300)*2*u,0,6.29); x.stroke();
  return {px,py};
}
function drawMapChrome(x,W,H,scale,u){
  // north indicator
  const nx=34*u,ny=36*u;
  x.fillStyle='rgba(18,24,20,.72)'; x.strokeStyle='rgba(255,220,160,.8)';
  x.lineWidth=1.6*u; x.beginPath(); x.arc(nx,ny,22*u,0,6.29); x.fill(); x.stroke();
  x.fillStyle='#ff5f6d'; x.beginPath();
  x.moveTo(nx,ny-16*u); x.lineTo(nx+6*u,ny+2*u); x.lineTo(nx-6*u,ny+2*u);
  x.closePath(); x.fill();
  x.fillStyle='#fff8e6'; x.font=`bold ${13*u}px "Noto Sans TC",sans-serif`;
  x.textAlign='center'; x.fillText('北',nx,ny+17*u);
  // scale bar
  const bar=mapScaleBar(scale), bx=18*u, by=H-20*u;
  x.fillStyle='rgba(18,24,20,.66)';
  x.beginPath(); x.roundRect(bx-8*u,by-20*u,bar.px+16*u,30*u,8*u); x.fill();
  x.fillStyle='#fff'; x.fillRect(bx,by-4*u,bar.px/2,5*u);
  x.fillStyle='#2b2b2b'; x.fillRect(bx+bar.px/2,by-4*u,bar.px/2,5*u);
  x.strokeStyle='rgba(255,255,255,.9)'; x.lineWidth=1*u;
  x.strokeRect(bx,by-4*u,bar.px,5*u);
  x.fillStyle='#fff8e6'; x.font=`bold ${11.5*u}px sans-serif`; x.textAlign='left';
  x.fillText(bar.meters>=1000?(bar.meters/1000)+' km':bar.meters+' m',bx,by-9*u);
}
// older Android WebViews may lack Canvas roundRect: polyfill so map draw never throws
if(typeof CanvasRenderingContext2D!=='undefined'&&!CanvasRenderingContext2D.prototype.roundRect){
  CanvasRenderingContext2D.prototype.roundRect=function(x,y,w,h,r){
    r=Math.min(r,w/2,h/2);
    this.moveTo(x+r,y); this.arcTo(x+w,y,x+w,y+h,r); this.arcTo(x+w,y+h,x,y+h,r);
    this.arcTo(x,y+h,x,y,r); this.arcTo(x,y,x+w,y,r); this.closePath(); return this;
  };
}
let bigMapRetry=0;
function drawBigMap(){
  const c=$('bigMap'), wrap=$('bigMapWrap'); if(!c||!wrap) return;
  const rect=wrap.getBoundingClientRect();
  if(rect.width<40||rect.height<40){
    // layout not settled yet (panel just opened): retry next frames, never stay blank
    if(!$('mapPanel').classList.contains('hidden')&&bigMapRetry<12){
      bigMapRetry++; requestAnimationFrame(drawBigMap);
    }
    return;
  }
  bigMapRetry=0;
  const dpr=clamp(devicePixelRatio||1,1,2);
  const W=Math.round(rect.width*dpr), H=Math.round(rect.height*dpr);
  if(c.width!==W||c.height!==H){ c.width=W; c.height=H; }
  const view=mapClampView(MAPVIEW,W,H,WORLD_R);
  MAPVIEW.cx=view.cx; MAPVIEW.cz=view.cz; MAPVIEW.zoom=view.zoom;
  const x=c.getContext('2d');
  drawMapScene(x,W,H,view.cx,view.cz,view.scale,dpr,true);
  drawMapChrome(x,W,H,view.scale,dpr);
}
function drawMinimap(){
  const c=$('minimap'), x=c.getContext('2d'), W=c.width;
  x.save(); x.beginPath(); x.arc(W/2,W/2,W/2-2,0,6.29); x.clip();
  drawMapScene(x,W,W,player.position.x,player.position.z,W/300,W/132,false);
  x.restore();
  x.strokeStyle='rgba(255,220,160,.85)'; x.lineWidth=3;
  x.beginPath(); x.arc(W/2,W/2,W/2-2,0,6.29); x.stroke();
  x.fillStyle='#fff8e6'; x.font='bold 17px sans-serif'; x.textAlign='center';
  x.shadowColor='rgba(0,0,0,.9)'; x.shadowBlur=4;
  x.fillText('N',W/2,21); x.shadowBlur=0;
  const z=currentZone();
  if(S.started&&z.id!==lastZoneId){
    if(lastZoneId) toast(`📍 進入 ${z.name}`,2400);
    lastZoneId=z.id;
  }
  if(!$('mapPanel').classList.contains('hidden')) drawBigMap();
}
function toggleMap(){
  const panel=$('mapPanel');
  if(panel.classList.contains('hidden')){
    panel.classList.remove('hidden');
    renderNavPois();
    bigMapRetry=0;
    requestAnimationFrame(()=>requestAnimationFrame(drawBigMap));
    setTimeout(drawBigMap,120);
  } else closePanel('mapPanel');
  syncPanelChrome();
}
// Big-map gestures: drag pan / pinch zoom / tap = set navigation /
// double-tap zoom / wheel zoom. Drag and tap are strictly distinguished.
{
  const c=$('bigMap');
  const pointers=new Map();
  let downAt=0,downX=0,downY=0,moved=0,pinchDist=0,lastTapAt=0,lastTapX=0,lastTapY=0;
  const viewSize=()=>{ const r=c.getBoundingClientRect();
    return {r,W:c.width,H:c.height,dpr:c.width/Math.max(r.width,1)}; };
  const toCanvas=e=>{ const {r,dpr}=viewSize();
    return [(e.clientX-r.left)*dpr,(e.clientY-r.top)*dpr]; };
  c.addEventListener('pointerdown',e=>{
    e.preventDefault();
    try{ c.setPointerCapture(e.pointerId); }catch(err){}
    const [sx,sy]=toCanvas(e);
    pointers.set(e.pointerId,{x:sx,y:sy});
    if(pointers.size===1){ downAt=performance.now(); downX=sx; downY=sy; moved=0; }
    if(pointers.size===2){
      const [a,b]=[...pointers.values()];
      pinchDist=Math.hypot(a.x-b.x,a.y-b.y); moved=99; // pinch is never a tap
    }
  });
  c.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId)) return;
    const [sx,sy]=toCanvas(e);
    const prev=pointers.get(e.pointerId);
    pointers.set(e.pointerId,{x:sx,y:sy});
    const {W,H}=viewSize();
    if(pointers.size===1){
      const dx=sx-prev.x, dy=sy-prev.y;
      moved+=Math.abs(dx)+Math.abs(dy);
      if(moved>4){ Object.assign(MAPVIEW,mapPanBy(MAPVIEW,W,H,WORLD_R,dx,dy)); drawBigMap(); }
    } else if(pointers.size===2){
      const [a,b]=[...pointers.values()];
      const dist=Math.hypot(a.x-b.x,a.y-b.y);
      const midX=(a.x+b.x)/2, midY=(a.y+b.y)/2;
      if(pinchDist>0&&dist>0)
        Object.assign(MAPVIEW,mapZoomAt(MAPVIEW,W,H,WORLD_R,midX,midY,dist/pinchDist));
      pinchDist=dist; moved=99;
      drawBigMap();
    }
  });
  const endPointer=e=>{
    if(!pointers.has(e.pointerId)) return;
    const [sx,sy]=toCanvas(e);
    pointers.delete(e.pointerId);
    if(pointers.size<2) pinchDist=0;
    if(pointers.size>0) return;
    const {W,H,dpr}=viewSize();
    const dt=performance.now()-downAt;
    if(!isTapGesture((sx-downX)/dpr,(sy-downY)/dpr,dt)||moved>10*dpr) return;
    const now=performance.now();
    if(now-lastTapAt<380&&Math.hypot(sx-lastTapX,sy-lastTapY)<46*dpr){
      lastTapAt=0;
      Object.assign(MAPVIEW,mapZoomAt(MAPVIEW,W,H,WORLD_R,sx,sy,1.9));
      drawBigMap(); return;
    }
    lastTapAt=now; lastTapX=sx; lastTapY=sy;
    const w=mapScreenToWorld(MAPVIEW,W,H,WORLD_R,sx,sy);
    if(Math.hypot(w.x,w.z)>WORLD_R+12) return;
    const view=mapClampView(MAPVIEW,W,H,WORLD_R);
    const snap=Math.max(14,20/view.scale);
    const poi=navPois().find(p=>Math.hypot(p.x-w.x,p.z-w.z)<snap);
    setDestination(poi?{...poi}:{id:'pin',icon:'📍',name:'地圖標記點',x:w.x,z:w.z});
    drawBigMap();
  };
  c.addEventListener('pointerup',endPointer);
  c.addEventListener('pointercancel',e=>{ pointers.delete(e.pointerId); pinchDist=0; });
  c.addEventListener('lostpointercapture',e=>{ pointers.delete(e.pointerId); pinchDist=0; });
  c.addEventListener('wheel',e=>{
    e.preventDefault();
    const [sx,sy]=toCanvas(e); const {W,H}=viewSize();
    Object.assign(MAPVIEW,mapZoomAt(MAPVIEW,W,H,WORLD_R,sx,sy,e.deltaY<0?1.18:1/1.18));
    drawBigMap();
  },{passive:false});
  const zoomBtn=factor=>()=>{
    const {W,H}=viewSize();
    Object.assign(MAPVIEW,mapZoomAt(MAPVIEW,W,H,WORLD_R,W/2,H/2,factor));
    drawBigMap();
  };
  $('navPoiToggle').onclick=()=>{
    const strip=$('navPoiStrip'), collapsed=strip.classList.toggle('collapsed');
    $('navPoiToggle').textContent=collapsed?'🧭 目的地 ▸':'🧭 目的地 ▾';
    $('navPoiToggle').setAttribute('aria-expanded',String(!collapsed));
    requestAnimationFrame(drawBigMap);
  };
  $('mapZoomIn').onclick=zoomBtn(1.45);
  $('mapZoomOut').onclick=zoomBtn(1/1.45);
  $('mapCenter').onclick=()=>{
    MAPVIEW.cx=player.position.x; MAPVIEW.cz=player.position.z;
    MAPVIEW.zoom=Math.max(MAPVIEW.zoom,2.2); drawBigMap();
    toast('◎ 已置中到你的位置',1200);
  };
  addEventListener('resize',()=>{ if(!$('mapPanel').classList.contains('hidden')) drawBigMap(); });
}

// ---------- 駕駛：陸地 / 遊艇 / 飛機 + 故障磨損 ----------
let dashDrawTimer=0;
function updateSmoke(v,dt,t){
  const h=healthForVehicle(v);
  const intensity=clamp(Math.max((v.dash.temp-100)/22,(42-h.engine)/42,h.fuelLeak?.35:0),0,1);
  const steam=v.dash.temp>104;
  v.smoke?.forEach((puff,i)=>{
    puff.visible=intensity>.04;
    if(!puff.visible) return;
    const ph=(t*.55+puff.userData.phase)%1;
    const frontZ=v.kind==='boat'?4.6:v.kind==='plane'?3.8:v.kind==='truck'?3.3:2.0;
    puff.position.set(Math.sin(ph*7+i)*.35,1.15+ph*2.6,frontZ-ph*1.2);
    const sc=.55+ph*1.9; puff.scale.set(sc,sc,sc);
    puff.material.color.set(steam?0xeaf6ff:0x555b63);
    puff.material.opacity=intensity*(1-ph)*.5;
  });
  v._smoke=intensity>.25;
}
function updateVehicle(dt,ix,iz,t){
  const v=S.vehicle,g=v.group,h=healthForVehicle(v),d=v.dash;
  const gasIn=clamp(-iz,0,1),brakeIn=clamp(iz,0,1),steerIn=clamp(-ix,-1,1);
  const hasFuel=S.fuel>0;
  d.startCooldown=Math.max(0,(d.startCooldown||0)-dt);
  if(!d.engineOn&&gasIn>0&&Math.abs(v.speed)<.5&&d.startCooldown<=0){
    d.startCooldown=3; toggleEngine(); }
  maybeBreakdown(v,dt);
  if(v.kind==='boat'&&d.leak){
    d.leakTimer=(d.leakTimer??150)-dt;
    g.position.y-=dt*.012; // slowly taking water
    if(Math.floor(d.leakTimer)%30===0&&d.leakTimer>0&&!v._leakTick){
      v._leakTick=true;
      toast(`💧 遊艇漏水中，還剩約 ${Math.ceil(d.leakTimer)} 秒，按 U 用維修包修船！`,4200);
    }
    if(Math.floor(d.leakTimer)%30!==0) v._leakTick=false;
    if(d.leakTimer<=0){ d.leak=false; d.broken=false;
      die('遊艇沉了'); return 0; }
  }
  const powerFactor=!d.engineOn||!hasFuel||d.broken?0
    :clamp(.35+h.engine/100*.75,0,1.05)*(d.temp>112?.45:d.temp>104?.7:1);
  // fuel leak + consumption
  if(h.fuelLeak&&S.fuel>0){
    S.fuel=clamp(S.fuel-dt*.55,0,100);
    if(!v._leakWarned){ v._leakWarned=true; toast('💧 車子在漏油！油量掉很快，按 U 維修止漏',4600); }
  }
  if(d.engineOn&&hasFuel)
    S.fuel=clamp(S.fuel-dt*(.05+v.throttle*.34)*(v.kind==='truck'||v.kind==='boat'?1.5:v.kind==='plane'?1.8:1),0,100);
  if(S.fuel<=0&&d.engineOn){ d.engineOn=false; toast('⛽ 沒油熄火了！滑行到加油站，或下車走過去'); }
  else if(S.fuel<15&&S.fuel>0&&!v._fuelWarned){ v._fuelWarned=true;
    toast('⛽ 油量低，導航選加油站或按 M 看地圖'); }
  if(S.fuel>20) v._fuelWarned=false;

  if(v.kind==='boat'){
    // throttle lever: W/S push lever, boat keeps way with inertia
    if(gasIn>0) v.throttle=clamp(v.throttle+dt*.55,-.35,1);
    if(brakeIn>0) v.throttle=clamp(v.throttle-dt*.7,-.35,1);
    if(keys[' ']) v.throttle=THREE.MathUtils.lerp(v.throttle,0,dt*3);
    const target=v.throttle*v.maxSpeed*powerFactor;
    v.speed=THREE.MathUtils.lerp(v.speed,target,1-Math.pow(.35,dt));
    v.steer=THREE.MathUtils.lerp(v.steer,steerIn,1-Math.pow(.01,dt));
    const rudderAuthority=clamp(Math.abs(v.speed)/7,.12,1);
    g.rotation.y+=v.steer*.42*rudderAuthority*dt*Math.sign(v.speed||1);
    g.position.x+=Math.sin(g.rotation.y)*v.speed*dt;
    g.position.z+=Math.cos(g.rotation.y)*v.speed*dt;
    const w=waterAt(g.position.x,g.position.z);
    v.depth=w?w.level-groundH(g.position.x,g.position.z):0;
    if(!w||v.depth<.55){ // grounding: gentle, forgiving
      v.speed*=.25; v.throttle*=.4;
      g.position.x-=Math.sin(g.rotation.y)*1.2; g.position.z-=Math.cos(g.rotation.y)*1.2;
      if(d.crashCooldown<=0){ d.crashCooldown=2.5;
        damageVehicle(v,3,'擱淺擦到湖底'); toast('⚓ 水太淺擱淺了，倒船回深水區');
        if(Math.abs(v.speed)>9) hurtPlayer(7,'擱淺撞擊','bleeding',.35); }
    }
    const bobY=(w?w.level:.08)+Math.sin(t*1.15)*.07+Math.abs(v.speed)*.004;
    g.position.y=THREE.MathUtils.lerp(g.position.y,bobY,dt*3);
    g.rotation.z=THREE.MathUtils.lerp(g.rotation.z,
      -v.steer*clamp(Math.abs(v.speed)/16,0,1)*.16+Math.sin(t*.9)*.018,dt*2.5);
    g.rotation.x=THREE.MathUtils.lerp(g.rotation.x,
      clamp(-v.throttle*.045,-.05,.03)+Math.sin(t*.75)*.012,dt*2);
  } else if(v.kind==='plane'){
    if(gasIn>0) v.throttle=clamp(v.throttle+dt*.6,0,1);
    if(brakeIn>0) v.throttle=clamp(v.throttle-dt*.75,0,1);
    const pitchIn=(keys['arrowdown']?1:0)-(keys['arrowup']?1:0)
      +(joy.active?-joy.y*.7:0);
    const rollIn=steerIn;
    v.roll=THREE.MathUtils.lerp(v.roll||0,rollIn*.75,1-Math.pow(.01,dt));
    v.pitch=clamp((v.pitch||0)+pitchIn*dt*.55,-.42,.48);
    if(pitchIn===0) v.pitch=THREE.MathUtils.lerp(v.pitch,(v.alt||0)>2?.02:0,dt*1.4);
    const airborne=(v.alt||0)>.4;
    const drag=airborne?.16:.3;
    v.speed+=(v.throttle*v.accel*powerFactor-v.speed*drag
      -(airborne?Math.sin(v.pitch)*7.5:0))*dt;
    if(keys[' ']&&!airborne) v.speed-=v.speed*2.6*dt; // wheel brakes
    v.speed=clamp(v.speed,0,v.maxSpeed*(1+(v.flaps||0)*-.12));
    // heading: rudder on ground, banked turn in air
    g.rotation.y+=(airborne?Math.tan(v.roll)*.32:steerIn*.55*clamp(v.speed/12,0,1))*dt
      *(v.speed>1?1:0);
    const liftSpeed=17-(v.flaps||0)*.16;
    v.stallWarn=airborne&&v.speed<liftSpeed*.92&&v.pitch>.12;
    if(v.stallWarn&&!v._stallBeep){ v._stallBeep=true; beep(1250,.18,'square',.06);
      toast('⚠️ 失速警告！推低機頭、加油門',2600); }
    if(!v.stallWarn) v._stallBeep=false;
    if(!airborne){
      if(v.speed>liftSpeed&&v.pitch>.07){ v.alt=.5; v.vy=2.2;
        toast('🛫 起飛了！A/D 傾斜轉彎，↓ 拉機頭爬升，F 襟翼，G 起落架',4600); }
      else { v.alt=0; v.vy=0; }
    } else {
      const lift=clamp((v.speed-liftSpeed*.72)/14,0,1.25);
      v.vy=THREE.MathUtils.lerp(v.vy||0,
        Math.sin(v.pitch)*v.speed*.62+(lift-.72)*7,dt*1.8);
      v.alt=Math.max(0,(v.alt||0)+v.vy*dt);
      if(v.alt>150){ v.alt=150; v.vy=Math.min(v.vy,0); }
      if(v.alt<=0){
        const hard=(v.vy||0)<-6||Math.abs(v.roll)>.55;
        const crash=(v.vy||0)<-13||Math.abs(v.roll)>.95;
        if(crash&&Math.random()<.5){ die('飛機墜毀'); return 0; }
        if(!v.gearDown){ damageVehicle(v,11,'起落架沒放就降落');
          hurtPlayer(12,'機腹迫降擦傷','bleeding',.5); }
        else if(hard){ damageVehicle(v,6,'重落地');
          hurtPlayer(8,'重落地撞傷','fracture',.35); }
        else toast(d.broken?'🛬 引擎故障下成功迫降，太厲害了！':'🛬 平穩降落，漂亮！');
        v.alt=0; v.vy=0; v.pitch=0; v.roll=0;
      }
    }
    g.position.x+=Math.sin(g.rotation.y)*v.speed*dt;
    g.position.z+=Math.cos(g.rotation.y)*v.speed*dt;
    const groundY=Math.max(groundH(g.position.x,g.position.z),
      waterAt(g.position.x,g.position.z)?.level??-99);
    g.position.y=groundY+.55+(v.alt||0);
    g.rotation.z=-(v.roll||0);
    g.rotation.x=-(v.pitch||0);
    if(g.userData.prop) g.userData.prop.rotation.z+=dt*(d.engineOn?18+v.throttle*55:0);
    g.userData.wheels.forEach(w=>{ w.rotation.x+=v.speed*dt/v.wheelR;
      w.visible=v.gearDown; });
  } else {
    // ---- land vehicles (ETS feel + faults) ----
    v.throttle=THREE.MathUtils.lerp(v.throttle,gasIn,1-Math.pow(.02,dt));
    const offroad=!nearRoad(g.position.x,g.position.z)
      &&Math.hypot(g.position.x-PARKING_POS.x,g.position.z-PARKING_POS.z)>10;
    v._offroad=offroad;
    const effMax=v.maxSpeed*(offroad?.72+modsFor(S.vehicleSel[v.kind]).tires*.14:1)
      *(h.tires<15?.45:1);
    if(gasIn>0&&powerFactor>0){
      const taper=clamp(1-Math.max(0,v.speed)/Math.max(4,effMax),.1,1);
      // misfire when engine is sick: jerky power
      const misfire=h.engine<35?(Math.sin(t*23)>.25?1:.25):1;
      v.speed+=v.throttle*v.accel*taper*powerFactor*misfire*dt;
    }
    const brakePower=v.brake*clamp(.3+h.brakes/100*.85,0,1.1); // brake fade
    if(brakeIn>0){
      if(v.speed>.6) v.speed-=brakeIn*brakePower*dt;
      else if(powerFactor>0) v.speed-=brakeIn*v.accel*.5*powerFactor*dt;
    }
    if(keys[' ']) v.speed-=v.speed*3.2*dt;
    v.speed-=v.speed*(gasIn>0?.055:.32)*dt;
    if(Math.abs(v.speed)<.04&&gasIn===0&&brakeIn===0) v.speed=0;
    v.speed=clamp(v.speed,-v.maxSpeed*.3,Math.max(effMax,Math.abs(v.speed)-dt*6));
    const steerMax=clamp(1.15-Math.abs(v.speed)/v.maxSpeed*.78,.34,1.15);
    // flat / worn tires pull to one side + vibration
    const pull=h.tires<18?.34:h.tires<35?.13:0;
    const steerTarget=steerIn*steerMax+pull*Math.sign(v.speed||1);
    v.steer=THREE.MathUtils.lerp(v.steer,steerTarget,
      1-Math.pow(steerIn===0?.004:.02,dt));
    const wheelBase=v.kind==='truck'?5.4:v.kind==='car'?2.9:1.8;
    if(Math.abs(v.speed)>.05)
      g.rotation.y+=Math.tan(v.steer*.62)/wheelBase*v.speed*dt*(v.kind==='moto'?1.5:1);
    if(v.kind==='moto') g.rotation.z=THREE.MathUtils.lerp(g.rotation.z,
      -v.steer*clamp(Math.abs(v.speed)/26,0,1)*.5,.1);
    else if(h.tires<18&&Math.abs(v.speed)>3)
      g.rotation.z=Math.sin(t*31)*.012; // flat-tire vibration
    g.position.x+=Math.sin(g.rotation.y)*v.speed*dt;
    g.position.z+=Math.cos(g.rotation.y)*v.speed*dt;
    const vPose=vehicleGroundPose(v,g.position.x,g.position.z,g.rotation.y);
    g.position.y=vPose.y;
    g.rotation.x=THREE.MathUtils.lerp(g.rotation.x,clamp(vPose.pitch,-.42,.42),.18);
    if(v.kind!=='moto')
      g.rotation.z=THREE.MathUtils.lerp(g.rotation.z,clamp(vPose.roll,-.35,.35),.18);
    g.userData.wheels.forEach((w,i)=>{ w.rotation.x+=v.speed*dt/v.wheelR;
      if(v.kind!=='moto'&&i<2) w.rotation.y=v.steer*.55; });
    // collisions with trees/rocks/buildings at speed
    d.crashCooldown-=dt;
    if(Math.abs(v.speed)>4.5&&d.crashCooldown<=0){
      const hit=[...harvestables.filter(hh=>hh.hp>0),...placed]
        .find(o=>dist2D(g.position,o.group.position)<1.7);
      if(hit){
        const impact=Math.abs(v.speed);
        v.speed*=-.18; d.crashCooldown=1.6;
        damageVehicle(v,clamp(impact*.55,3,16),'撞到了');
        const belt=S.seatbelt?.45:1;
        if(impact>24&&!S.seatbelt&&Math.random()<.35){ die('高速車禍'); return 0; }
        if(impact>9) hurtPlayer(clamp((impact-8)*1.5,3,30)*belt,'車禍撞擊',
          impact>15?'fracture':'bleeding',impact>15?.55:.4);
        if(h.fuelLeak&&Math.random()<.18) injure('burn',1,'漏油起火擦傷');
        g.position.x-=Math.sin(g.rotation.y)*1.1;
        g.position.z-=Math.cos(g.rotation.y)*1.1;
      }
    }
  }
  const dC=Math.hypot(g.position.x,g.position.z);
  if(dC>WORLD_R+38){ g.position.multiplyScalar((WORLD_R+38)/dC); v.speed*=.5; }
  if(v.kind==='boat'&&dC>WORLD_R+30) toast('🧭 快到海灣邊界了，掉頭回碼頭吧',2600);

  // ---- wear / temperature / electrics (realistic, forgiving) ----
  const distKm=Math.abs(v.speed)*dt/1000;
  h.odometer+=distKm; h.trip+=distKm;
  d.wearTimer+=dt;
  if(d.wearTimer>1){
    const wdt=d.wearTimer; d.wearTimer=0;
    const load=v.throttle, off=v._offroad?1.8:1;
    if(d.engineOn){
      h.oil=clamp(h.oil-wdt*.012*(1+load),0,100);
      h.engine=clamp(h.engine-wdt*(.006+load*.02+(h.oil<25?.05:0)+(d.temp>108?.06:0)),0,100);
      h.coolant=clamp(h.coolant-wdt*.008,0,100);
      h.battery=clamp(h.battery+wdt*.05,0,100); // alternator charges
    } else h.battery=clamp(h.battery-wdt*.004,0,100);
    if(Math.abs(v.speed)>1){
      h.tires=clamp(h.tires-wdt*.02*off*(1+Math.abs(v.steer)),0,100);
      if(brakeIn>0) h.brakes=clamp(h.brakes-wdt*.03,0,100);
    }
    // random breakdown when neglected
    if(d.engineOn&&vehicleWearScore(h)<18&&Math.random()<.02){
      d.engineOn=false;
      toast('🔥 車子故障熄火了！故障燈都亮了，按 U 維修（維修包應急）',5200);
      S.hazard=true;
    }
  }
  const targetTemp=!d.engineOn?38
    :82+v.throttle*16+(100-h.coolant)*.22+(h.oil<25?9:0)+(v.kind==='plane'?(v.alt||0)*-.02:0);
  d.temp=THREE.MathUtils.lerp(d.temp,clamp(targetTemp,35,128),dt*.12);
  if(d.temp>118&&d.engineOn){ d.engineOn=false; S.hazard=true;
    toast('🌡️ 水溫太高，引擎保護熄火！等冷卻或按 U 修水箱/機油',5200); }
  d.voltage=d.engineOn?clamp(12.4+h.battery/100*1.9,11.8,14.4)
    :clamp(10.8+h.battery/100*1.9,9.5,12.8);
  const maxRpm=v.kind==='moto'?9500:v.kind==='plane'?2700:v.kind==='boat'?4200:6500;
  const idleRpm=v.kind==='plane'?650:820;
  const speedRpm=Math.abs(v.speed)/Math.max(1,v.maxSpeed)*(maxRpm*.72);
  d.rpm=d.engineOn?clamp(idleRpm+v.throttle*(maxRpm-idleRpm)*.82+speedRpm*.35,idleRpm,maxRpm):0;
  d.dispSpeed=THREE.MathUtils.lerp(d.dispSpeed,Math.abs(v.speed)*3.6,1-Math.pow(.001,dt));
  d.dispRpm=THREE.MathUtils.lerp(d.dispRpm,d.rpm,1-Math.pow(.001,dt));
  // seatbelt reminder
  if(!S.seatbelt&&Math.abs(v.speed)>3&&v.kind!=='boat'){
    d.seatbeltTimer+=dt;
    if(d.seatbeltTimer>6){ d.seatbeltTimer=0; beep(1320,.12,'square',.04);
      toast('💺 安全帶未繫！按 Y 或點「繫安全帶」',2600); }
  }
  updateSmoke(v,dt,t);
  // cockpit visuals
  v.cockpit.visible=S.camMode==='first';
  if(v.cockpit.userData.wheel){
    if(v.kind==='moto') v.cockpit.userData.wheel.rotation.y=v.steer*.6;
    else v.cockpit.userData.wheel.rotation.z=-v.steer*2.1;
  }
  const cluster=v.cockpit.userData.cluster;
  if(cluster){
    cluster.userData.speedNeedle.rotation.z=2.25-clamp(Math.abs(v.speed)/v.maxSpeed,0,1)*4.5;
    cluster.userData.rpmNeedle.rotation.z=2.25-clamp(d.rpm/maxRpm,0,1)*4.5;
  }
  engineSound(d.engineOn,clamp(d.rpm/maxRpm,0,1));
  const blink=(performance.now()/420|0)%2===0;
  v.indL.material.color.set((S.hazard||S.indicator===-1)&&blink?0xffb03a:0x554411);
  v.indR.material.color.set((S.hazard||S.indicator===1)&&blink?0xffb03a:0x554411);
  if((S.indicator!==0||S.hazard)&&blink&&!v._indTick){ v._indTick=true; beep(1150,.03,'square',.018); }
  if(!blink) v._indTick=false;
  player.position.copy(g.position); player.rotation.y=g.rotation.y;
  // HUD: big cluster + nav (first-person gets the big in-car nav screen)
  $('cockpitHud').classList.remove('hidden');
  $('cockpitHud').classList.toggle('first',S.camMode==='first');
  $('speedo').classList.add('hidden');
  $('driveHud').classList.add('hidden');
  $('driveTouch').classList.remove('hidden');
  dashDrawTimer-=dt;
  if(dashDrawTimer<=0){
    dashDrawTimer=.12;
    drawCluster(v);
    if(S.camMode==='first'){
      drawNavScreen($('navScreen'));
      $('navScreenText').textContent=NAV.dest
        ?`${NAV.arrow} ${NAV.instruction}・${NAV.dest.name} 剩 ${Math.round(NAV.remain)}m`
        :'🧭 按 M 開大地圖，點目的地開始導航';
      const navCanvas=v.cockpit.userData.navCanvas;
      if(navCanvas){ drawNavScreen(navCanvas); v.cockpit.userData.navTex.needsUpdate=true; }
    }
  }
  if(S.camMode==='third')
    camYaw=THREE.MathUtils.lerp(camYaw,g.rotation.y+Math.PI,1-Math.pow(.12,dt));
  return Math.abs(v.speed);
}

// ---------- main loop ----------
const clock=new THREE.Clock();
let saveTimer=0, bodyWarnTimer=20, partnerState={timer:0,tx:3,tz:4,mode:'follow'};
function update(dt){
  const t=clock.elapsedTime;
  // time: full day = 8 real minutes
  S.time+=dt*(24/480);
  if(S.time>=24){ S.time-=24; S.day++; toast(`🌅 第 ${S.day} 天，新的開始`); save(); }
  // body simulation: forgiving rates (needs last roughly 25-60 real minutes)
  const active=S.vehicle?0.55:1;
  S.hunger=clamp(S.hunger-dt*.055*active,0,100);
  S.thirst=clamp(S.thirst-dt*.075*active,0,100);
  S.toiletNeed=clamp(S.toiletNeed-dt*.058,0,100);
  S.hygiene=clamp(S.hygiene-dt*.024*active,0,100);
  S.energy=clamp(S.energy-dt*(S.time>=22||S.time<6?.062:.04),0,100);
  const stMax=staminaMax();
  S.stamina=clamp(S.stamina+dt*(7+S.fitness*.08),0,stMax);
  let hpRate=0;
  if(S.hunger<=0) hpRate-=.55;
  if(S.thirst<=0) hpRate-=.8;
  if(S.toiletNeed<=0) hpRate-=.35;
  if(S.hygiene<=0) hpRate-=.22;
  if(S.energy<=0) hpRate-=.45;
  if(hpRate===0&&S.hunger>45&&S.thirst>35&&S.energy>25) hpRate=.5;
  S.hp=clamp(S.hp+dt*hpRate,0,100);
  bodyWarnTimer-=dt;
  if(bodyWarnTimer<=0){
    bodyWarnTimer=45;
    const mood=bodyMood();
    if(mood.icon!=='😊'&&Math.min(S.hunger,S.thirst,S.toiletNeed,S.energy)<28)
      toast(`${mood.icon} ${mood.text}（按 O 看身體狀態）`,4200);
  }
  // injuries drain / slow healing
  if(S.injuries.bleeding>0) S.hp=clamp(S.hp-dt*.35*S.injuries.bleeding,0,100);
  if(S.injuries.burn>0) S.hp=clamp(S.hp-dt*.18*S.injuries.burn,0,100);
  if(S.hp<=0) die('你倒下了');
  shootCooldown=Math.max(0,shootCooldown-dt);
  if(firingTouch&&shootCooldown<=0) shoot();
  if(reloadTimer>0){ reloadTimer-=dt;
    if(reloadTimer<=0){ reloadTimer=0; finishReload(); }
    else if(((t*10)|0)!==(((t-dt)*10)|0)) refreshShooterHUD(); }

  // ---- movement input ----
  let ix=0,iz=0;
  const flying=S.vehicle?.kind==='plane';
  if(keys['w']||(!flying&&keys['arrowup'])) iz-=1;
  if(keys['s']||(!flying&&keys['arrowdown'])) iz+=1;
  if(keys['a']||(!flying&&keys['arrowleft'])) ix-=1;
  if(keys['d']||(!flying&&keys['arrowright'])) ix+=1;
  if(joy.active){ ix+=joy.x; iz+=joy.y; }
  if(touchDrive.left) ix-=1; if(touchDrive.right) ix+=1;
  if(touchDrive.gas) iz-=1; if(touchDrive.brake) iz+=1;
  const inputLen=Math.min(1,Math.hypot(ix,iz));
  let playerSpeed=0;

  const prevPX=player.position.x,prevPZ=player.position.z,prevPY=player.position.y;
  if(S.vehicle){
    playerSpeed=updateVehicle(dt,ix,iz,t);
  } else {
    $('speedo').classList.add('hidden');
    $('driveHud').classList.add('hidden');
    $('driveTouch').classList.add('hidden');
    $('cockpitHud').classList.add('hidden');
    engineSound(false);
    vehicles.forEach(v=>{ v.cockpit.visible=false; });
    if(inputLen>.08&&!S.fishing){
      const sprintInput=keys['shift']||sprintTouch||(joy.active&&Math.hypot(joy.x,joy.y)>.92);
      if(sprintInput&&stance!=='stand'&&!isADS()) setStance('stand',false);
      const wantRun=sprintInput&&!isADS()&&stance==='stand'&&S.stamina>2;
      if(sprintTouch&&S.stamina<=2){ sprintTouch=false; refreshShooterHUD(); }
      if(wantRun){
        S.stamina=clamp(S.stamina-dt*(11-S.fitness*.05),0,staminaMax());
        S.thirst=clamp(S.thirst-dt*.05,0,100);
        S.hygiene=clamp(S.hygiene-dt*.035,0,100);
      }
      const run=wantRun?1.65:1;
      const needSlow=(S.energy<20?.78:1)*(S.thirst<20?.86:1)
        *(S.toiletNeed<18?.82:1)*(S.hygiene<18?.94:1);
      const stanceFactor=stance==='prone'?.32:stance==='crouch'?.55:1;
      const speed=4.6*(1+S.fitness*.0018)*run*needSlow*injurySpeedFactor()
        *stanceFactor*(isADS()?.55:1)*inputLen;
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
    if(isADS()||firingTouch){ // face camera while aiming/firing
      const targetRot=Math.atan2(-Math.sin(camYaw),-Math.cos(camYaw));
      let dr=targetRot-player.rotation.y;
      while(dr>Math.PI)dr-=Math.PI*2; while(dr<-Math.PI)dr+=Math.PI*2;
      player.rotation.y+=dr*Math.min(1,dt*14);
    }
    const dC=Math.hypot(player.position.x,player.position.z);
    if(dC>WORLD_R){ player.position.x*=WORLD_R/dC; player.position.z*=WORLD_R/dC; }
    // steep step / wall of terrain: don't teleport up cliffs or into pads
    if(!airborne&&surfaceH(player.position.x,player.position.z)>prevPY+.95){
      player.position.x=prevPX; player.position.z=prevPZ; }
    // collision: push out of trees/walls/vehicles/structures (no 穿模)
    resolveCollisions(player.position,player.position.y);
    // vertical physics: jump / gravity / landing on terrain OR platforms
    const groundY=surfaceH(player.position.x,player.position.z);
    if(airborne||player.position.y>groundY+.02){
      airborne=true; vy-=13.5*dt; player.position.y+=vy*dt;
      if(player.position.y<=groundY){
        const impact=-vy;
        player.position.y=groundY; vy=0; airborne=false;
        if(impact>10.5&&performance.now()>(player._fallCd||0)){
          player._fallCd=performance.now()+4000;
          hurtPlayer(clamp((impact-8)*3.2,4,26),'摔下來了',
            impact>14?'fracture':'bleeding',.5);
        } else if(impact>6) beep(160,.1,'sine',.05);
      }
    } else { player.position.y=groundY; vy=0; airborne=false; }
    // standing in the campfire burns
    if(Math.hypot(player.position.x-campfirePos.x,player.position.z-campfirePos.z)<1.1){
      player._burnTimer=(player._burnTimer||0)+dt;
      if(player._burnTimer>1.6){ player._burnTimer=0;
        hurtPlayer(6,'站在營火裡燙傷了','burn',.65); }
    } else player._burnTimer=0;
  }
  $('hud').classList.toggle('inVehicle',!!S.vehicle);
  animatePerson(player,playerSpeed,dt,performance.now()<aimingUntil||isADS(),S.vehicle?'stand':stance,airborne&&!S.vehicle);

  // ---- partner AI ----
  partner.visible=S.partnerAI;
  if(partner.visible&&S.vehicle){
    // partner rides along: car passenger seat / motorcycle pillion
    const v=S.vehicle,g=v.group;
    const seatOff=v.kind==='truck'?[.58,2.45]:v.kind==='car'?[.48,.1]:v.kind==='boat'?[.85,-.6]:v.kind==='plane'?[.42,1.2]:[0,-.72];
    const side=new THREE.Vector3(seatOff[0],0,seatOff[1])
      .applyAxisAngle(new THREE.Vector3(0,1,0),g.rotation.y);
    partner.position.copy(g.position).add(side);
    partner.position.y=g.position.y+(v.kind==='truck'?.78:v.kind==='car'?-.28:v.kind==='boat'?1.75:v.kind==='plane'?.75:.62);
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
        partnerState.wx=clamp(player.position.x+rand(-14,14),-WORLD_R+8,WORLD_R-8);
        partnerState.wz=clamp(player.position.z+rand(-14,14),-WORLD_R+8,WORLD_R-8); }
      tx=partnerState.wx; tz=partnerState.wz; }
    const dx=tx-partner.position.x,dz=tz-partner.position.z,dd=Math.hypot(dx,dz);
    let pSpeed=0;
    if(dd>1.5){ partner.position.x+=dx/dd*sp*dt; partner.position.z+=dz/dd*sp*dt;
      partner.rotation.y=Math.atan2(dx,dz); pSpeed=sp; }
    resolveCollisions(partner.position,partner.position.y);
    partner.position.y=surfaceH(partner.position.x,partner.position.z);
    animatePerson(partner,pSpeed,dt,false);
  }
  remotes.forEach(av=>{ // smooth toward last synced position (~8Hz updates)
    av.position.lerp(av.userData.target,1-Math.pow(.001,dt));
    if(av.userData.vehicleGroup){
      av.userData.vehicleGroup.position.set(av.position.x,
        groundH(av.position.x,av.position.z),av.position.z);
      av.userData.vehicleGroup.rotation.y=av.rotation.y;
    }
    if(av.userData.vehicleGroup){
      if(!av.userData.smokeSprite){
        const sp=new THREE.Sprite(new THREE.SpriteMaterial({color:0x666c74,transparent:true,opacity:.55,depthWrite:false}));
        sp.scale.set(2.6,2.6,1); scene.add(sp); av.userData.smokeSprite=sp;
      }
      const sp=av.userData.smokeSprite;
      sp.visible=!!av.userData.vehSmoke;
      if(sp.visible){ sp.position.copy(av.userData.vehicleGroup.position);
        sp.position.y+=3.2+Math.sin(t*3)*.3; }
    }
    animatePerson(av,av.userData.netSpeed||0,dt,!!av.userData.netAiming,
      av.userData.netStance||'stand',
      av.position.y>groundH(av.position.x,av.position.z)+.25); });
  // random loot sparkle/bob
  for(const loot of loots){
    loot.group.position.y=groundH(loot.group.position.x,loot.group.position.z)
      +.06+Math.sin(t*2.2+loot.phase)*.05;
    loot.group.rotation.y+=dt*.35;
    loot.beam.material.opacity=.11+Math.sin(t*2.6+loot.phase)*.05;
  }

  // ---- animals ----
  for(const a of animals){
    if(a.hp<=0) continue;
    if(Math.abs(a.group.position.x-player.position.x)>230
       ||Math.abs(a.group.position.z-player.position.z)>230) continue; // far: sleep AI
    a.timer-=dt;
    const dP=dist2D(a.group.position,player.position);
    a.attackCd=Math.max(0,(a.attackCd||0)-dt);
    const aggressive=['boar','wolf','bear'].includes(a.kind);
    const aggroR=a.kind==='bear'?13:a.kind==='wolf'?16:9;
    if(!S.vehicle&&aggressive&&a.hp>2&&dP<aggroR&&a.state!=='attack'){
      a.state='attack'; a.timer=7;
      if(!a.warned){ a.warned=true;
        toast(a.kind==='boar'?'🐗 野豬盯著你，快跑開或拿武器！'
          :a.kind==='wolf'?'🐺 狼靠近了，牠會攻擊！跑開或反擊':'🐻 熊在附近，別靠近，牠很危險！',4200);
        beep(300,.3,'square',.07); }
    }
    if(a.state==='attack'){
      if(S.vehicle||dP>aggroR+16||a.hp<=2){ a.state='flee'; a.timer=3; a.warned=false; }
      else {
        a.dir=Math.atan2(player.position.x-a.group.position.x,player.position.z-a.group.position.z);
        a.timer=Math.max(a.timer,1.2);
        if(dP<1.9&&a.attackCd<=0){
          a.attackCd=1.6;
          const dmg=a.kind==='bear'?17:a.kind==='wolf'?11:9;
          hurtPlayer(dmg,a.kind==='boar'?'野豬衝撞你':a.kind==='wolf'?'狼咬了你':'熊拍了你',
            'bleeding',a.kind==='bear'?.55:.4);
          // knockback away from the animal
          const kx=player.position.x-a.group.position.x,kz=player.position.z-a.group.position.z;
          const kd=Math.hypot(kx,kz)||1;
          player.position.x+=kx/kd*1.6; player.position.z+=kz/kd*1.6;
        }
      }
    }
    if(a.kind==='deer'&&!S.vehicle&&dP<2.2&&a.attackCd<=0){
      a.attackCd=2.2; a.state='flee'; a.timer=2.5;
      hurtPlayer(5,'鹿受驚踢了你','bleeding',.22);
    }
    if(a.state!=='flee'&&a.state!=='attack'&&dP<(a.kind==='deer'?11:7)){
      if(!aggressive){ a.state='flee'; a.timer=rand(1.6,2.8);
        a.dir=Math.atan2(a.group.position.x-player.position.x,a.group.position.z-player.position.z)+rand(-.5,.5); } }
    if(a.timer<=0){ a.state=Math.random()<.55?'graze':'walk'; a.timer=rand(2.5,6); a.dir=rand(0,6.28); a.warned=false; }
    const targetSpeed=a.state==='attack'?(a.kind==='bear'?6.2:a.kind==='wolf'?7.6:7.2)
      :a.state==='flee'?(a.kind==='rabbit'?6.8:8.6):a.state==='walk'?1.5:0;
    a.speed=THREE.MathUtils.lerp(a.speed,targetSpeed,dt*2.2);
    if(a.speed>.05){
      a.group.position.x+=Math.sin(a.dir)*a.speed*dt;
      a.group.position.z+=Math.cos(a.dir)*a.speed*dt;
      const dC=Math.hypot(a.group.position.x,a.group.position.z);
      if(dC>WORLD_R-14){ a.dir+=Math.PI; a.group.position.multiplyScalar((WORLD_R-14)/dC); }
      if(Math.hypot(a.group.position.x-LAKE.x,a.group.position.z-LAKE.z)<LAKE.r-2
        ||Math.hypot(a.group.position.x-POND.x,a.group.position.z-POND.z)<POND.r-2) a.dir+=dt*2.4;
      a.group.rotation.y=a.dir;
    }
    a.phase+=dt*(2+a.speed*1.6);
    a.group.position.y=surfaceH(a.group.position.x,a.group.position.z)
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

  // ---- build ghost preview: snapped footprint in front of player ----
  if(S.buildMode&&S.demolishMode){
    updateDemolishAim();
    const hint=$('placeHint');
    if(hint){
      const pc=demolishTarget;
      const html=pc
        ?`🧨 <b>${BUILD_DEFS[pc.type].icon} ${BUILD_DEFS[pc.type].name}</b>`
          +`・${pc.owner?pc.owner+' 蓋的':'共同建築'}`
          +`・距離 ${Math.hypot(pc.group.position.x-player.position.x,pc.group.position.z-player.position.z).toFixed(1)}m`
          +(canDemolishPiece(pc.owner,S.name)
            ?`・退回 ${costTextPlain(demolishRefund(BUILD_DEFS[pc.type].cost))}　按「拆除」或點它`
            :'・<span class="hintBad">對方的建築不能拆</span>')
        :'🧨 拆除模式：面對要拆的建築，紅框框住它（9 公尺內）';
      if(hint._html!==html){ hint._html=html; hint.innerHTML=html; }
      hint.classList.toggle('bad',!!pc&&!canDemolishPiece(pc.owner,S.name));
    }
  } else if(S.buildMode&&ghost){
    const fwd=new THREE.Vector3(Math.sin(player.rotation.y),0,Math.cos(player.rotation.y));
    const gx=Math.round((player.position.x+fwd.x*4.6)/1.5)*1.5; // snap grid 1.5m
    const gz=Math.round((player.position.z+fwd.z*4.6)/1.5)*1.5;
    ghost.position.set(gx,(S.buildSel==='floor'?groundH(gx,gz):surfaceH(gx,gz))+(S.buildSel==='roof'?2.55:0),gz);
    ghost.rotation.y=S.buildRot;
    const def=BUILD_DEFS[S.buildSel];
    const afford=canAfford(def.cost);
    const check=canPlacePiece(S.buildSel,gx,gz,S.buildRot);
    const ok=afford&&check.ok;
    const pulse=.4+.14*Math.sin(t*6);
    ghost.traverse(o=>{ if(o.isMesh&&o.material&&o.material.color){
      o.material.color.set(ok?0x7dffb0:0xff7d7d);
      if(o.material.transparent) o.material.opacity=pulse; } });
    if(ghost.userData.mark) for(const m of ghost.userData.mark.userData.mats)
      m.color.set(ok?0x51ff8a:0xff5f6d);
    const hint=$('placeHint');
    if(hint){
      const dist=Math.hypot(gx-player.position.x,gz-player.position.z);
      const cost=Object.entries(def.cost)
        .map(([k,v])=>`${INV_LABELS[k]} ${S.inv[k]||0}/${v}`).join('・');
      const html=`${def.icon} <b>${def.name}</b> 將放在前方 ${dist.toFixed(1)}m（格線吸附）`
        +`・材料 ${cost}・↻／R 旋轉　`
        +(ok?'<span class="hintOk">✓ 可以放置，按「確認放置」</span>'
          :`<span class="hintBad">✗ ${afford?check.why:'材料不夠，點材料看去哪採'}</span>`);
      if(hint._html!==html){ hint._html=html; hint.innerHTML=html; }
      hint.classList.toggle('bad',!ok);
    }
    const bp=$('btnPlace');
    if(bp) bp.classList.toggle('placeBad',!ok);
  }

  // ---- prompt ----
  const it=S.started?nearestInteract():null;
  const pr=$('prompt');
  if(it&&!S.fishing){ pr.textContent=it.label; pr.classList.remove('hidden'); }
  else pr.classList.add('hidden');
  const ib=$('btnInteract');
  if(ib) ib.classList.toggle('contextHidden',!(it&&!S.fishing)&&!layoutEditing);

  // ---- ambient animation ----
  flames.forEach((f,i)=>{ const s=1+Math.sin(t*11+i*2.1)*.16; f.scale.set(s,1+Math.sin(t*13+i)*.22,s); f.rotation.y=t*(1.4+i*.5); });
  fireLight.intensity=(sun.intensity<.45?22:13)+Math.sin(t*12)*2.4;
  water.position.y=.12+Math.sin(t*.8)*.03;
  clouds.forEach((c,i)=>{ c.position.x+=dt*(.7+i%3*.25); if(c.position.x>580)c.position.x=-580; });
  if(window.__windmill) window.__windmill.rotation.z+=dt*.55;
  if(window.__lighthouse) window.__lighthouse.intensity=sun.intensity<.45?90+Math.sin(t*1.4)*55:0;

  // ---- camera ----
  if(S.camMode==='first'&&S.vehicle){
    const v=S.vehicle,g=v.group;
    const seat=new THREE.Vector3(v.seat.x,v.seat.y,v.seat.z)
      .applyAxisAngle(new THREE.Vector3(0,1,0),g.rotation.y).add(g.position);
    camera.position.copy(seat);
    // look ahead, leaning into steering; drag adds look-around offset
    const lookYaw=g.rotation.y+v.steer*.38+(camYaw-(g.rotation.y+Math.PI))*.35;
    const look=new THREE.Vector3(
      seat.x+Math.sin(lookYaw)*10,
      seat.y-0.55-camPitch*3.2,
      seat.z+Math.cos(lookYaw)*10);
    camera.lookAt(look);
  } else if(S.camMode==='first'){
    const eyeH=stance==='prone'?.55:stance==='crouch'?1.18:1.68;
    const eye=new THREE.Vector3(player.position.x,player.position.y+eyeH,player.position.z);
    camera.position.copy(eye);
    camera.lookAt(eye.x-Math.sin(camYaw)*10,eye.y-camPitch*4,eye.z-Math.cos(camYaw)*10);
    player.visible=false;
  } else {
    if(!S.vehicle) player.visible=true;
    const focus=S.vehicle?S.vehicle.group.position:player.position;
    const stanceH=S.vehicle?1.9:stance==='prone'?.7:stance==='crouch'?1.25:1.9;
    const camTarget=new THREE.Vector3(focus.x,focus.y+(S.vehicle?.kind==='truck'?2.6:S.vehicle?.kind==='boat'?3.2:stanceH),focus.z);
    const dist=S.vehicle?camDist+(S.vehicle.kind==='truck'?6.5:S.vehicle.kind==='boat'?11:S.vehicle.kind==='plane'?8:3.5)
      :camDist*(isADS()?(S.weapon==='sniper'?.34:.52):1);
    const desired=new THREE.Vector3(
      focus.x+Math.sin(camYaw)*Math.cos(camPitch)*dist,
      focus.y+stanceH+Math.sin(camPitch)*dist,
      focus.z+Math.cos(camYaw)*Math.cos(camPitch)*dist);
    desired.y=Math.max(desired.y,surfaceH(desired.x,desired.z)+.7);
    const clearDesired=cameraCollide(camTarget,desired);
    camera.position.lerp(clearDesired,1-Math.pow(.0001,dt));
    // never end a frame inside geometry even while lerping around corners
    if(pointBlocked(camera.position.x,camera.position.y,camera.position.z,.25))
      camera.position.copy(cameraCollide(camTarget,camera.position.clone()));
    camera.position.y=Math.max(camera.position.y,
      surfaceH(camera.position.x,camera.position.z)+.45);
    camera.lookAt(camTarget);
  }

  // ADS zoom (FOV) with smooth transition
  const targetFov=isADS()?(S.weapon==='sniper'?30:S.weapon==='crossbow'?40:44):58;
  if(Math.abs(camera.fov-targetFov)>.05){
    camera.fov+=(targetFov-camera.fov)*Math.min(1,dt*11);
    camera.updateProjectionMatrix();
  }
  applySky();
  if(S.started&&(t*8|0)!==((t-dt)*8|0)){ refreshHUD(); drawMinimap(); updateNav(); }

  // ---- net sync ~8Hz ----
  if(S.started&&performance.now()-lastNetSend>125){
    lastNetSend=performance.now();
    netSend({type:'state',x:+player.position.x.toFixed(2),y:+player.position.y.toFixed(2),
      z:+player.position.z.toFixed(2),rot:+player.rotation.y.toFixed(3),speed:+playerSpeed.toFixed(2),
      outfit:S.outfit,weapon:S.weapon,stance,aiming:isADS(),
      bodyIcon:bodyIcon(),fitness:Math.round(S.fitness),...vehicleNetFields()});
  }
  saveTimer+=dt; if(saveTimer>9){ saveTimer=0; if(S.started){ save(); refreshGardenVisuals(); } }
}
// ---- 1.8.0 chunk culling: hide far static groups/harvestables/animals ----
let cullCandidates=null, cullTimer=0;
function collectCullCandidates(){
  const skip=new Set([player,partner,sun,hemi,moonLight]);
  vehicles.forEach(v=>skip.add(v.group));
  const out=[];
  const consider=obj=>{
    if(!obj||skip.has(obj)||obj.isLight||obj.isInstancedMesh) return;
    const pos=obj.position; if(!pos) return;
    if(Math.hypot(pos.x,pos.z)<26&&!obj.userData.chunk) return; // home core always on
    out.push(obj);
  };
  for(const child of scene.children){
    if(child===dawnQualityObjects.props){ child.children.forEach(consider); continue; }
    if(child.isGroup&&child.children.length>3&&Math.hypot(child.position.x,child.position.z)<26){
      child.children.forEach(consider); continue;
    }
    consider(child);
  }
  return out;
}
function cullTick(dt){
  cullTimer-=dt; if(cullTimer>0) return; cullTimer=.45;
  if(!cullCandidates) cullCandidates=collectCullCandidates();
  const px=player.position.x,pz=player.position.z,R=dawnCullDist,R2=R*R;
  for(const obj of cullCandidates){
    const dx=obj.position.x-px,dz=obj.position.z-pz;
    obj.visible=(dx*dx+dz*dz)<R2;
  }
  const near=(g,r)=>{ const dx=g.position.x-px,dz=g.position.z-pz;
    return dx*dx+dz*dz<r*r; };
  for(const h of harvestables) if(h.group) h.group.visible=h.hp>0&&near(h.group,R);
  for(const a of animals) if(a.group) a.group.visible=a.hp>0&&near(a.group,Math.min(R,240));
  for(const l of loots) if(l.group) l.group.visible=near(l.group,Math.min(R,260));
  for(const b of placed) if(b.group) b.group.visible=near(b.group,Math.max(R,240));
}
// ---- FPS + display refresh detection (90/120Hz: rAF is uncapped) ----
let fpsEma=60,fpsWindow=0,fpsGoodWindows=0,qualityCooldown=0;
let refreshHz=60, frameSamples=[];
function noteFrameInterval(rawDt){
  if(rawDt<=0||rawDt>.25) return;
  frameSamples.push(rawDt);
  if(frameSamples.length>=90){
    const sorted=[...frameSamples].sort((a,b)=>a-b);
    const median=sorted[sorted.length>>1];
    const hz=Math.round(1/median);
    refreshHz=[60,90,120,144,165].reduce((best,c)=>
      Math.abs(c-hz)<Math.abs(best-hz)?c:best,60);
    frameSamples=[];
    const el=$('fpsReadout');
    if(el) el.textContent=`FPS ${Math.round(fpsEma)}・螢幕刷新率約 ${refreshHz}Hz・畫質 ${QUALITY_LABELS[S.quality]}`;
  }
}
function autoQualityTick(rawDt){
  if(rawDt>0) fpsEma=fpsEma*.94+(1/Math.max(rawDt,.001))*.06;
  noteFrameInterval(rawDt);
  if(S.quality!=='auto'||!S.started||rawDt<=0) return;
  fpsWindow+=rawDt; qualityCooldown=Math.max(0,qualityCooldown-rawDt);
  if(fpsWindow<3||qualityCooldown>0) return; // only sustained low FPS drops
  fpsWindow=0;
  const order=['low','medium','high','ultra'], idx=order.indexOf(qualityAutoLevel);
  const target=Math.min(refreshHz,90);
  if(fpsEma<Math.min(42,target*.55)&&idx>0){
    qualityAutoLevel=order[idx-1]; fpsGoodWindows=0; qualityCooldown=8;
    applyQualityChoice('auto',false);
    toast(`🖼️ 自動畫質降為${QUALITY_LABELS[qualityAutoLevel]}（保持流暢）`,1600);
  } else if(fpsEma>target*.92&&idx<order.length-1){
    if(++fpsGoodWindows>=3){
      qualityAutoLevel=order[idx+1]; fpsGoodWindows=0; qualityCooldown=10;
      applyQualityChoice('auto',false);
    }
  } else fpsGoodWindows=0;
}
function loop(){
  requestAnimationFrame(loop); // uncapped: follows 60/90/120Hz display vsync
  const rawDt=clock.getDelta();
  autoQualityTick(rawDt);
  // frame-rate independent movement; substep long frames to avoid tunnelling
  let dt=Math.min(rawDt,.1);
  if(S.started){
    const steps=dt>.034?2:1, sub=dt/steps;
    for(let i=0;i<steps;i++) update(sub);
    cullTick(rawDt);
  }
  else { // menu orbit
    const t=performance.now()*.00006;
    camera.position.set(Math.sin(t)*34,13,Math.cos(t)*34);
    camera.lookAt(0,2,0); applySky();
    flames.forEach((f,i)=>{ f.scale.y=1+Math.sin(performance.now()*.012+i)*.2; });
  }
  // live rear-view mirror (first-person driving, every other frame)
  if(S.started&&S.camMode==='first'&&S.vehicle&&mirrorRT
     &&typeof renderer.setRenderTarget==='function'&&(mirrorFrame++%2===0)){
    const v=S.vehicle,g=v.group;
    v.cockpit.visible=false;
    mirrorCam.position.copy(g.position).add(new THREE.Vector3(0,v.seat.y+.3,0));
    mirrorCam.lookAt(g.position.x-Math.sin(g.rotation.y)*20,
      g.position.y+v.seat.y,g.position.z-Math.cos(g.rotation.y)*20);
    renderer.setRenderTarget(mirrorRT);
    renderer.render(scene,mirrorCam);
    renderer.setRenderTarget(null);
    v.cockpit.visible=true;
  }
  animateDawnGraphics(performance.now()*.001);
  renderer.render(scene,camera);
}
let mirrorFrame=0;
const mirrorCam=new THREE.PerspectiveCamera(58,2,.1,500);
let resizeTimer=null;
function onViewportResize(){
  camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
  if(typeof applyControlLayout==='function') applyControlLayout();
}
addEventListener('resize',()=>{ clearTimeout(resizeTimer);
  resizeTimer=setTimeout(onViewportResize,60); onViewportResize(); });
addEventListener('orientationchange',()=>setTimeout(onViewportResize,120));
if(window.visualViewport) visualViewport.addEventListener('resize',()=>{
  clearTimeout(resizeTimer); resizeTimer=setTimeout(onViewportResize,80); });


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
  const ctrl = ('AbortController' in window) ? new AbortController() : null;
  const timer = ctrl ? setTimeout(()=>ctrl.abort(), 30000) : null;
  try {
    const res = await fetch(apiUrl(path), { ...options,
      ...(ctrl?{signal:ctrl.signal}:{}),
      headers:{ 'Content-Type':'application/json',
        ...(auth?{Authorization:`Bearer ${auth.token}`}:{}), ...(options.headers||{}) } });
    const data = await res.json().catch(()=>({}));
    return { res, data };
  } catch(e) {
    if (e?.name === 'AbortError')
      throw new Error('伺服器回應太久，請檢查網路後再試一次');
    throw new Error('連不上伺服器，請檢查網路後再試一次');
  } finally { if (timer) clearTimeout(timer); }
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
  setAccountMsg('連線伺服器中…（第一次喚醒可能要等約一分鐘）');
  try{
    await Promise.race([fetch(apiUrl('/health')).catch(()=>{}), new Promise(r=>setTimeout(r,70000))]); // wake free server first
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
window.__dawnAuth=doAuth;
window.__dawnOnBootAuth=(data)=>{ auth={token:data.token,user:data.user}; updateAccountUI(); syncCloudOnLogin(); };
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
function startGame(){
 try{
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
  toast(`🌅 歡迎來到曙光家園，${S.name}！按 I 開背包、M 看大地圖、C 製作、上車按 V 第一人稱`,4600);
  if(!S.tutorialDone) startTutorial();
  beep(660,.15,'triangle',.07); setTimeout(()=>beep(880,.18,'triangle',.07),160);
 }catch(e){
  // Guest enter must ALWAYS work: force into the game, report plainly.
  console.error(e);
  $('startScreen').classList.add('hidden'); $('hud').classList.remove('hidden');
  S.started=true;
  try{ toast('⚠️ 進入時出了一點問題，已用訪客模式進入：'+(e.message||e),5000); }catch(_){}
 }
}
window.__dawnStartGame=startGame;
$('startBtn').onclick=startGame;
if(window.__dawnBoot){ window.__dawnBoot.ready=true;
  if(window.__dawnBoot.pendingStart) startGame(); }
window.__dawnHome={S,player,partner,vehicles,surfaceH,resolveCollisions,cameraCollide,safeSpot,canPlacePiece,vehicleGroundPose,pointBlocked,bodyMood,staminaMax,drinkWater,workout,bodyIcon,BODY_FACILITIES,injure,treatInjury,die,recoverDropBag,NAV,setDestination,cancelNavigation,animals,placed,interact,shoot,eat,eatItem,gain,toggleBuild,placePiece,toggleDemolish,requestDemolish,removePlaced,updateDemolishAim,WEAPONS,OUTFITS,ZONES,equipWeapon,cycleWeapon,openCraft,openWardrobe,toggleMap,applyOutfit,currentZone,WORLD_R,toggleCamMode,horn,GAS_STATIONS,HIGHWAY,ITEM_DEFS,BACKPACK_TIERS,VEHICLE_STORAGE_SLOTS,backpackCapacity,backpackSlotsUsed,backpackFreeSlots,maxAddToBackpack,transferToVehicle,transferFromVehicle,nearestVehicleForStorage,openBackpack,openVehicleStorage,startTutorial,finishTutorial,TUTORIAL_STEPS,VEHICLE_MODELS,MOD_DEFS,PAINTS,CROPS,
  openGarage,garageRender,openGarden,gardenRender,loots,spawnLoot,pickupLoot,nearestLoot,
  cropStage,refreshGardenVisuals,gardenPlotCount,PARKING_POS,GARDEN_POS,modsFor,
  rebuildVehicle,refreshAllVehicles,vehicleStorageCapacity,
  NAV,navPois,setDestination,cancelNavigation,updateNav,planRoute,drawNavScreen,drawCluster,
  healthForVehicle,healthForModel,warningLightsFor,damageVehicle,openRepair,repairRender,
  toggleEngine,VEHICLE_PARTS,SEA,DOCK_POS,HANGAR_POS,RUNWAY,waterAt,
  applyGraphicsQuality,animateDawnGraphics,makePerson,animatePerson,
  cleanControlLayouts,cleanQuality,cleanMags,cleanWeaponSlots,reloadAmount,
  CONTROL_IDS,LAYOUT_IDS,applyControlLayout,openLayoutEditor,closeLayoutEditor,
  applyQualityChoice,equipSlot,startReload,jump,toggleCrouch,toggleProne,
  get stance(){return stance;},get ads(){return isADS();},
  get layoutEditing(){return layoutEditing;},
  dawnQualityObjects,dawnTextures};
refreshHUD();
loop();
