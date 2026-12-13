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
const WORLD_R = 258; // 大地圖: ~2.4x the old radius, ~5.7x the area
const LAKE = {x:42,z:30,r:21};
const POND = {x:-168,z:128,r:24}; // 第二個湖（西邊）
const ZONES = [
  {id:'home',  name:'🏠 湖邊家園', x:0,    z:0,    r:58,  color:'rgba(124,180,90,.55)'},
  {id:'lake',  name:'🎣 明鏡湖',   x:42,   z:30,   r:34,  color:'rgba(61,143,196,.55)'},
  {id:'forest',name:'🌲 霧松森林', x:-150, z:-46,  r:74,  color:'rgba(38,96,52,.62)'},
  {id:'flower',name:'🌸 花海草原', x:158,  z:-96,  r:70,  color:'rgba(232,140,180,.42)'},
  {id:'hills', name:'⛰️ 曙光丘陵', x:-52,  z:-182, r:78,  color:'rgba(150,140,120,.55)'},
  {id:'town',  name:'🏘️ 小鎮遺跡', x:152,  z:142,  r:62,  color:'rgba(190,160,110,.55)'},
  {id:'pond',  name:'🦆 蘆葦湖',   x:-168, z:128,  r:58,  color:'rgba(80,160,190,.5)'},
  {id:'meadow',name:'🌾 南邊牧場', x:-38,  z:168,  r:66,  color:'rgba(190,200,110,.45)'},
];
const BENCHES = [{x:7.5,z:9.5,name:'家園工作台'},{x:146,z:136,name:'小鎮工作台'}];
const SAVE_KEY = 'dawn-home-save-v1'; // key kept across versions: updates never wipe it
const SAVE_VERSION = 5;
const AUTH_KEY = 'dawn-home-auth-v1';

// ---------- weapons (造槍: materials are deliberately cheap/abundant) ----------
const WEAPONS = {
  bow:    {name:'獵弓',   icon:'🏹', dmg:1, cd:.85, range:40,  ammo:0, desc:'安靜好用，箭不用錢'},
  crossbow:{name:'複合弓',icon:'🎯', dmg:3, cd:.8,  range:55,  ammo:0, cost:{wood:4,iron:2}, desc:'弓的升級版，威力大很多'},
  pistol: {name:'手槍',   icon:'🔫', dmg:2, cd:.34, range:48,  ammo:1, cost:{iron:3,wood:1}, desc:'射速快，隨身好帶'},
  shotgun:{name:'霰彈槍', icon:'💥', dmg:5, cd:1.05,range:30,  ammo:1, cost:{iron:5,wood:3}, desc:'近距離一槍超痛'},
  rifle:  {name:'步槍',   icon:'🪖', dmg:3, cd:.62, range:78,  ammo:1, cost:{iron:6,wood:2}, desc:'中遠距離穩定好打獵'},
  sniper: {name:'狙擊槍', icon:'🔭', dmg:7, cd:1.5, range:125, ammo:1, cost:{iron:8,stone:3,wood:2}, desc:'超遠距離，一槍放倒鹿'},
};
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
  part:{name:'改裝零件',icon:'⚙️',cat:'材料',stack:50,desc:'地圖隨機補給箱掉落，改裝車輛很好用'},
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
const VEHICLE_STORAGE_SLOTS = {moto:40,car:100,truck:240};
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
  moto:vehicleModel('moto',raw?.moto).id,truck:vehicleModel('truck',raw?.truck).id});
const cleanOwnedVehicles=raw=>[...new Set(['hatch','scooter','box',
  ...(Array.isArray(raw)?raw.filter(id=>VEHICLE_MODEL_IDS.has(id)):[])])];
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
const emptyVehicleStorage = () => ({moto:{},car:{},truck:{}});
function cleanItemCounts(raw){
  const out={};
  if(!raw||typeof raw!=='object') return out;
  for(const k of ITEM_KEYS){
    const n=Math.floor(Number(raw[k])||0);
    if(n>0) out[k]=Math.min(n,999999);
  }
  for(const w of WEAPON_ORDER){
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
  hp:100, hunger:100, day:1, time:8, // time = hour 0-24
  inv:{wood:20,stone:10,iron:6,ammo:24,fish:0,meat:0,grilledFish:0,stew:0,berry:2,hide:0,seed:6,part:0,tomato:0,cabbage:0,carrot:0,corn:0,pumpkin:0,vegSoup:0,grilledCorn:0,pumpkinStew:0},
  weapon:'bow', weapons:['bow'], outfit:'tee',
  buildMode:false, buildSel:'floor', buildRot:0,
  vehicle:null, fishing:false, muted:false, partnerAI:true,
  camMode:'third', fuel:100, headlights:null, indicator:0,
  backpackTier:0, vehicleStorage:emptyVehicleStorage(), tutorialDone:false,
  vehicleSel:{car:'hatch',moto:'scooter',truck:'box'},
  ownedVehicles:['hatch','scooter','box'], vehicleMods:{}, garden:emptyGarden(),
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
      builds:sv.builds||[], pos:sv.pos||null };
    if(sv.weapon==='gun'&&!localSave.weapons.includes('rifle')) localSave.weapons.push('rifle');
    if(!localSave.weapons.includes('bow')) localSave.weapons.unshift('bow');
    if(!localSave.weapons.includes(localSave.weapon)) localSave.weapons.push(localSave.weapon);
    Object.assign(S.inv, localSave.inv); S.hp=localSave.hp; S.hunger=localSave.hunger;
    S.day=localSave.day; S.time=localSave.time; S.weapon=localSave.weapon;
    S.weapons=localSave.weapons; S.outfit=localSave.outfit;
    S.camMode=localSave.camMode; S.fuel=localSave.fuel;
    S.backpackTier=localSave.backpackTier; S.vehicleStorage=localSave.vehicleStorage;
    S.tutorialDone=localSave.tutorialDone;
    S.vehicleSel=localSave.vehicleSel; S.ownedVehicles=localSave.ownedVehicles;
    S.vehicleMods=localSave.vehicleMods; S.garden=localSave.garden;
    if(localSave.name) S.name=localSave.name;
    if(localSave.room) S.room=localSave.room;
    S.savedBuilds=localSave.builds; S.savedPos=localSave.pos;
  }
}catch(e){ S.savedBuilds=[]; }
function collectSave(updatedAt=Date.now()){
  return { version:SAVE_VERSION, updatedAt, name:S.name, room:S.room,
    inv:{...S.inv}, hp:S.hp, hunger:S.hunger, day:S.day, time:S.time, weapon:S.weapon,
    weapons:[...S.weapons], outfit:S.outfit, camMode:S.camMode, fuel:Math.round(S.fuel),
    backpackTier:S.backpackTier, vehicleStorage:cleanVehicleStorage(S.vehicleStorage),
    tutorialDone:!!S.tutorialDone,
    vehicleSel:cleanVehicleSel(S.vehicleSel), ownedVehicles:cleanOwnedVehicles(S.ownedVehicles),
    vehicleMods:cleanMods(S.vehicleMods), garden:cleanGarden(S.garden),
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
  const weapons=[...new Set([...(a.weapons||[]),...(b.weapons||[]),'bow'])]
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
  return { ...newest, version:SAVE_VERSION, inv, builds, weapons, vehicleStorage,
    vehicleSel:cleanVehicleSel(newest.vehicleSel),
    ownedVehicles:cleanOwnedVehicles([...(a.ownedVehicles||[]),...(b.ownedVehicles||[])]),
    vehicleMods, garden,
    backpackTier:Math.max(a.backpackTier||0,b.backpackTier||0),
    tutorialDone:!!(a.tutorialDone||b.tutorialDone),
    outfit:OUTFIT_IDS.has(newest.outfit)?newest.outfit:'tee',
    day:Math.max(a.day||1,b.day||1),
    updatedAt:Math.max(a.updatedAt||0,b.updatedAt||0) };
}
function applySaveData(sv){
  if(!sv) return;
  suppressSave = true;
  try{
    Object.assign(S.inv, sv.inv||{});
    S.hp=sv.hp??100; S.hunger=sv.hunger??100; S.day=sv.day||1;
    S.time=sv.time??8;
    S.weapon=sv.weapon==='gun'?'rifle':(WEAPONS[sv.weapon]?sv.weapon:'bow');
    S.weapons=[...new Set([...(sv.weapons||[]),'bow',S.weapon])].filter(w=>WEAPONS[w]);
    S.outfit=OUTFIT_IDS.has(sv.outfit)?sv.outfit:'tee';
    S.camMode=sv.camMode==='first'?'first':'third'; S.fuel=sv.fuel??100;
    S.backpackTier=Math.max(0,Math.min(BACKPACK_TIERS.length-1,Math.floor(sv.backpackTier)||0));
    S.vehicleStorage=cleanVehicleStorage(sv.vehicleStorage);
    if(sv.tutorialDone!==undefined) S.tutorialDone=!!sv.tutorialDone;
    S.vehicleSel=cleanVehicleSel(sv.vehicleSel);
    S.ownedVehicles=cleanOwnedVehicles(sv.ownedVehicles);
    S.vehicleMods=cleanMods(sv.vehicleMods); S.garden=cleanGarden(sv.garden);
    if(typeof refreshAllVehicles==='function') refreshAllVehicles();
    if(typeof refreshGardenVisuals==='function') refreshGardenVisuals();
    if(typeof player!=='undefined'&&player){ applyOutfit(player,S.outfit); setHeldWeapon(player,S.weapon); }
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
scene.fog = new THREE.Fog(0xbfd9ea, 95, 420); // 大地圖: fog hides far LOD pop-in
const camera = new THREE.PerspectiveCamera(58, innerWidth/innerHeight, .1, 1100);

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
scene.add(new THREE.Mesh(new THREE.SphereGeometry(760,24,16), skyMat));
// sun disc + stars
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(16,32), new THREE.MeshBasicMaterial({color:0xfff2c0,fog:false,transparent:true,opacity:.95}));
scene.add(sunDisc);
const starGeo = new THREE.BufferGeometry(); { const pts=[]; for(let i=0;i<900;i++){const a=rand(0,Math.PI*2),e=rand(.05,1.4),r=720;pts.push(Math.cos(a)*Math.cos(e)*r,Math.sin(e)*r,Math.sin(a)*Math.cos(e)*r);} starGeo.setAttribute('position',new THREE.Float32BufferAttribute(pts,3)); }
const stars = new THREE.Points(starGeo,new THREE.PointsMaterial({color:0xffffff,size:1.6,fog:false,transparent:true,opacity:0}));
scene.add(stars);
// clouds
const clouds=[];
{ const cm=new THREE.MeshStandardMaterial({color:0xffffff,transparent:true,opacity:.82,roughness:1});
  for(let i=0;i<16;i++){ const g=new THREE.Group(); const n=3+(Math.random()*3|0);
    for(let j=0;j<n;j++){ const s=new THREE.Mesh(new THREE.SphereGeometry(rand(3,7),10,8),cm); s.position.set(j*rand(3,5)-n*2,rand(-.6,.6),rand(-2,2)); s.scale.y=.45; g.add(s);}
    g.position.set(rand(-330,330),rand(52,86),rand(-330,330)); scene.add(g); clouds.push(g);} }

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
const grassTex=noiseTexture('#ffffff',['#cfe8c0','#9cc98a','#e8f2d8','#7fae6d']); grassTex.repeat.set(120,120);
const woodTex=noiseTexture('#c99a63',['#a97a45','#e0b47e','#8a5f33'],1500,true);

// ---------- terrain ----------
const gauss=(x,z,cx,cz,r)=>Math.exp(-((x-cx)**2+(z-cz)**2)/(r*r));
function groundH(x,z){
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
  const edge = clamp((Math.hypot(x,z)-238)/42,0,1); h += edge*edge*20; // rim mountains
  return h;
}
{
  const geo = new THREE.PlaneGeometry(640,640,150,150); geo.rotateX(-Math.PI/2);
  const pos = geo.attributes.position, colors=[];
  const cGrass=new THREE.Color(0x5d9c46),cGrass2=new THREE.Color(0x7cb45a),cSand=new THREE.Color(0xd9c08a),
        cRock=new THREE.Color(0x8a8d90),cDeep=new THREE.Color(0x3f6b35),
        cForest=new THREE.Color(0x2e6b38),cFlower=new THREE.Color(0x9cc46a),
        cPink=new THREE.Color(0xe8a0c0),cTown=new THREE.Color(0xb8a888),
        cMeadow=new THREE.Color(0xa8bc62), tmp=new THREE.Color();
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i),h=groundH(x,z); pos.setY(i,h);
    const dLake=Math.hypot(x-LAKE.x,z-LAKE.z), dPond=Math.hypot(x-POND.x,z-POND.z);
    if(h<.35&&(dLake<LAKE.r+7||dPond<POND.r+7)) tmp.copy(cSand);
    else if(h>13) tmp.copy(cRock);
    else {
      tmp.copy(cGrass).lerp(cGrass2, (Math.sin(x*1.7+z*2.3)+1)/2).lerp(cDeep,clamp(h/9,0,.5));
      tmp.lerp(cForest, gauss(x,z,-150,-46,74)*.75);
      tmp.lerp(cFlower, gauss(x,z,158,-96,68)*.7);
      if(gauss(x,z,158,-96,60)>.35&&Math.sin(x*2.6)*Math.cos(z*2.9)>.55) tmp.lerp(cPink,.55);
      tmp.lerp(cTown, gauss(x,z,152,142,54)*.8);
      tmp.lerp(cMeadow, gauss(x,z,-38,168,60)*.65);
    }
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
const pondWater = water.clone(); pondWater.scale.setScalar((POND.r+3.5)/(LAKE.r+3.5));
pondWater.position.set(POND.x,.1,POND.z); scene.add(pondWater);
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
// Inter-zone roads: home <-> every zone, so driving/riding tours the map.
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
];
{
  const roadMat=new THREE.MeshStandardMaterial({color:0x454a52,roughness:.92});
  const lineMat=new THREE.MeshBasicMaterial({color:0xf5d76e});
  const segGeo=new THREE.BoxGeometry(5.6,.09,1); // scaled per segment (shared geo)
  const dashGeo=new THREE.BoxGeometry(.28,.1,1.7);
  for(const line of ROAD_LINES){
    for(let sIdx=0;sIdx<line.length-1;sIdx++){
      const [ax,az]=line[sIdx],[bx,bz]=line[sIdx+1];
      const steps=Math.ceil(Math.hypot(bx-ax,bz-az)/6);
      for(let i=0;i<steps;i++){
        const x=ax+(bx-ax)*(i+.5)/steps, z=az+(bz-az)*(i+.5)/steps;
        const seg=new THREE.Mesh(segGeo,roadMat);
        seg.scale.z=Math.hypot(bx-ax,bz-az)/steps+.5;
        seg.position.set(x,groundH(x,z)+.08,z);
        seg.rotation.y=Math.atan2(bx-ax,bz-az);
        seg.receiveShadow=true; scene.add(seg);
        roadPts.push(new THREE.Vector3(x,0,z));
        if(i%2===0){ const dash=new THREE.Mesh(dashGeo,lineMat);
          dash.position.set(x,groundH(x,z)+.13,z); dash.rotation.y=seg.rotation.y; scene.add(dash); }
      }
    }
  }
}
// 高速公路大環線 (ETS-style long loop) + connectors to the inner ring.
const HIGHWAY=[];
for(let i=0;i<140;i++){ const a=i/140*Math.PI*2;
  HIGHWAY.push([Math.cos(a)*212,Math.sin(a)*196]); }
{
  const roadMat=new THREE.MeshStandardMaterial({color:0x33373e,roughness:.9});
  const lineMat=new THREE.MeshBasicMaterial({color:0xffffff});
  const segGeo=new THREE.BoxGeometry(8.6,.1,1);
  const dashGeo=new THREE.BoxGeometry(.3,.11,2.2);
  const drawSeg=(ax,az,bx,bz,width)=>{
    const len=Math.hypot(bx-ax,bz-az);
    const seg=new THREE.Mesh(segGeo,roadMat);
    seg.scale.set(width/8.6,1,len+.6);
    const mx=(ax+bx)/2,mz=(az+bz)/2;
    seg.position.set(mx,groundH(mx,mz)+.09,mz);
    seg.rotation.y=Math.atan2(bx-ax,bz-az);
    seg.receiveShadow=true; scene.add(seg);
    roadPts.push(new THREE.Vector3(mx,0,mz));
  };
  for(let i=0;i<HIGHWAY.length;i++){
    const [ax,az]=HIGHWAY[i],[bx,bz]=HIGHWAY[(i+1)%HIGHWAY.length];
    drawSeg(ax,az,bx,bz,8.6);
    if(i%2===0){ const dash=new THREE.Mesh(dashGeo,lineMat);
      dash.position.set(ax,groundH(ax,az)+.15,az);
      dash.rotation.y=Math.atan2(bx-ax,bz-az); scene.add(dash); }
  }
  // connectors: inner ring -> highway (E/W/N/S)
  for(const line of [[[62,0],[130,-6],[206,-4]],[[-62,0],[-132,10],[-206,6]],
                     [[0,-52],[-8,-126],[-4,-192]],[[6,52],[14,128],[8,192]]]){
    for(let i=0;i<line.length-1;i++) drawSeg(...line[i],...line[i+1],7);
  }
  // guardrail posts + streetlights along highway (instanced, cheap)
  const postI=new THREE.InstancedMesh(new THREE.BoxGeometry(.16,.75,.16),
    new THREE.MeshStandardMaterial({color:0xb9c2cc,metalness:.6,roughness:.4}),HIGHWAY.length*2);
  const poleI=new THREE.InstancedMesh(new THREE.CylinderGeometry(.07,.09,5.6,6),
    new THREE.MeshStandardMaterial({color:0x4a5568,metalness:.6,roughness:.5}),70);
  const headI=new THREE.InstancedMesh(new THREE.BoxGeometry(.9,.14,.3),
    new THREE.MeshBasicMaterial({color:0xffe9b0}),70);
  const m4=new THREE.Matrix4(); let pi=0,li=0;
  HIGHWAY.forEach(([x,z],i)=>{
    const [nx,nz]=HIGHWAY[(i+1)%HIGHWAY.length];
    const ang=Math.atan2(nx-x,nz-z), px=Math.cos(ang), pz=-Math.sin(ang);
    for(const side of [-4.6,4.6]){
      m4.makeRotationY(ang); m4.setPosition(x+px*side,groundH(x+px*side,z+pz*side)+.4,z+pz*side);
      postI.setMatrixAt(pi++,m4);
    }
    if(i%2===0&&li<70){
      const lx=x+px*5.4,lz=z+pz*5.4,ly=groundH(lx,lz);
      m4.identity(); m4.setPosition(lx,ly+2.8,lz); poleI.setMatrixAt(li,m4);
      m4.makeRotationY(ang); m4.setPosition(lx-px*.5,ly+5.6,lz-pz*.5); headI.setMatrixAt(li,m4);
      li++;
    }
  });
  poleI.count=headI.count=li;
  scene.add(postI,poleI,headI);
}
const GAS_STATIONS=[{x:24,z:-16,name:'湖邊加油站'},{x:138,z:118,name:'小鎮加油站'}];
function nearRoad(x,z){ return roadPts.some(p=>Math.hypot(p.x-x,p.z-z)<6); }

// ---------- materials / builders ----------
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
// Harvestable trees/rocks spread over the whole big map (denser in forest/hills).
function scatterPos(cx,cz,r){ const a=rand(0,6.28),d=Math.sqrt(Math.random())*r;
  return [cx+Math.cos(a)*d, cz+Math.sin(a)*d]; }
function clearOfWaterRoad(x,z){
  return Math.hypot(x-LAKE.x,z-LAKE.z)>LAKE.r+5 && Math.hypot(x-POND.x,z-POND.z)>POND.r+5
    && !nearRoad(x,z) && Math.hypot(x,z)<WORLD_R-8;
}
for(const [cx,cz,r,n] of [[0,0,96,52],[-150,-46,68,64],[158,-96,58,20],[-52,-182,66,26],
    [-168,128,50,22],[-38,168,56,18],[152,142,48,10]]){
  for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r); if(clearOfWaterRoad(x,z)) makeTree(x,z); }
}
for(const [cx,cz,r,n] of [[0,0,96,22],[-52,-182,68,30],[-150,-46,62,14],[152,142,50,12],[158,-96,54,8]]){
  for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r); if(clearOfWaterRoad(x,z)) makeRock(x,z); }
}
// Scrap piles (廢鐵): abundant iron for 造槍, esp. in town ruins. Easy on purpose.
function makeScrap(x,z){
  const g=new THREE.Group();
  const rust=new THREE.MeshStandardMaterial({color:0x9a5a34,roughness:.7,metalness:.45});
  const steel=new THREE.MeshStandardMaterial({color:0x8d99a6,roughness:.45,metalness:.7});
  g.add(box(1.15,.5,.8,rust,0,.3,0));
  const pipe=cyl(.13,.13,1.5,steel,.2,.62,.1,8); pipe.rotation.z=Math.PI/2.3; g.add(pipe);
  const sheet=box(.9,.07,.7,steel,-.3,.68,-.15); sheet.rotation.set(.4,.5,.2); g.add(sheet);
  g.add(cyl(.3,.3,.55,rust,.55,.3,.35,10)); // barrel
  g.position.set(x,groundH(x,z),z); g.rotation.y=rand(0,6.28); scene.add(g);
  harvestables.push({kind:'scrap',group:g,hp:3,r:1.25});
}
for(const [cx,cz,r,n] of [[152,142,46,26],[0,0,80,10],[-150,-46,58,6],[-52,-182,58,8]]){
  for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r); if(clearOfWaterRoad(x,z)) makeScrap(x,z); }
}
// Decorative forest via InstancedMesh (mobile perf): hundreds of trees, 3 draw calls.
{
  const spots=[];
  const addSpots=(cx,cz,r,n)=>{ for(let i=0;i<n;i++){ const [x,z]=scatterPos(cx,cz,r);
    if(clearOfWaterRoad(x,z)) spots.push([x,z,rand(.9,1.9)]); } };
  addSpots(-150,-46,76,330); addSpots(-52,-182,72,150); addSpots(0,0,110,90);
  addSpots(-168,128,56,80); addSpots(158,-96,62,50); addSpots(-38,168,60,45);
  const trunkI=new THREE.InstancedMesh(new THREE.CylinderGeometry(.17,.28,2.4,6),M.trunk,spots.length);
  const coneI=new THREE.InstancedMesh(new THREE.ConeGeometry(1.75,4.6,8),M.leaf,spots.length);
  const ballI=new THREE.InstancedMesh(new THREE.SphereGeometry(1.6,9,7),M.leaf2,spots.length);
  const m4=new THREE.Matrix4(), q=new THREE.Quaternion(), e=new THREE.Euler(), v=new THREE.Vector3(), sc=new THREE.Vector3();
  let ci=0,bi=0;
  spots.forEach(([x,z,k],i)=>{
    const y=groundH(x,z);
    e.set(0,rand(0,6.28),0); q.setFromEuler(e);
    m4.compose(v.set(x,y+1.2*k,z),q,sc.set(k,k,k)); trunkI.setMatrixAt(i,m4);
    if(i%2===0){ m4.compose(v.set(x,y+4.3*k,z),q,sc.set(k,k,k)); coneI.setMatrixAt(ci++,m4); }
    else { m4.compose(v.set(x,y+3.7*k,z),q,sc.set(k,k*1.05,k)); ballI.setMatrixAt(bi++,m4); }
  });
  coneI.count=ci; ballI.count=bi;
  trunkI.castShadow=coneI.castShadow=ballI.castShadow=true;
  scene.add(trunkI,coneI,ballI);
}
// grass tufts + flowers
{
  const gm=new THREE.MeshStandardMaterial({color:0x69b84e,roughness:1});
  const inst=new THREE.InstancedMesh(new THREE.ConeGeometry(.13,.34,5),gm,1600);
  const m4=new THREE.Matrix4(); let n=0;
  while(n<1600){ const a=rand(0,6.28),d=rand(4,248),x=Math.cos(a)*d,z=Math.sin(a)*d;
    if(Math.hypot(x-LAKE.x,z-LAKE.z)<LAKE.r||Math.hypot(x-POND.x,z-POND.z)<POND.r) continue;
    m4.makeRotationY(rand(0,6)); m4.setPosition(x,groundH(x,z)+.22,z); inst.setMatrixAt(n++,m4); }
  scene.add(inst);
  const fm=[0xff7eb6,0xffd166,0xffffff,0xc39bff].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.6}));
  for(let i=0;i<170;i++){ const [x,z]=i<110?scatterPos(158,-96,58):scatterPos(0,0,80);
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

// ---------- landmarks: 小鎮遺跡 / 風車 / 燈塔 / 路牌 / 工作台 ----------
function makeHouse(x,z,rot,wallColor,roofColor,broken=false){
  const g=new THREE.Group();
  const wallM=new THREE.MeshStandardMaterial({color:wallColor,roughness:.9});
  const roofM=new THREE.MeshStandardMaterial({color:roofColor,roughness:.8});
  g.add(box(6,.3,5,M.stone,0,.15,0));
  g.add(box(6,broken?1.7:3.1,.25,wallM,0,(broken?1.7:3.1)/2+.3,-2.4));
  g.add(box(6,broken?1.1:3.1,.25,wallM,0,(broken?1.1:3.1)/2+.3,2.4));
  g.add(box(.25,3.1,5,wallM,-2.9,1.85,0));
  if(!broken) g.add(box(.25,3.1,5,wallM,2.9,1.85,0));
  else g.add(box(.25,1.4,2.6,wallM,2.9,1,-1.1));
  if(!broken){
    const roof=new THREE.Mesh(new THREE.CylinderGeometry(3.4,3.4,6.8,3,1),roofM);
    roof.rotation.z=Math.PI/2; roof.rotation.y=Math.PI/2; roof.scale.set(1,1,.55);
    roof.position.y=4.15; roof.castShadow=true; g.add(roof);
    g.add(box(1.1,2.1,.12,M.woodDark,0,1.35,2.55));
    [-1.9,1.9].forEach(wx=>{ const win=box(1.05,1.05,.08,M.glass,wx,2,2.55); g.add(win); });
    g.add(box(.55,1.3,.55,M.stone,1.9,4.6,-1)); // chimney
  } else {
    const beam=box(5.6,.22,.22,M.woodDark,0,2.5,0); beam.rotation.z=.16; g.add(beam);
    g.add(box(1.4,.8,1.1,M.stone,-1.4,.55,.8));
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
  g.position.set(x,groundH(x,z),z); g.rotation.y=rot; scene.add(g);
  const label=nameSprite('🔫 工作台','#ffd98a'); label.position.y=2.7; g.add(label);
}
BENCHES.forEach((b,i)=>makeBench(b.x,b.z,i?2.4:-.6));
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
function makePerson({skin=0xf2c49b,shirt=0x2e6fb7,pants=0x33415c,hair=0x2b2118,longHair=false}={}){
  const g=new THREE.Group();
  const mSkin=new THREE.MeshStandardMaterial({color:skin,roughness:.65});
  const mShirt=new THREE.MeshStandardMaterial({color:shirt,roughness:.8});
  const mPants=new THREE.MeshStandardMaterial({color:pants,roughness:.85});
  const mHair=new THREE.MeshStandardMaterial({color:hair,roughness:.9});
  const torso=box(.52,.72,.3,mShirt,0,1.12,0); g.add(torso);
  g.add(sph(.27,mSkin,0,1.78,0));
  const hairTop=sph(.285,mHair,0,1.86,-.04); hairTop.scale.set(1,.82,1); g.add(hairTop);
  const longHairMesh=box(.42,.72,.14,mHair,0,1.42,-.24);
  longHairMesh.visible=longHair; g.add(longHairMesh);
  const outfitGroup=new THREE.Group(); g.add(outfitGroup); // skirt/robe/hat rebuilt per outfit
  const mkLimb=(x,y,mat,len,r)=>{ const pivot=new THREE.Group(); pivot.position.set(x,y,0);
    const limb=cyl(r,r*.85,len,mat,0,-len/2,0,8); pivot.add(limb); g.add(pivot); return pivot; };
  const armL=mkLimb(-.34,1.42,mShirt,.68,.09), armR=mkLimb(.34,1.42,mShirt,.68,.09);
  const armMeshL=armL.children[0], armMeshR=armR.children[0];
  armL.add(sph(.09,mSkin,0,-.7,0)); armR.add(sph(.09,mSkin,0,-.7,0));
  const legL=mkLimb(-.15,.78,mPants,.78,.11), legR=mkLimb(.15,.78,mPants,.78,.11);
  const legMeshL=legL.children[0], legMeshR=legR.children[0];
  // held weapon (bow / gun toggled)
  const bow=new THREE.Group();
  const arc=new THREE.Mesh(new THREE.TorusGeometry(.42,.028,6,20,Math.PI*1.15),M.woodDark);
  arc.rotation.z=Math.PI*.92; bow.add(arc);
  const string=new THREE.Mesh(new THREE.CylinderGeometry(.006,.006,.78,4),M.white); string.position.x=.1; bow.add(string);
  bow.position.set(0,-.68,.12); bow.rotation.x=.4; armR.add(bow);
  // distinct held-weapon models, toggled by setHeldWeapon()
  const metal=new THREE.MeshStandardMaterial({color:0x2b2f36,roughness:.35,metalness:.65});
  const mkGun=(len,bodyH,stock,scope,mag)=>{
    const gun=new THREE.Group();
    gun.add(box(.07,bodyH,len,metal,0,0,len/2-.12));
    gun.add(cyl(.028,.028,len*.45,metal,0,.035,len*.78,7)).children;
    gun.children[gun.children.length-1].rotation.x=Math.PI/2;
    if(stock) gun.add(box(.06,.17,.34,M.woodDark,0,-.09,-.2));
    if(mag) { const mg=box(.055,.24,.1,metal,0,-.17,.14); mg.rotation.x=.25; gun.add(mg); }
    if(scope){ const sc=cyl(.045,.045,.3,metal,0,.13,.22,8); sc.rotation.x=Math.PI/2; gun.add(sc); }
    gun.add(box(.05,.15,.07,metal,0,-.13,-.02)); // grip
    gun.position.set(0,-.68,.1); gun.rotation.x=Math.PI/2.15; gun.visible=false; armR.add(gun);
    return gun;
  };
  const crossbow=new THREE.Group();
  crossbow.add(box(.07,.09,.78,M.woodDark,0,0,.18));
  const cbArc=new THREE.Mesh(new THREE.TorusGeometry(.4,.026,6,18,Math.PI*.95),M.woodDark);
  cbArc.rotation.set(0,Math.PI/2,Math.PI*.52); cbArc.position.z=.52; crossbow.add(cbArc);
  crossbow.position.set(0,-.68,.1); crossbow.rotation.x=Math.PI/2.15; crossbow.visible=false; armR.add(crossbow);
  const held={ bow, crossbow,
    pistol:mkGun(.42,.1,false,false,true),
    shotgun:mkGun(.95,.13,true,false,false),
    rifle:mkGun(1.05,.12,true,false,true),
    sniper:mkGun(1.45,.12,true,true,true) };
  g.userData={armL,armR,legL,legR,bow,gun:held.rifle,held,torso,outfitGroup,
    mShirt,mPants,mHair,hairTop,longHairMesh,armMeshL,armMeshR,legMeshL,legMeshR,
    outfitId:null,walkPhase:0};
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
  u.mShirt.metalness=o.metal?.55:0; u.mShirt.roughness=o.metal?.35:.8;
  u.longHairMesh.visible=!!o.longHair;
  // rebuild shape layer (dress / robe / coat / hat / tie / belt)
  while(u.outfitGroup.children.length) u.outfitGroup.remove(u.outfitGroup.children[0]);
  const accent=new THREE.MeshStandardMaterial({color:o.accent,roughness:.65,metalness:o.metal?.4:0});
  const shirtM=u.mShirt;
  if(o.shape==='dress'||o.shape==='robe'){
    const skirt=new THREE.Mesh(new THREE.CylinderGeometry(.3,o.shape==='dress'?.62:.48,1.02,14,1,true),shirtM);
    skirt.position.y=.72; skirt.castShadow=true; u.outfitGroup.add(skirt);
    const hem=new THREE.Mesh(new THREE.TorusGeometry(o.shape==='dress'?.62:.48,.035,6,20),accent);
    hem.rotation.x=Math.PI/2; hem.position.y=.22; u.outfitGroup.add(hem);
  }
  if(o.shape==='coat'){
    const coat=new THREE.Mesh(new THREE.CylinderGeometry(.32,.44,.78,12,1,true),shirtM);
    coat.position.y=.86; coat.castShadow=true; u.outfitGroup.add(coat);
  }
  // belt / sash / collar / tie: reads clearly at a distance
  const belt=new THREE.Mesh(new THREE.TorusGeometry(.3,.045,6,18),accent);
  belt.rotation.x=Math.PI/2; belt.position.y=1.02; belt.scale.set(1,1,.72); u.outfitGroup.add(belt);
  u.outfitGroup.add(box(.34,.1,.34,accent,0,1.5,0)); // collar
  if(o.tie) u.outfitGroup.add(box(.09,.42,.03,new THREE.MeshStandardMaterial({color:0xa83226}),0,1.22,.17));
  if(o.id==='hanfu'||o.id==='hanfu2'||o.id==='wuxia'||o.id==='emperor'){
    const cross=box(.1,.62,.03,accent,.1,1.24,.16); cross.rotation.z=.5; u.outfitGroup.add(cross);
    const cross2=box(.1,.62,.03,accent,-.1,1.24,.16); cross2.rotation.z=-.5; u.outfitGroup.add(cross2);
  }
  if(o.id==='knight') u.outfitGroup.add(sph(.17,accent,-.36,1.46,0)),u.outfitGroup.add(sph(.17,accent,.36,1.46,0));
  // hats / hair
  const hatY=2.02;
  if(o.hat==='cap'||o.hat==='straw'){
    const brim=cyl(o.hat==='straw'?.46:.34,o.hat==='straw'?.46:.34,.045,
      o.hat==='straw'?new THREE.MeshStandardMaterial({color:0xe3c878,roughness:1}):accent,0,hatY,0,14);
    u.outfitGroup.add(brim);
    const top=sph(.27,o.hat==='straw'?brim.material:accent,0,hatY+.03,0); top.scale.y=.62; u.outfitGroup.add(top);
  } else if(o.hat==='cowboy'){
    const brim=cyl(.48,.52,.05,new THREE.MeshStandardMaterial({color:0x6b4423,roughness:.9}),0,hatY,0,16);
    brim.rotation.x=.08; u.outfitGroup.add(brim);
    const top=cyl(.24,.29,.3,brim.material,0,hatY+.16,0,12); u.outfitGroup.add(top);
  } else if(o.hat==='helmet'){
    const helm=sph(.32,new THREE.MeshStandardMaterial({color:0xb9c2cc,metalness:.7,roughness:.3}),0,1.86,0);
    helm.scale.y=1.12; u.outfitGroup.add(helm);
    u.outfitGroup.add(box(.07,.3,.5,accent,0,2.22,0)); // plume
  } else if(o.hat==='bun'){
    u.outfitGroup.add(sph(.15,u.mHair,0,2.14,-.06));
    const pin=cyl(.018,.018,.5,accent,0,2.16,-.06,5); pin.rotation.z=Math.PI/2.3; u.outfitGroup.add(pin);
  } else if(o.hat==='hood'){
    const hood=sph(.34,shirtM,0,1.86,-.07); hood.scale.set(1,1.05,1); u.outfitGroup.add(hood);
  }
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
applyOutfit(player,S.outfit); setHeldWeapon(player,S.weapon);
const partner = makePerson({shirt:0xe56b9a,pants:0x6b4a8a,hair:0x1d1410,longHair:true});
applyOutfit(partner,'sundress'); setHeldWeapon(partner,'bow');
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

// ---------- vehicles ----------
function makeCar(color=0xc23b3b,model=null){
  const g=new THREE.Group();
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.25,metalness:.55,clearcoat:.7});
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
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.3,metalness:.5,clearcoat:.6});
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
  const paint=new THREE.MeshPhysicalMaterial({color,roughness:.3,metalness:.5,clearcoat:.6});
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
    const seatY=truck?1.95:1.02, dashZ=truck?3.05:1.28, width=truck?2.25:1.78;
    g.add(box(width,.42,.55,dashM,0,seatY-.18,dashZ));                 // dashboard
    g.add(box(width,.09,.6,trimM,0,seatY+.05,dashZ));                  // trim strip
    g.add(box(width*.34,.3,.1,dashM,0,seatY+.02,dashZ-.3));            // centre screen housing
    const screen=new THREE.Mesh(new THREE.PlaneGeometry(width*.3,.24),
      new THREE.MeshBasicMaterial({color:0x1d4e5e}));
    screen.position.set(0,seatY+.02,dashZ-.36); screen.rotation.y=Math.PI; g.add(screen);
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
];
vehicles[0].group.position.set(PARKING_POS.x-3,groundH(PARKING_POS.x-3,PARKING_POS.z),PARKING_POS.z); vehicles[0].group.rotation.y=.15;
vehicles[1].group.position.set(PARKING_POS.x+2.5,groundH(PARKING_POS.x+2.5,PARKING_POS.z+1),PARKING_POS.z+1); vehicles[1].group.rotation.y=-.4;
vehicles[2].group.position.set(PARKING_POS.x+1,groundH(PARKING_POS.x+1,PARKING_POS.z-7),PARKING_POS.z-7); vehicles[2].group.rotation.y=Math.PI/2;
vehicles.forEach(v=>{
  v.cockpit=makeCockpit(v.kind);
  v.group.add(v.cockpit);
  // indicator lamps (blink with Z/X)
  v.indL=new THREE.Mesh(new THREE.SphereGeometry(.09,8,8),new THREE.MeshBasicMaterial({color:0x554411}));
  v.indR=v.indL.clone(); v.indR.material=new THREE.MeshBasicMaterial({color:0x554411});
  const fz=v.kind==='truck'?3.55:v.kind==='car'?2.2:.98, fy=v.kind==='truck'?1.0:.72, fx=v.kind==='moto'?.3:.78;
  v.indL.position.set(-fx,fy,fz); v.indR.position.set(fx,fy,fz);
  v.group.add(v.indL,v.indR);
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
    :kind==='moto'?makeMotorcycle(paintColor,model):makeTruck(paintColor,model);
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
  scene.remove(old); scene.add(g); v.group=g;
  applyVehicleStats(v);
}
function refreshAllVehicles(){ vehicles.forEach(v=>rebuildVehicle(v)); }
refreshAllVehicles();
function spawnVehicleAtParking(v){
  const spots={car:[PARKING_POS.x-3,PARKING_POS.z,.15],moto:[PARKING_POS.x+2.5,PARKING_POS.z+1,-.4],
    truck:[PARKING_POS.x+1,PARKING_POS.z-7,Math.PI/2]};
  const [x,z,r]=spots[v.kind];
  v.group.position.set(x,groundH(x,z),z); v.group.rotation.y=r; v.speed=0;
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
  else if(type==='gardenBed'){ g.add(box(2.5,.34,2.2,mat(new THREE.MeshStandardMaterial({color:0x6b4a2e,roughness:1})),0,.2,0));
    [[0,-1.12],[0,1.12]].forEach(([x,z])=>g.add(box(2.6,.42,.12,mat(M.wood),x,.22,z)));
    [-.8,0,.8].forEach(x=>{ g.add(cyl(.035,.05,.55,mat(M.leaf2),x,.6,0,6));
      g.add(sph(.19,mat(M.leaf2),x,.95,0)); }); }
  else if(type==='fence'){ [-1.35,-.45,.45,1.35].forEach(x=>g.add(box(.13,1.05,.13,mat(M.wood),x,.52,0)));
    g.add(box(3,.1,.08,mat(M.wood),0,.88,0)); g.add(box(3,.1,.08,mat(M.wood),0,.42,0)); }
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

// ---------- UI ----------
const INV_LABELS={wood:'🪵 木材',stone:'🪨 石頭',iron:'🔩 鐵料',ammo:'🧨 子彈',fish:'🐟 生魚',meat:'🍖 生肉',grilledFish:'🍽️ 烤魚',stew:'🍲 燉肉',berry:'🫐 野莓',hide:'🧶 皮革',seed:'🌱 種子',part:'⚙️ 改裝零件',tomato:'🍅 番茄',cabbage:'🥬 高麗菜',carrot:'🥕 紅蘿蔔',corn:'🌽 玉米',pumpkin:'🎃 南瓜',vegSoup:'🥣 蔬菜湯',grilledCorn:'🍢 烤玉米',pumpkinStew:'🍛 南瓜燉肉'};
let toastTimer=null;
function toast(msg,ms=2600){ const t=$('toast'); t.textContent=msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.add('hidden'),ms); }
function refreshHUD(){
  $('hpFill').style.width=clamp(S.hp,0,100)+'%'; $('hpText').textContent=Math.round(S.hp);
  $('hungerFill').style.width=clamp(S.hunger,0,100)+'%'; $('hungerText').textContent=Math.round(S.hunger);
  const bagUsed=backpackSlotsUsed(), bagCap=backpackCapacity();
  $('inventory').innerHTML=`<div class="invItem">🎒 背包 <b>${bagUsed}/${bagCap}</b>（I）</div>`
    +['wood','stone','iron','ammo'].map(k=>
      `<div class="invItem">${INV_LABELS[k]} <b>${S.inv[k]}</b></div>`).join('');
  const w=WEAPONS[S.weapon];
  $('weaponLabel').textContent=`${w.icon} ${w.name}${w.ammo?`・子彈 ${S.inv.ammo}`:''}（7 切換・C 造槍）`;
  const bw=$('btnWeapon'); if(bw) bw.textContent=w.icon;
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
// ---------- 背包 / 車輛儲物 ----------
let bagTab='全部', bagSelected=null; // {source:'bag'|'vehicle',kind:'item'|'weapon'|'outfit',id}
const backpackCapacity=()=>BACKPACK_TIERS[S.backpackTier].slots;
function backpackSlotsUsed(){
  let used=S.weapons.length; // each carried weapon takes one slot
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
  let best=null,bd=4.8;
  for(const v of vehicles){ const d=dist2D(player.position,v.group.position);
    if(d<bd){ bd=d; best=v; } }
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
    desc=d.desc+(d.food?'・可以吃':'');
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
    desc=`${w.desc}・威力 ${w.dmg}・射程 ${w.range}m${w.ammo?'・使用子彈':''}`;
    if(source==='bag'){
      if(S.weapon!==id) actions+=`<button class="bagAction" data-bag-act="equipWeapon">裝備</button>`;
      if(v&&id!=='bow'&&S.weapon!==id) actions+=`<button class="bagAction" data-bag-act="toVehicle1">🚙 放到車上</button>`;
      if(id!=='bow'&&S.weapon!==id) actions+=`<button class="bagAction danger" data-bag-act="discardWeapon">丟棄武器</button>`;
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
    if(act==='eat') eatItem(id);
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
  {icon:'🧭',title:'移動和鏡頭',text:'電腦用 WASD 移動、拖曳畫面轉鏡頭；手機用左邊搖桿，拖曳右半畫面看四周。按 M 可以看大地圖。'},
  {icon:'🪓',title:'收集和互動',text:'靠近樹、石頭、廢鐵、湖邊或營火，按 E（手機按「互動」）就能砍樹、挖礦、釣魚和煮飯。'},
  {icon:'🎒',title:'背包和製作',text:'按 I 開大背包，東西會自動堆疊。按 C 開工作台，可以造槍、做子彈，也能便宜升級更大的背包。'},
  {icon:'🏠',title:'蓋自己的家',text:'按 B 進建造模式，選地板、牆壁、屋頂等建材，移到想要的位置放置。材料不夠就先去收集。'},
  {icon:'🚗',title:'開車兜風',text:'靠近機車、汽車或卡車按 E 上車，WASD 駕駛。按 V 切換第一／第三人稱，第一人稱有歐卡式駕駛艙。'},
  {icon:'🚙',title:'背包滿了搬上車',text:'背包滿了不用丟：走到車旁按 T，把東西搬到車上。機車 40 格起、汽車 100 格起、卡車 240 格起，夥伴也能共用。'},
  {icon:'🌱',title:'車庫和菜園',text:'家旁邊有停車區，按 P 選車和改裝；菜園按 E 種菜澆水收成。地圖上還會隨機出現補給箱，靠近按 E 撿。'},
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
  S.weapon=id; setHeldWeapon(player,id); refreshHUD(); save();
  if(announce) toast(`${WEAPONS[id].icon} 換上${WEAPONS[id].name}`);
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
      <small>${w.desc}・威力 ${w.dmg}・射程 ${w.range}m${w.ammo?'・用子彈':''}</small>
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
    +backpackUpgradeHtml()
    +`<p class="panelNote">🎒 背包 ${backpackSlotsUsed()}/${backpackCapacity()} 格・目前材料：🪵 ${S.inv.wood}　🪨 ${S.inv.stone}　🔩 ${S.inv.iron}（挖石頭、撿小鎮廢鐵都拿得到鐵料）</p>`;
  document.querySelectorAll('[data-craft]').forEach(b=>b.onclick=()=>{
    const id=b.dataset.craft,w=WEAPONS[id];
    if(S.weapons.includes(id)||!canAfford(w.cost)) return;
    if(backpackFreeSlots()<1){ toast(backpackFullHint()); return; }
    payCost(w.cost); S.weapons.push(id); equipWeapon(id,false);
    beep(880,.2,'triangle',.09); toast(`🔫 做好了 ${w.icon} ${w.name}！按 F 射擊、7 切換`);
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
  $('garageTabs').innerHTML=[['car','🚗 汽車'],['moto','🏍️ 機車'],['truck','🚛 卡車']]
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
      ${active?`<button class="craftBtn owned" data-spawn-vehicle="${kind}">停到停車區</button>`
        :owned?`<button class="craftBtn" data-select-vehicle="${m.id}">選這台</button>`
        :`<button class="craftBtn" data-unlock-vehicle="${m.id}" ${canAfford(m.cost||{})?'':'disabled'}>解鎖</button>`}
      </div>`;
  }).join('');
  document.querySelectorAll('[data-select-vehicle]').forEach(b=>b.onclick=()=>{
    S.vehicleSel[kind]=b.dataset.selectVehicle;
    const v=vehicles.find(x=>x.kind===kind);
    rebuildVehicle(v); if(S.vehicle!==v) spawnVehicleAtParking(v);
    const m=vehicleModel(kind,b.dataset.selectVehicle);
    toast(`${m.icon} 換成${m.name}，已停在家園停車區`);
    netSend({type:'action',text:`${S.name} 換了${m.name} ${m.icon}`});
    beep(760,.15,'triangle',.08); refreshHUD(); garageRender(); save(true);
  });
  document.querySelectorAll('[data-unlock-vehicle]').forEach(b=>b.onclick=()=>{
    const m=vehicleModel(kind,b.dataset.unlockVehicle);
    if(!canAfford(m.cost||{})) return;
    payCost(m.cost||{}); S.ownedVehicles.push(m.id); S.vehicleSel[kind]=m.id;
    const v=vehicles.find(x=>x.kind===kind); rebuildVehicle(v); spawnVehicleAtParking(v);
    toast(`🎉 解鎖${m.icon} ${m.name}！已停到停車區`);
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
for(let i=0;i<26;i++) spawnLoot();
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
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{ $(b.dataset.close).classList.add('hidden'); if(b.dataset.close==='fishPanel') S.fishing=false; });

// ---------- input ----------
const keys={}; let camYaw=.6, camPitch=.34, camDist=10.5;
addEventListener('keydown',e=>{
  if(!S.started) return;
  const k=e.key.toLowerCase(); keys[k]=true;
  if(k==='e') interact();
  if(k==='f') S.vehicle?horn():shoot();
  if(k==='q') eat();
  if(k==='b') toggleBuild();
  if(k==='r'&&S.buildMode) S.buildRot+=Math.PI/4;
  if(k==='7') cycleWeapon();
  if(k==='i'||k==='tab'){ toggleBackpack(); e.preventDefault(); }
  if(k==='t') openVehicleStorage();
  if(k==='m') toggleMap();
  if(k==='c') $('craftPanel').classList.contains('hidden')?openCraft():$('craftPanel').classList.add('hidden');
  if(k==='p') $('garagePanel').classList.contains('hidden')?openGarage():$('garagePanel').classList.add('hidden');
  if(k==='j') $('gardenPanel').classList.contains('hidden')?openGarden():$('gardenPanel').classList.add('hidden');
  if(k==='g') $('wardrobePanel').classList.contains('hidden')?openWardrobe():$('wardrobePanel').classList.add('hidden');
  if(k==='v') toggleCamMode();
  if(k==='l'&&S.vehicle){ S.headlights=!(S.headlights??(sun.intensity<.45));
    toast(S.headlights?'💡 車燈開':'💡 車燈關'); }
  if(k==='z'&&S.vehicle){ S.indicator=S.indicator===-1?0:-1; beep(880,.06,'square',.04); }
  if(k==='x'&&S.vehicle){ S.indicator=S.indicator===1?0:1; beep(880,.06,'square',.04); }
  if(k==='h') $('helpPanel').classList.toggle('hidden');
  if(k==='n'){ S.muted=!S.muted; toast(S.muted?'🔇 已靜音':'🔊 音效開啟'); }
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
$('btnBackpack').onclick=()=>toggleBackpack();
$('btnMap').onclick=()=>toggleMap();
$('replayTutorialBtn').onclick=()=>{ $('helpPanel').classList.add('hidden'); startTutorial(); };
$('btnCraft').onclick=()=>openCraft();
$('btnWardrobe').onclick=()=>openWardrobe();
$('btnGarage').onclick=()=>openGarage();
$('btnGarden').onclick=()=>openGarden();
$('btnWeapon').onclick=()=>cycleWeapon();
$('btnCam').onclick=()=>toggleCamMode();
$('minimap').onclick=()=>toggleMap();

const touchDrive={gas:false,brake:false,left:false,right:false};
for(const [id,key] of [['btnGas','gas'],['btnBrake','brake'],['btnSteerL','left'],['btnSteerR','right']]){
  const el=$(id);
  const on=e=>{ e.preventDefault(); touchDrive[key]=true; };
  const off=e=>{ e.preventDefault(); touchDrive[key]=false; };
  el.addEventListener('pointerdown',on);
  el.addEventListener('pointerup',off);
  el.addEventListener('pointerleave',off);
  el.addEventListener('pointercancel',off);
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
  const loot=nearestLoot();
  if(loot) return {kind:'loot',loot,label:`E 撿${loot.name} ${loot.icon}`};
  for(const v of vehicles) if(dist2D(p,v.group.position)<3.4)
    return {kind:'vehicle',v,label:`E 駕駛${v.name} ${v.icon}`};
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
    const v=S.vehicle; S.vehicle=null;
    player.visible=true;
    const side=new THREE.Vector3(1.6,0,0).applyAxisAngle(new THREE.Vector3(0,1,0),v.group.rotation.y);
    player.position.copy(v.group.position).add(side);
    engineSound(false); S.indicator=0;
    toast(`下車了，兜風愉快 🌤️`); save(); return;
  }
  if(it.kind==='vehicle'){
    S.vehicle=it.v; player.visible=false; toggleBuild(false);
    toast(`${it.v.icon} 駕駛${it.v.name}：WASD 行駛、V 第一人稱、E 下車（油量 ${Math.round(S.fuel)}%）`);
    beep(220,.25,'sawtooth',.06); return;
  }
  if(it.kind==='refuel'){
    if(S.fuel>96){ toast('⛽ 油箱已經滿了'); return; }
    S.fuel=100; beep(520,.25,'triangle',.08);
    toast(`⛽ ${it.gs.name}加滿油！免費的，安心兜風`); save(true); return;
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
  if(!S.started||S.vehicle||S.fishing||shootCooldown>0) return;
  const w=WEAPONS[S.weapon];
  if(w.ammo&&S.inv.ammo<w.ammo){
    toast('🧨 沒子彈了！按 C 開工作台，一鐵一石做 24 發');
    beep(200,.15); shootCooldown=.4; return;
  }
  if(w.ammo){ S.inv.ammo-=w.ammo; refreshHUD(); }
  shootCooldown=w.cd; aimingUntil=performance.now()+900;
  const origin=player.position.clone(); origin.y+=1.45;
  // face camera direction
  const fwd=new THREE.Vector3(-Math.sin(camYaw),0,-Math.cos(camYaw));
  player.rotation.y=Math.atan2(fwd.x,fwd.z);
  beep(w.ammo?130:900,w.ammo?.16:.07,w.ammo?'square':'sine',.07);
  // projectile visual
  const pellets=S.weapon==='shotgun'?6:1;
  for(let i=0;i<pellets;i++){
    const pr=new THREE.Mesh(new THREE.SphereGeometry(w.ammo?.05:.07,8,8),
      new THREE.MeshBasicMaterial({color:w.ammo?0xffd166:0xffffff}));
    pr.position.copy(origin); scene.add(pr);
    const dir=fwd.clone();
    if(pellets>1){ dir.x+=rand(-.06,.06); dir.z+=rand(-.06,.06); dir.normalize(); }
    projectiles.push({mesh:pr,vel:dir.multiplyScalar(w.ammo?85:42),life:w.range/70+.6});
  }
  // hit test: animal near aim line
  let hit=null,bestScore=1e9;
  for(const a of animals){ if(a.hp<=0) continue;
    const to=a.group.position.clone().sub(player.position); to.y=0;
    const d=to.length(); if(d>w.range) continue;
    const dot=to.normalize().dot(new THREE.Vector3(Math.sin(player.rotation.y),0,Math.cos(player.rotation.y)));
    const cone=S.weapon==='shotgun'?.93:S.weapon==='sniper'?.985:.965;
    if(dot>cone&&d<bestScore){ bestScore=d; hit=a; } }
  if(hit){
    hit.hp-=w.dmg+(S.weapon==='shotgun'&&bestScore<12?2:0); hit.state='flee'; hit.timer=3.5;
    hit.dir=Math.atan2(hit.group.position.x-player.position.x,hit.group.position.z-player.position.z);
    if(hit.hp<=0){
      scene.remove(hit.group);
      if(hit.kind==='deer'){ gain('meat',2); gain('hide',1); toast('🦌 獵到鹿！生肉 +2、皮革 +1'); }
      else if(hit.kind==='boar'){ gain('meat',3); gain('hide',1); toast('🐗 獵到野豬！生肉 +3、皮革 +1'); }
      else { gain('meat',1); toast('🐰 獵到兔子！生肉 +1'); }
      netSend({type:'action',text:`${S.name} 打獵成功 🏹`});
      setTimeout(()=>{ // respawn elsewhere
        const [sx,sz]=animalSpawn();
        const na=hit.kind==='deer'?makeDeer(sx,sz):hit.kind==='boar'?makeBoar(sx,sz):makeRabbit(sx,sz);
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
    if(OUTFIT_IDS.has(m.outfit)) applyOutfit(av,m.outfit);
    if(WEAPONS[m.weapon]) setHeldWeapon(av,m.weapon);
    scene.add(av); remotes.set(m.from,av);
  }
  return av;
}
function syncRemoteVehicle(av,m){
  const kind=['car','moto','truck'].includes(m.veh)?m.veh:null;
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
  av.position.y=g.position.y+(kind==='truck'?.85:kind==='car'?.15:.55);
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
      outfit:S.outfit,weapon:S.weapon,...vehicleNetFields()}); }
  else if(m.type==='leave') removeRemote(m.from,m.name);
  else if(m.type==='state'){
    const av=ensureRemote(m);
    av.userData.target.set(m.x,m.y,m.z); av.rotation.y=m.rot;
    av.userData.netSpeed=m.speed||0;
    if(OUTFIT_IDS.has(m.outfit)&&av.userData.outfitId!==m.outfit) applyOutfit(av,m.outfit);
    if(WEAPONS[m.weapon]) setHeldWeapon(av,m.weapon);
    syncRemoteVehicle(av,m);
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
  else if(m.type==='builds'){ let n=0; (m.builds||[]).forEach(b=>{ if(addRemoteBuild(b)) n++; });
    if(n) toast(`🏠 ${m.name||'隊友'} 的房子同步過來了（${n} 個建築）`,3400); }
  else if(m.type==='storage'){
    // Shared vehicle trunk: room state is authoritative, adopt as-is so
    // items a partner took out really disappear from the trunk here too.
    S.vehicleStorage=cleanVehicleStorage(m.vehicleStorage);
    refreshHUD(); backpackRender(); save(true);
    if(m.text) toast('💬 '+m.text,2600);
  }
  else if(m.type==='action') toast('💬 '+m.text,3200);
  else if(m.type==='hello') netSend({type:'action',text:`${S.name} 也在房間裡 👋`});
}
function seedBuilds(){
  if(!placed.length) return;
  netSend({type:'builds',builds:placed.slice(0,200).map(p=>({piece:p.type,
    x:+p.group.position.x.toFixed(2),z:+p.group.position.z.toFixed(2),rot:+(p.rot||0).toFixed(3)}))});
}
function vehicleNetFields(){
  if(!S.vehicle) return {veh:null};
  const kind=S.vehicle.kind, modelId=S.vehicleSel[kind];
  return {veh:kind,vehModel:modelId,vehMods:modsFor(modelId)};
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
  vehicles.forEach(v=>v.group.userData.head.intensity=S.vehicle===v&&(S.headlights??night)?300:0);
  fireLight.intensity=night?22:13;
  const hh=Math.floor(t), mm=Math.floor((t-hh)*60);
  $('clock').textContent=`${night?'🌙':'☀️'} 第 ${S.day} 天 ${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
}

// ---------- maps: minimap + 大地圖 ----------
function currentZone(){
  let best=ZONES[0],bd=1e9;
  for(const z of ZONES){ const d=Math.hypot(player.position.x-z.x,player.position.z-z.z)-z.r*.35;
    if(d<bd){bd=d;best=z;} }
  return best;
}
let lastZoneId='';
function drawMapCanvas(c,big){
  const x=c.getContext('2d'),W=c.width,C=W/2,scale=(C-6)/WORLD_R;
  const px=v=>C+v*scale, py=v=>C+v*scale;
  x.clearRect(0,0,W,W);
  x.fillStyle='#3d7a44'; x.beginPath(); x.arc(C,C,C-3,0,6.29); x.fill();
  x.save(); x.beginPath(); x.arc(C,C,C-3,0,6.29); x.clip();
  for(const z of ZONES){ x.fillStyle=z.color; x.beginPath();
    x.arc(px(z.x),py(z.z),z.r*scale,0,6.29); x.fill(); }
  // roads
  x.strokeStyle='rgba(60,62,70,.95)'; x.lineWidth=big?5:2.4; x.lineCap='round';
  x.beginPath();
  const ring=[]; for(let i=0;i<72;i++){ const a=i/72*Math.PI*2; ring.push([Math.cos(a)*62,Math.sin(a)*52]); }
  ring.forEach(([rx,rz],i)=>i?x.lineTo(px(rx),py(rz)):x.moveTo(px(rx),py(rz)));
  x.closePath(); x.stroke();
  for(const line of ROAD_LINES){ x.beginPath();
    line.forEach(([rx,rz],i)=>i?x.lineTo(px(rx),py(rz)):x.moveTo(px(rx),py(rz))); x.stroke(); }
  x.strokeStyle='rgba(40,42,50,.98)'; x.lineWidth=big?7:3.2; x.beginPath();
  HIGHWAY.forEach(([rx,rz],i)=>i?x.lineTo(px(rx),py(rz)):x.moveTo(px(rx),py(rz)));
  x.closePath(); x.stroke();
  // lakes
  for(const L of [LAKE,POND]){ x.fillStyle='#3d8fc4'; x.beginPath();
    x.arc(px(L.x),py(L.z),L.r*scale,0,6.29); x.fill(); }
  // landmarks
  const dot=(lx,lz,color,r)=>{ x.fillStyle=color; x.beginPath(); x.arc(px(lx),py(lz),r,0,6.29); x.fill(); };
  dot(campfirePos.x,campfirePos.z,'#ffb03a',big?6:3.4);
  BENCHES.forEach(b=>dot(b.x,b.z,'#ffd166',big?5:2.8));
  GAS_STATIONS.forEach(gs=>dot(gs.x,gs.z,'#ff8c42',big?6:3.2));
  dot(152,132,'#ffffff',big?5:2.8);       // bell tower
  dot(172,-108,'#ffffff',big?5:2.8);      // windmill
  dot(-146,108,'#ff5f6d',big?5:2.8);      // lighthouse
  dot(PARKING_POS.x,PARKING_POS.z,'#ffd166',big?7:3.6); // 車庫停車區
  dot(GARDEN_POS.x,GARDEN_POS.z,'#7dff8a',big?7:3.6);   // 菜園
  if(big) for(const loot of loots) dot(loot.group.position.x,loot.group.position.z,
    loot.table==='rare'?'#ff8fab':'rgba(255,233,168,.75)',3.2); // 補給箱（低調標記）
  vehicles.forEach(v=>{ x.fillStyle='#ff5f6d';
    const r=big?6:3; x.fillRect(px(v.group.position.x)-r/2,py(v.group.position.z)-r/2,r,r); });
  if(big){
    x.font='bold 19px "Noto Sans TC",sans-serif'; x.textAlign='center';
    x.shadowColor='rgba(0,0,0,.85)'; x.shadowBlur=5; x.fillStyle='#fff8e6';
    for(const z of ZONES) x.fillText(z.name,px(z.x),py(z.z)-z.r*scale*.55);
    x.shadowBlur=0;
  }
  if(S.partnerAI&&partner.visible) dot(partner.position.x,partner.position.z,'#ff9ec7',big?7:3.6);
  remotes.forEach(av=>dot(av.position.x,av.position.z,'#5ff2c0',big?7:3.6));
  // player arrow
  x.save(); x.translate(px(player.position.x),py(player.position.z));
  x.rotate(Math.atan2(Math.sin(player.rotation.y),Math.cos(player.rotation.y))+Math.PI);
  const r=big?13:6;
  x.fillStyle='#ffd98a'; x.strokeStyle='#7a4d00'; x.lineWidth=1.6;
  x.beginPath(); x.moveTo(0,-r); x.lineTo(r*.72,r*.85); x.lineTo(-r*.72,r*.85);
  x.closePath(); x.fill(); x.stroke(); x.restore();
  x.restore();
  x.strokeStyle='rgba(255,217,138,.65)'; x.lineWidth=2;
  x.beginPath(); x.arc(C,C,C-3,0,6.29); x.stroke();
  if(big){ x.fillStyle='#fff8e6'; x.font='bold 20px sans-serif'; x.textAlign='center';
    x.fillText('🧭 北',C,26);
    x.font='bold 15px "Noto Sans TC",sans-serif';
    x.fillText('🚙 車庫',px(PARKING_POS.x),py(PARKING_POS.z)-14);
    x.fillText('🌱 菜園',px(GARDEN_POS.x),py(GARDEN_POS.z)-14); }
}
function drawMinimap(){
  drawMapCanvas($('minimap'),false);
  const z=currentZone();
  if(S.started&&z.id!==lastZoneId){
    if(lastZoneId) toast(`📍 進入 ${z.name}`,2400);
    lastZoneId=z.id;
  }
  if(!$('mapPanel').classList.contains('hidden')) drawMapCanvas($('bigMap'),true);
}
function toggleMap(){
  const panel=$('mapPanel');
  panel.classList.toggle('hidden');
  if(!panel.classList.contains('hidden')) drawMapCanvas($('bigMap'),true);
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
  if(touchDrive.left) ix-=1; if(touchDrive.right) ix+=1;
  if(touchDrive.gas) iz-=1; if(touchDrive.brake) iz+=1;
  const inputLen=Math.min(1,Math.hypot(ix,iz));
  let playerSpeed=0;

  if(S.vehicle){
    const v=S.vehicle, g=v.group;
    // ETS-like smooth driving: throttle/brake are separate, steering is
    // speed-sensitive and self-centres, acceleration tapers near top speed.
    const gasIn=clamp(-iz,0,1), brakeIn=clamp(iz,0,1), steerIn=clamp(-ix,-1,1);
    v.throttle=THREE.MathUtils.lerp(v.throttle,gasIn,1-Math.pow(.02,dt));
    const hasFuel=S.fuel>0;
    const offroad=!nearRoad(g.position.x,g.position.z)
      &&Math.hypot(g.position.x-PARKING_POS.x,g.position.z-PARKING_POS.z)>10;
    const effMax=v.maxSpeed*(offroad?.72+modsFor(S.vehicleSel[v.kind]).tires*.14:1);
    if(gasIn>0&&hasFuel){
      const taper=clamp(1-Math.max(0,v.speed)/effMax,.12,1);
      v.speed+=v.throttle*v.accel*taper*dt;
      S.fuel=clamp(S.fuel-dt*(.14+v.throttle*.3)*(v.kind==='truck'?1.5:1),0,100);
      if(S.fuel<=0) toast('⛽ 沒油了！滑行到加油站，或下車走過去加油');
      else if(S.fuel<15&&!v._fuelWarned){ v._fuelWarned=true; toast('⛽ 油量低，記得去加油站（地圖上有標）'); }
    }
    if(brakeIn>0){
      if(v.speed>.6) v.speed-=brakeIn*v.brake*dt;                    // braking
      else if(hasFuel) v.speed-=brakeIn*v.accel*.55*dt;              // reverse
    }
    if(keys[' ']) v.speed-=v.speed*3.4*dt;                            // hand brake
    v.speed-=v.speed*(gasIn>0?.055:.32)*dt;                           // rolling drag
    if(Math.abs(v.speed)<.04&&gasIn===0&&brakeIn===0) v.speed=0;
    v.speed=clamp(v.speed,-v.maxSpeed*.32,Math.max(effMax,Math.abs(v.speed)-dt*6));
    const steerMax=clamp(1.15-Math.abs(v.speed)/v.maxSpeed*.78,.34,1.15);
    const steerTarget=steerIn*steerMax;
    v.steer=THREE.MathUtils.lerp(v.steer,steerTarget,
      1-Math.pow(steerIn===0?.004:.02,dt));                            // self-centring
    const wheelBase=v.kind==='truck'?5.4:v.kind==='car'?2.9:1.8;
    if(Math.abs(v.speed)>.05)
      g.rotation.y+=Math.tan(v.steer*.62)/wheelBase*v.speed*dt*(v.kind==='moto'?1.5:1);
    if(v.kind==='moto') g.rotation.z=THREE.MathUtils.lerp(g.rotation.z,
      -v.steer*clamp(Math.abs(v.speed)/26,0,1)*.5,.1);
    g.position.x+=Math.sin(g.rotation.y)*v.speed*dt;
    g.position.z+=Math.cos(g.rotation.y)*v.speed*dt;
    const dC=Math.hypot(g.position.x,g.position.z);
    if(dC>WORLD_R){ g.position.multiplyScalar(WORLD_R/dC); v.speed*=.4; }
    g.position.y=groundH(g.position.x,g.position.z)+(v.kind==='car'?.02:0);
    const ahead=groundH(g.position.x+Math.sin(g.rotation.y)*2.4,g.position.z+Math.cos(g.rotation.y)*2.4);
    g.rotation.x=THREE.MathUtils.lerp(g.rotation.x,clamp((g.position.y-ahead)*.2,-.3,.3),.1);
    g.userData.wheels.forEach((w,i)=>{ w.rotation.x+=v.speed*dt/v.wheelR;
      if(v.kind!=='moto'&&i<2) w.rotation.y=v.steer*.55; });
    // cockpit: steering wheel / handlebar + gauge needles
    v.cockpit.visible=S.camMode==='first';
    if(v.cockpit.userData.wheel){
      if(v.kind==='moto') v.cockpit.userData.wheel.rotation.y=v.steer*.6;
      else v.cockpit.userData.wheel.rotation.z=-v.steer*2.1;
    }
    const rpm01=clamp(.14+v.throttle*.55+Math.abs(v.speed)/v.maxSpeed*.45,0,1);
    const cluster=v.cockpit.userData.cluster;
    if(cluster){
      cluster.userData.speedNeedle.rotation.z=2.25-clamp(Math.abs(v.speed)/v.maxSpeed,0,1)*4.5;
      cluster.userData.rpmNeedle.rotation.z=2.25-rpm01*4.5;
    }
    engineSound(true,rpm01);
    // indicators blink
    const blink=(performance.now()/420|0)%2===0;
    v.indL.material.color.set(S.indicator===-1&&blink?0xffb03a:0x554411);
    v.indR.material.color.set(S.indicator===1&&blink?0xffb03a:0x554411);
    if(S.indicator!==0&&blink&&!v._indTick){ v._indTick=true; beep(1150,.03,'square',.018); }
    if(!blink) v._indTick=false;
    player.position.copy(g.position); player.rotation.y=g.rotation.y;
    playerSpeed=Math.abs(v.speed);
    // drive HUD
    $('speedo').classList.remove('hidden');
    $('speedo').textContent=Math.round(Math.abs(v.speed)*3.6)+' km/h';
    $('driveHud').classList.remove('hidden');
    $('driveTouch').classList.remove('hidden');
    $('gearBox').textContent=v.speed<-.3?'R':(gasIn>0||v.speed>.3?'D':'N');
    $('rpmFill').style.width=Math.round(rpm01*100)+'%';
    $('fuelFill').style.width=S.fuel+'%';
    $('fuelText').textContent=Math.round(S.fuel)+'%';
    $('indL').className=S.indicator===-1&&blink?'on':'';
    $('indR').className=S.indicator===1&&blink?'on':'';
    $('camModeLabel').textContent=S.camMode==='first'?'第一人稱 V':'第三人稱 V';
    if(S.camMode==='third')
      camYaw=THREE.MathUtils.lerp(camYaw,g.rotation.y+Math.PI,1-Math.pow(.12,dt));
  } else {
    $('speedo').classList.add('hidden');
    $('driveHud').classList.add('hidden');
    $('driveTouch').classList.add('hidden');
    vehicles.forEach(v=>{ v.cockpit.visible=false; });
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
    const seatOff=v.kind==='truck'?[.58,2.45]:v.kind==='car'?[.48,.1]:[0,-.72];
    const side=new THREE.Vector3(seatOff[0],0,seatOff[1])
      .applyAxisAngle(new THREE.Vector3(0,1,0),g.rotation.y);
    partner.position.copy(g.position).add(side);
    partner.position.y=g.position.y+(v.kind==='truck'?.78:v.kind==='car'?-.28:.62);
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
    partner.position.y=groundH(partner.position.x,partner.position.z);
    animatePerson(partner,pSpeed,dt,false);
  }
  remotes.forEach(av=>{ // smooth toward last synced position (~8Hz updates)
    av.position.lerp(av.userData.target,1-Math.pow(.001,dt));
    if(av.userData.vehicleGroup){
      av.userData.vehicleGroup.position.set(av.position.x,
        groundH(av.position.x,av.position.z),av.position.z);
      av.userData.vehicleGroup.rotation.y=av.rotation.y;
    }
    animatePerson(av,av.userData.netSpeed||0,dt,false); });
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
    a.timer-=dt;
    const dP=dist2D(a.group.position,player.position);
    if(a.state!=='flee'&&dP<(a.kind==='deer'?11:7)){ a.state='flee'; a.timer=rand(1.6,2.8);
      a.dir=Math.atan2(a.group.position.x-player.position.x,a.group.position.z-player.position.z)+rand(-.5,.5); }
    if(a.timer<=0){ a.state=Math.random()<.55?'graze':'walk'; a.timer=rand(2.5,6); a.dir=rand(0,6.28); }
    const targetSpeed=a.state==='flee'?(a.kind==='rabbit'?6.8:8.6):a.state==='walk'?1.5:0;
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
  clouds.forEach((c,i)=>{ c.position.x+=dt*(.7+i%3*.25); if(c.position.x>360)c.position.x=-360; });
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
    const eye=new THREE.Vector3(player.position.x,player.position.y+1.68,player.position.z);
    camera.position.copy(eye);
    camera.lookAt(eye.x-Math.sin(camYaw)*10,eye.y-camPitch*4,eye.z-Math.cos(camYaw)*10);
    player.visible=false;
  } else {
    if(!S.vehicle) player.visible=true;
    const focus=S.vehicle?S.vehicle.group.position:player.position;
    const camTarget=new THREE.Vector3(focus.x,focus.y+(S.vehicle?.kind==='truck'?2.6:1.9),focus.z);
    const dist=S.vehicle?camDist+(S.vehicle.kind==='truck'?6.5:3.5):camDist;
    const desired=new THREE.Vector3(
      focus.x+Math.sin(camYaw)*Math.cos(camPitch)*dist,
      focus.y+1.9+Math.sin(camPitch)*dist,
      focus.z+Math.cos(camYaw)*Math.cos(camPitch)*dist);
    desired.y=Math.max(desired.y,groundH(desired.x,desired.z)+.7);
    camera.position.lerp(desired,1-Math.pow(.0001,dt));
    camera.lookAt(camTarget);
  }

  applySky();
  if(S.started&&(t*10|0)!==((t-dt)*10|0)){ refreshHUD(); drawMinimap(); }

  // ---- net sync ~8Hz ----
  if(S.started&&performance.now()-lastNetSend>125){
    lastNetSend=performance.now();
    netSend({type:'state',x:+player.position.x.toFixed(2),y:+player.position.y.toFixed(2),
      z:+player.position.z.toFixed(2),rot:+player.rotation.y.toFixed(3),speed:+playerSpeed.toFixed(2),
      outfit:S.outfit,weapon:S.weapon,...vehicleNetFields()});
  }
  saveTimer+=dt; if(saveTimer>9){ saveTimer=0; if(S.started){ save(); refreshGardenVisuals(); } }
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
  renderer.render(scene,camera);
}
let mirrorFrame=0;
const mirrorCam=new THREE.PerspectiveCamera(58,2,.1,500);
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
  toast(`🌅 歡迎來到曙光家園，${S.name}！按 I 開背包、M 看大地圖、C 製作、上車按 V 第一人稱`,4600);
  if(!S.tutorialDone) startTutorial();
  beep(660,.15,'triangle',.07); setTimeout(()=>beep(880,.18,'triangle',.07),160);
};
window.__dawnHome={S,player,partner,vehicles,animals,placed,interact,shoot,eat,eatItem,gain,toggleBuild,placePiece,WEAPONS,OUTFITS,ZONES,equipWeapon,cycleWeapon,openCraft,openWardrobe,toggleMap,applyOutfit,currentZone,WORLD_R,toggleCamMode,horn,GAS_STATIONS,HIGHWAY,ITEM_DEFS,BACKPACK_TIERS,VEHICLE_STORAGE_SLOTS,backpackCapacity,backpackSlotsUsed,backpackFreeSlots,maxAddToBackpack,transferToVehicle,transferFromVehicle,nearestVehicleForStorage,openBackpack,openVehicleStorage,startTutorial,finishTutorial,TUTORIAL_STEPS,VEHICLE_MODELS,MOD_DEFS,PAINTS,CROPS,
  openGarage,garageRender,openGarden,gardenRender,loots,spawnLoot,pickupLoot,nearestLoot,
  cropStage,refreshGardenVisuals,gardenPlotCount,PARKING_POS,GARDEN_POS,modsFor,
  rebuildVehicle,refreshAllVehicles,vehicleStorageCapacity};
refreshHUD();
loop();
