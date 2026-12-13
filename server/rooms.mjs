// 《曙光家園》 standalone co-op rooms: in-memory only, zero deps.
// Transport: SSE (server -> client) + POST (client -> server).
//   GET  /api/room/:code/events?playerId=..&name=..
//   POST /api/room/:code/state   {from,name,type,...}
// Message types: hello / state / action / build / builds / leave.
// Server broadcasts join / leave / snapshot plus relayed messages to the
// other players in the room. Rooms vanish when empty for a while; each
// client also keeps its builds in localStorage and re-seeds on join.

const ROOM_CODE = /^[A-Za-z0-9_-]{3,16}$/;
const PLAYER_ID = /^[A-Za-z0-9_-]{4,32}$/;
const BUILD_PIECES = new Set(['floor', 'wall', 'window', 'door', 'roof', 'table', 'bed', 'lamp', 'gardenBed', 'fence', 'toilet', 'shower', 'sink', 'treadmill', 'benchPress', 'dumbbells']);
const MSG_TYPES = new Set(['hello', 'state', 'action', 'build', 'builds', 'demolish', 'storage', 'garden', 'loot', 'leave', 'dropbag', 'claimbag']);
const WEAPON_IDS = new Set(['bow', 'crossbow', 'pistol', 'shotgun', 'rifle', 'sniper', 'melee']);
const OUTFIT_IDS = new Set(['tee','hoodie','sport','denim','pajama','swim','sundress','suit','gown','cowboy','knight','pirate','maid','hanfu','hanfu2','tang','qipao','wuxia','emperor']);
const WORLD_LIM = 560; // 1.8.0 world radius 520 + margin
const MAX_ROOMS = 200;
const MAX_PLAYERS = 8;
const MAX_BUILDS = 500;
const MAX_BODY = 16_384;
const ITEM_STACKS = { wood:50, stone:50, iron:50, hide:20, ammo:100,
  fish:20, meat:20, berry:20, grilledFish:20, stew:20, seed:50, part:50, repairKit:10, waterBottle:10, bandage:10, splint:5, medicine:10,
  tomato:20, cabbage:20, carrot:20, corn:20, pumpkin:20,
  vegSoup:20, grilledCorn:20, pumpkinStew:20 };
const VEHICLE_STORAGE_SLOTS = { moto:140, car:200, truck:340, boat:280, plane:160 }; // base + storage mods
const VEHICLE_MODELS = { car:['hatch','sedan','suv','pickup','sports','van'],
  moto:['scooter','street','cruiser','dirt'], truck:['box','flatbed','tanker','dump'],
  boat:['yacht','sailboat','fishingBoat'], plane:['cessna','seaplane','biplane'] };
const PAINTS = new Set([0xc23b3b,0x2e6fb7,0x3e7d5a,0xd97706,0x8e2a5c,0xf2f0ea,0x23262e,0xffd166,0x37b6a2,0xff8fab,0x7a4fa3,0x8a5f33]);
const CROP_IDS = new Set(['tomato','cabbage','carrot','corn','pumpkin']);
const LOOT_ID = /^[A-Za-z0-9_-]{6,64}$/;
function cleanVehMods(m) {
  if (!m || typeof m !== 'object') return null;
  return { paint: PAINTS.has(m.paint) ? m.paint : null,
    wheels: !!m.wheels, spoiler: !!m.spoiler, roof: !!m.roof,
    bullbar: !!m.bullbar, exhaust: !!m.exhaust, decal: !!m.decal,
    engine: Math.floor(clampNum(m.engine, 0, 3) ?? 0),
    tires: Math.floor(clampNum(m.tires, 0, 2) ?? 0),
    storage: Math.floor(clampNum(m.storage, 0, 3) ?? 0) };
}
function cleanGarden(raw) {
  const plots = Array.from({ length: 12 }, () => ({ crop: null, plantedAt: 0, watered: false }));
  if (raw && typeof raw === 'object' && Array.isArray(raw.plots)) {
    raw.plots.slice(0, 12).forEach((pl, i) => {
      if (pl && CROP_IDS.has(pl.crop)) plots[i] = { crop: pl.crop,
        plantedAt: clampNum(pl.plantedAt, 0, 1e7) ?? 0, watered: !!pl.watered };
    });
  }
  return { plots, expanded: Math.floor(clampNum(raw?.expanded, 0, 4) ?? 0),
    fence: !!raw?.fence };
}
const ROOM_IDLE_MS = 10 * 60_000;
const PLAYER_STALE_MS = 60_000;

const clampNum = (v, lo, hi) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null;
};
const cleanText = (v, max) => String(v ?? '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

const BUILD_ID = /^[A-Za-z0-9_-]{4,48}$/;
function legacyBuildId(piece, x, z, rot) {
  const enc = (v) => String(Math.round(v * 100)).replace('-', 'm');
  return `b_${piece}_${enc(x)}_${enc(z)}_${enc(rot || 0)}`.slice(0, 48);
}
function cleanBuild(b) {
  if (!b || typeof b !== 'object' || !BUILD_PIECES.has(b.piece ?? b.type)) return null;
  const x = clampNum(b.x, -WORLD_LIM, WORLD_LIM);
  const z = clampNum(b.z, -WORLD_LIM, WORLD_LIM);
  const rot = clampNum(b.rot ?? 0, -7, 7);
  if (x === null || z === null || rot === null) return null;
  const piece = b.piece ?? b.type;
  const item = { piece, x: +x.toFixed(2), z: +z.toFixed(2), rot: +rot.toFixed(3) };
  item.id = BUILD_ID.test(b.id || '') ? b.id : legacyBuildId(piece, item.x, item.z, item.rot);
  item.owner = cleanText(b.owner, 24);
  return item;
}
const buildKey = (b) => b.id || `${b.piece}|${b.x}|${b.z}|${b.rot}`;

// Shared vehicle trunk storage, validated + slot-capped per vehicle.
function cleanVehicleStorage(raw) {
  const out = { moto: {}, car: {}, truck: {}, boat: {}, plane: {} };
  for (const kind of Object.keys(out)) {
    const src = raw?.[kind];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    const cap = VEHICLE_STORAGE_SLOTS[kind];
    let used = 0;
    for (const [k, stack] of Object.entries(ITEM_STACKS)) {
      let n = Math.floor(clampNum(src[k], 0, 999_999) ?? 0);
      if (!n) continue;
      n = Math.min(n, Math.max(0, (cap - used) * stack));
      if (!n) continue;
      out[kind][k] = n;
      used += Math.ceil(n / stack);
    }
    for (const w of WEAPON_IDS) {
      if (w === 'bow' || w === 'melee') continue;
      const key = 'weapon_' + w;
      const n = Math.min(Math.floor(clampNum(src[key], 0, 99) ?? 0),
        Math.max(0, cap - used));
      if (n > 0) { out[kind][key] = n; used += n; }
    }
  }
  return out;
}

export function createRooms({ now = () => Date.now() } = {}) {
  const rooms = new Map(); // code -> {players:Map, builds:[], buildKeys:Set, clients:Set, lastActive}

  function getRoom(code, create = true) {
    let room = rooms.get(code);
    if (!room && create) {
      if (rooms.size >= MAX_ROOMS) return null;
      room = { players: new Map(), builds: [], buildKeys: new Set(), demolished: new Set(), clients: new Set(), lastActive: now(), vehicleStorage: null, garden: null, claimedLoot: new Set() };
      rooms.set(code, room);
    }
    return room ?? null;
  }

  function broadcast(room, msg, exceptId = null) {
    const line = `data: ${JSON.stringify(msg)}\n\n`;
    for (const c of room.clients) {
      if (c.playerId === exceptId) continue;
      try { c.res.write(line); } catch { /* closed socket; cleanup on close */ }
    }
  }

  function snapshot(room, forId) {
    return {
      type: 'snapshot',
      players: [...room.players.values()]
        .filter((p) => p.id !== forId)
        .map((p) => ({ from: p.id, name: p.name, x: p.x, y: p.y, z: p.z, rot: p.rot, speed: p.speed, outfit: p.outfit, weapon: p.weapon, veh: p.veh ?? null, vehModel: p.vehModel ?? null, vehMods: p.vehMods ?? null, vehSmoke: !!p.vehSmoke, vehHazard: !!p.vehHazard, bodyIcon: p.bodyIcon ?? '😊', fitness: p.fitness ?? 0, stance: p.stance ?? 'stand', aiming: !!p.aiming })),
      builds: room.builds,
      vehicleStorage: room.vehicleStorage,
      garden: room.garden,
      claimedLoot: [...room.claimedLoot].slice(-200),
    };
  }

  function addBuilds(room, list) {
    const added = [];
    for (const raw of list) {
      if (room.builds.length >= MAX_BUILDS) break;
      const b = cleanBuild(raw);
      if (!b || room.buildKeys.has(buildKey(b)) || room.demolished.has(b.id)) continue;
      room.buildKeys.add(buildKey(b));
      room.builds.push(b);
      added.push(b);
    }
    return added;
  }

  // Periodic sweep: stale players (no SSE, no POST), idle empty rooms.
  const sweep = setInterval(() => {
    const t = now();
    for (const [code, room] of rooms) {
      for (const [id, p] of room.players) {
        const connected = [...room.clients].some((c) => c.playerId === id);
        if (!connected && t - p.lastSeen > PLAYER_STALE_MS) {
          room.players.delete(id);
          broadcast(room, { type: 'leave', from: id, name: p.name });
        }
      }
      if (room.clients.size === 0 && room.players.size === 0 && t - room.lastActive > ROOM_IDLE_MS) {
        rooms.delete(code);
      }
    }
  }, 30_000);
  sweep.unref?.();

  function sendJson(res, status, obj) {
    if (res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  // Returns true when the request was a dawn-home API request (handled).
  async function handle(req, res, url) {
    const m = url.pathname.match(/^\/api\/room\/([^/]+)\/(events|state)$/);
    if (!m) return false;
    const code = decodeURIComponent(m[1]).toUpperCase();
    const kind = m[2];
    if (!ROOM_CODE.test(code)) { sendJson(res, 400, { error: 'invalid room code' }); return true; }

    if (kind === 'events') {
      if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      const playerId = url.searchParams.get('playerId') ?? '';
      const name = cleanText(url.searchParams.get('name'), 24) || '隊友';
      if (!PLAYER_ID.test(playerId)) { sendJson(res, 400, { error: 'invalid playerId' }); return true; }
      const room = getRoom(code);
      if (!room) { sendJson(res, 503, { error: 'too many rooms' }); return true; }
      if (!room.players.has(playerId) && room.players.size >= MAX_PLAYERS) {
        sendJson(res, 403, { error: 'room full' }); return true;
      }
      room.lastActive = now();
      const isNew = !room.players.has(playerId);
      const player = room.players.get(playerId)
        ?? { id: playerId, name, x: 0, y: 0, z: 0, rot: 0, speed: 0, lastSeen: now(), hits: [] };
      player.name = name;
      player.lastSeen = now();
      room.players.set(playerId, player);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const client = { res, playerId };
      room.clients.add(client);
      res.write(`data: ${JSON.stringify(snapshot(room, playerId))}\n\n`);
      if (isNew) broadcast(room, { type: 'join', from: playerId, name }, playerId);
      const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 25_000);
      heartbeat.unref?.();
      req.on('close', () => {
        clearInterval(heartbeat);
        room.clients.delete(client);
        room.lastActive = now();
        const stillConnected = [...room.clients].some((c) => c.playerId === playerId);
        if (!stillConnected && room.players.delete(playerId)) {
          broadcast(room, { type: 'leave', from: playerId, name: player.name });
        }
      });
      return true;
    }

    // kind === 'state' (POST)
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
    let size = 0; const chunks = []; let tooLarge = false;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) { tooLarge = true; chunks.length = 0; }
      else if (!tooLarge) chunks.push(chunk);
    }
    if (tooLarge) { sendJson(res, 413, { error: 'body too large' }); return true; }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
    catch { sendJson(res, 400, { error: 'invalid JSON' }); return true; }

    const from = String(body.from ?? '');
    const type = String(body.type ?? '');
    if (!PLAYER_ID.test(from)) { sendJson(res, 400, { error: 'invalid from' }); return true; }
    if (!MSG_TYPES.has(type)) { sendJson(res, 400, { error: 'invalid type' }); return true; }
    const room = getRoom(code);
    if (!room) { sendJson(res, 503, { error: 'too many rooms' }); return true; }
    if (!room.players.has(from) && room.players.size >= MAX_PLAYERS) {
      sendJson(res, 403, { error: 'room full' }); return true;
    }
    room.lastActive = now();
    const name = cleanText(body.name, 24) || '隊友';
    let player = room.players.get(from);
    if (!player) {
      player = { id: from, name, x: 0, y: 0, z: 0, rot: 0, speed: 0, lastSeen: now(), hits: [] };
      room.players.set(from, player);
      broadcast(room, { type: 'join', from, name }, from);
    }
    player.name = name;
    player.lastSeen = now();

    // Rate limit: state ~8Hz from the client; allow bursts, cap abuse.
    const t = now();
    player.hits = player.hits.filter((ts) => t - ts < 10_000);
    player.hits.push(t);
    if (player.hits.length > 300) { sendJson(res, 429, { error: 'too many requests' }); return true; }

    if (type === 'storage') {
      const incoming = cleanVehicleStorage(body.vehicleStorage);
      if (body.mode === 'seed' && room.vehicleStorage) {
        // Room trunk already shared: tell the joiner the real contents
        // instead of letting their solo stash overwrite the shared one.
        broadcast(room, { type: 'storage', from: 'server', name: '系統',
          vehicleStorage: room.vehicleStorage });
      } else {
        room.vehicleStorage = incoming;
        broadcast(room, { type: 'storage', from, name,
          vehicleStorage: room.vehicleStorage,
          text: cleanText(body.text, 120) }, from);
      }
    } else if (type === 'garden') {
      const incoming = cleanGarden(body.garden);
      const roomHasCrops = room.garden?.plots?.some((pl) => pl.crop);
      if (body.mode === 'seed' && roomHasCrops) {
        broadcast(room, { type: 'garden', from: 'server', name: '系統', garden: room.garden });
      } else {
        room.garden = incoming;
        broadcast(room, { type: 'garden', from, name, garden: room.garden,
          text: cleanText(body.text, 120) }, from);
      }
    } else if (type === 'loot') {
      const lootId = String(body.lootId ?? '');
      if (!LOOT_ID.test(lootId)) { sendJson(res, 400, { error: 'invalid lootId' }); return true; }
      if (!room.claimedLoot.has(lootId)) {
        room.claimedLoot.add(lootId);
        if (room.claimedLoot.size > 500) room.claimedLoot.delete(room.claimedLoot.values().next().value);
        broadcast(room, { type: 'loot', from, name, lootId,
          text: cleanText(body.text, 120) }, from);
      }
    } else if (type === 'leave') {
      room.players.delete(from);
      broadcast(room, { type: 'leave', from, name }, from);
    } else if (type === 'state') {
      const x = clampNum(body.x, -WORLD_LIM, WORLD_LIM); const y = clampNum(body.y, -5, 220);
      const z = clampNum(body.z, -WORLD_LIM, WORLD_LIM); const rot = clampNum(body.rot, -7, 7);
      const speed = clampNum(body.speed ?? 0, 0, 80);
      if ([x, y, z, rot, speed].some((v) => v === null)) {
        sendJson(res, 400, { error: 'invalid state' }); return true;
      }
      const outfit = OUTFIT_IDS.has(body.outfit) ? body.outfit : (player.outfit ?? 'tee');
      const weapon = WEAPON_IDS.has(body.weapon) ? body.weapon : (player.weapon ?? 'bow');
      const veh = ['car', 'moto', 'truck', 'boat', 'plane'].includes(body.veh) ? body.veh : null;
      const vehModel = veh && VEHICLE_MODELS[veh].includes(body.vehModel)
        ? body.vehModel : (veh ? VEHICLE_MODELS[veh][0] : null);
      const vehMods = veh ? cleanVehMods(body.vehMods) : null;
      const vehSmoke = !!body.vehSmoke, vehHazard = !!body.vehHazard;
      const BODY_ICONS = new Set(['😊','😐','🤕','🥵','😖','😫','🥱','🤢','🩸','🦴','🔥']);
      const bodyIcon = BODY_ICONS.has(body.bodyIcon) ? body.bodyIcon : '😊';
      const fitness = Math.max(0, Math.min(100, Number(body.fitness) || 0));
      const stance = ['stand', 'crouch', 'prone'].includes(body.stance) ? body.stance : 'stand';
      const aiming = !!body.aiming;
      Object.assign(player, { x, y, z, rot, speed, outfit, weapon, veh, vehModel, vehMods, vehSmoke, vehHazard, bodyIcon, fitness, stance, aiming });
      broadcast(room, { type: 'state', from, name, x, y, z, rot, speed, outfit, weapon,
        veh, vehModel, vehMods, vehSmoke, vehHazard, bodyIcon, fitness, stance, aiming }, from);
    } else if (type === 'dropbag') {
      const raw = body.bag ?? {};
      const items = {};
      for (const k of Object.keys(ITEM_STACKS)) {
        const v = Math.max(0, Math.min(9999, Math.floor(Number(raw.items?.[k]) || 0)));
        if (v > 0) items[k] = v;
      }
      const bag = { x: clampNum(raw.x, -WORLD_LIM, WORLD_LIM) ?? 0,
        z: clampNum(raw.z, -WORLD_LIM, WORLD_LIM) ?? 0, items,
        expiresAt: Math.min(Number(raw.expiresAt) || 0, Date.now() + 3600_000),
        owner: name };
      if (Object.keys(items).length && bag.expiresAt > Date.now())
        broadcast(room, { type: 'dropbag', from, name, bag,
          text: cleanText(body.text, 160) }, from);
    } else if (type === 'claimbag') {
      broadcast(room, { type: 'claimbag', from, name,
        owner: cleanText(body.owner, 24), text: cleanText(body.text, 160) }, from);
    } else if (type === 'action') {
      const text = cleanText(body.text, 120);
      if (text) broadcast(room, { type: 'action', from, name, text }, from);
    } else if (type === 'hello') {
      broadcast(room, { type: 'hello', from, name }, from);
    } else if (type === 'build') {
      const added = addBuilds(room, [body]);
      if (added.length) {
        broadcast(room, { type: 'build', from, name, ...added[0],
          text: cleanText(body.text, 120) }, from);
      }
    } else if (type === 'demolish') {
      const b = cleanBuild(body);
      if (b) {
        room.demolished.add(b.id);
        if (room.demolished.size > 1000) room.demolished.delete(room.demolished.values().next().value);
        const before = room.builds.length;
        room.builds = room.builds.filter((x) => x.id !== b.id
          && !(x.piece === b.piece && Math.abs(x.x - b.x) < 0.1 && Math.abs(x.z - b.z) < 0.1));
        for (const x of [...room.buildKeys]) if (!room.builds.some((y) => buildKey(y) === x)) room.buildKeys.delete(x);
        broadcast(room, { type: 'demolish', from, name, ...b,
          text: cleanText(body.text, 120) }, from);
        void before;
      }
    } else if (type === 'builds') {
      const list = Array.isArray(body.builds) ? body.builds.slice(0, 200) : [];
      const added = addBuilds(room, list);
      if (added.length) broadcast(room, { type: 'builds', from, name, builds: added }, from);
    }
    sendJson(res, 200, { ok: true, players: room.players.size, builds: room.builds.length });
    return true;
  }

  function close() {
    clearInterval(sweep);
    for (const room of rooms.values()) {
      for (const c of room.clients) { try { c.res.end(); } catch { /* closed */ } }
      room.clients.clear();
    }
    rooms.clear();
  }

  return { handle, close, rooms };
}
