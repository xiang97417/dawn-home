// 《曙光家園》 accounts + cloud save (standalone service, own data).
//   POST /api/auth/register {username,password,displayName?} -> {token,user}
//   POST /api/auth/login    {username,password}              -> {token,user}
//   POST /api/auth/logout   (Bearer)                          -> {ok}
//   GET  /api/save          (Bearer) -> {save,revision,updatedAt} | {save:null}
//   PUT  /api/save          (Bearer) {save:{version,updatedAt,...}}
//        newest-wins: an older updatedAt never overwrites a newer cloud
//        save; the response then carries the newer save (conflict:true)
//        so the client can merge instead of losing progress.
// Passwords: scrypt + per-user salt. Session tokens: random, only the
// SHA-256 hash is stored. Storage: Postgres when DATABASE_URL is set
// (tables dawn_home_users / dawn_home_saves / dawn_home_sessions),
// otherwise a JSON file (DAWN_HOME_DATA_FILE, default server/data.json)
// so local dev / tests work with zero setup. `pg` is imported lazily so
// file mode needs no dependency installed.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const USERNAME_RE = /^[\p{L}\p{N}_-]{3,24}$/u;
const BUILD_PIECES = new Set(['floor', 'wall', 'window', 'door', 'roof', 'table', 'bed', 'lamp', 'gardenBed', 'fence', 'toilet', 'shower', 'sink', 'treadmill', 'benchPress', 'dumbbells']);
const INV_KEYS = ['wood', 'stone', 'iron', 'ammo', 'fish', 'meat', 'grilledFish', 'stew', 'berry', 'hide', 'seed', 'part', 'repairKit', 'waterBottle', 'bandage', 'splint', 'medicine', 'tomato', 'cabbage', 'carrot', 'corn', 'pumpkin', 'vegSoup', 'grilledCorn', 'pumpkinStew'];
const WEAPON_IDS = new Set(['bow', 'crossbow', 'pistol', 'shotgun', 'rifle', 'sniper', 'melee']);
const OUTFIT_IDS = new Set(['tee','hoodie','sport','denim','pajama','swim','sundress','suit','gown','cowboy','knight','pirate','maid','hanfu','hanfu2','tang','qipao','wuxia','emperor']);
const ITEM_STACKS = { wood:50, stone:50, iron:50, hide:20, ammo:100,
  fish:20, meat:20, berry:20, grilledFish:20, stew:20, seed:50, part:50, repairKit:10, waterBottle:10, bandage:10, splint:5, medicine:10,
  tomato:20, cabbage:20, carrot:20, corn:20, pumpkin:20,
  vegSoup:20, grilledCorn:20, pumpkinStew:20 };
// Base slots moto40<car100<truck240, + up to 100 from storage mods.
const VEHICLE_STORAGE_SLOTS = { moto:140, car:200, truck:340, boat:280, plane:160 };
const VEHICLE_MODELS = { car:['hatch','sedan','suv','pickup','sports','van'],
  moto:['scooter','street','cruiser','dirt'], truck:['box','flatbed','tanker','dump'],
  boat:['yacht','sailboat','fishingBoat'], plane:['cessna','seaplane','biplane'] };
const VEHICLE_PARTS = ['engine','oil','coolant','tires','brakes','battery','body'];
export function cleanVehicleHealth(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const id of VEHICLE_MODEL_IDS) {
      const h = raw[id];
      if (!h || typeof h !== 'object') continue;
      const entry = {};
      for (const part of VEHICLE_PARTS)
        entry[part] = clampNum(h[part], 0, 100, 0);
      if (VEHICLE_PARTS.every((part) => entry[part] === 0))
        for (const part of VEHICLE_PARTS) entry[part] = 100;
      entry.odometer = clampNum(h.odometer, 0, 999999, 0);
      entry.trip = clampNum(h.trip, 0, 99999, 0);
      entry.fuelLeak = !!h.fuelLeak;
      out[id] = entry;
    }
  }
  return out;
}
const VEHICLE_MODEL_IDS = new Set(Object.values(VEHICLE_MODELS).flat());
const PAINTS = new Set([0xc23b3b,0x2e6fb7,0x3e7d5a,0xd97706,0x8e2a5c,0xf2f0ea,0x23262e,0xffd166,0x37b6a2,0xff8fab,0x7a4fa3,0x8a5f33]);
const CROP_IDS = new Set(['tomato','cabbage','carrot','corn','pumpkin']);
export function cleanVehicleMods(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const id of VEHICLE_MODEL_IDS) {
      const m = raw[id];
      if (!m || typeof m !== 'object') continue;
      out[id] = {
        paint: PAINTS.has(m.paint) ? m.paint : null,
        wheels: !!m.wheels, spoiler: !!m.spoiler, roof: !!m.roof,
        bullbar: !!m.bullbar, exhaust: !!m.exhaust, decal: !!m.decal,
        engine: Math.floor(clampNum(m.engine, 0, 3, 0)),
        tires: Math.floor(clampNum(m.tires, 0, 2, 0)),
        storage: Math.floor(clampNum(m.storage, 0, 3, 0)),
      };
    }
  }
  return out;
}
export function cleanGarden(raw) {
  const plots = Array.from({ length: 12 }, () => ({ crop: null, plantedAt: 0, watered: false }));
  if (raw && typeof raw === 'object' && Array.isArray(raw.plots)) {
    raw.plots.slice(0, 12).forEach((pl, i) => {
      if (pl && CROP_IDS.has(pl.crop)) plots[i] = { crop: pl.crop,
        plantedAt: clampNum(pl.plantedAt, 0, 1e7, 0), watered: !!pl.watered };
    });
  }
  return { plots,
    expanded: Math.floor(clampNum(raw?.expanded, 0, 4, 0)),
    fence: !!raw?.fence };
}
const MAX_BODY = 262_144; // saves with 500 builds fit comfortably
const SESSION_TTL_MS = 180 * 24 * 3600_000; // stay logged in ~6 months
export const SAVE_VERSION = 7;

const clampNum = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const cleanText = (v, max) => String(v ?? '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// ---- v7: 自訂控制配置 / 畫質 / 彈匣 / 武器槽（與 client 同一套規則） ----
export const CONTROL_IDS = ['joystick','fire','ads','jump','crouch','prone',
  'sprint','interact','reload','build','eat','place','weapons'];
const LAYOUT_IDS = ['default','shooter','custom1','custom2'];
// 1.9.0: layout v2 (edge-anchored minimal HUD). Pre-v2 layouts are
// discarded once so the huge overlapping buttons never come back.
const CONTROL_PRESETS = {
  default:{joystick:[10,80],sprint:[22,88],fire:[94,86],ads:[94,64],
    jump:[84,86],crouch:[84,66],prone:[34,88],interact:[74,86],
    reload:[28,88],build:[40,88],eat:[46,88],place:[52,88],weapons:[88,42]},
  shooter:{joystick:[10,80],sprint:[22,88],fire:[94,84],ads:[94,62],
    jump:[84,86],crouch:[84,66],prone:[34,88],interact:[74,86],
    reload:[28,88],build:[40,88],eat:[46,88],place:[52,88],weapons:[88,42]},
};
export function cleanQuality(raw) {
  return ['auto','ultra','high','medium','low'].includes(raw) ? raw : 'auto';
}
export function cleanControlLayouts(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const fresh = src.v !== 2;
  const layouts = {};
  for (const lid of LAYOUT_IDS) {
    const preset = CONTROL_PRESETS[lid === 'shooter' ? 'shooter' : 'default'];
    const given = (!fresh && src.layouts && typeof src.layouts === 'object')
      ? src.layouts[lid] : null;
    const out = {};
    for (const cid of CONTROL_IDS) {
      const e = (given && given[cid] && typeof given[cid] === 'object')
        ? given[cid] : {};
      out[cid] = {
        x: +clampNum(e.x, 0, 100, preset[cid][0]).toFixed(2),
        y: +clampNum(e.y, 0, 100, preset[cid][1]).toFixed(2),
        scale: +clampNum(e.scale, .7, 1.3, 1).toFixed(2),
        opacity: +clampNum(e.opacity, .25, 1, .92).toFixed(2),
        ...(e.c ? { c: 1 } : {}),
      };
    }
    layouts[lid] = out;
  }
  return { v: 2, active: LAYOUT_IDS.includes(src.active) ? src.active : 'default',
    layouts };
}
const MAG_SIZES = { crossbow:1, pistol:12, shotgun:6, rifle:30, sniper:5 };
export function cleanMags(raw) {
  const out = {};
  for (const [id, size] of Object.entries(MAG_SIZES))
    out[id] = Math.floor(clampNum(raw?.[id], 0, size, size));
  return out;
}
export function cleanWeaponSlots(raw, owned) {
  const has = (id) => WEAPON_IDS.has(id) && (owned || []).includes(id);
  return {
    primary: has(raw?.primary) && raw.primary !== 'pistol'
        && raw.primary !== 'melee'
      ? raw.primary
      : (['sniper','rifle','shotgun','crossbow','bow'].find(has) || 'bow'),
    secondary: has(raw?.secondary) && raw.secondary !== 'melee'
      ? raw.secondary : (has('pistol') ? 'pistol' : null),
    melee: 'melee',
  };
}

function cleanItemCounts(raw, slotCap) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let used = 0;
  // Deterministic order; anything beyond the vehicle's slot capacity is
  // dropped, so a tampered client cannot stash infinite items.
  for (const k of INV_KEYS) {
    let n = Math.floor(clampNum(raw[k], 0, 999_999, 0));
    if (!n) continue;
    const stack = ITEM_STACKS[k];
    const maxBySlots = Math.max(0, (slotCap - used) * stack);
    n = Math.min(n, maxBySlots);
    if (!n) continue;
    out[k] = n;
    used += Math.ceil(n / stack);
  }
  for (const w of WEAPON_IDS) {
    if (w === 'bow' || w === 'melee') continue;
    const key = 'weapon_' + w;
    const n = Math.min(Math.floor(clampNum(raw[key], 0, 99, 0)),
      Math.max(0, slotCap - used));
    if (n > 0) { out[key] = n; used += n; }
  }
  return out;
}
export function cleanVehicleStorage(raw) {
  const out = { moto: {}, car: {}, truck: {}, boat: {}, plane: {} };
  for (const kind of Object.keys(out))
    out[kind] = cleanItemCounts(raw?.[kind], VEHICLE_STORAGE_SLOTS[kind]);
  return out;
}

// Validate + normalise a client save. Returns null when unusable.
function cleanDropBag(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const expiresAt = Number(raw.expiresAt) || 0;
  if (expiresAt < Date.now()) return null;
  const items = {};
  for (const k of INV_KEYS) {
    const v = Math.max(0, Math.min(9999, Math.floor(Number(raw.items?.[k]) || 0)));
    if (v > 0) items[k] = v;
  }
  if (!Object.keys(items).length) return null;
  return { x: clampNum(raw.x, -400, 400, 0), z: clampNum(raw.z, -400, 400, 0),
    items, expiresAt: Math.min(expiresAt, Date.now() + 3600_000),
    owner: String(raw.owner || '').slice(0, 24) };
}
export function cleanSave(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const version = Math.floor(clampNum(raw.version, 1, 999, 0));
  if (!version) return null;
  const inv = {};
  for (const k of INV_KEYS) inv[k] = Math.floor(clampNum(raw.inv?.[k], 0, 999_999, 0));
  const demolishedBuilds = [];
  const tomb = new Set();
  for (const id of Array.isArray(raw.demolishedBuilds) ? raw.demolishedBuilds : []) {
    const v = String(id || '');
    if (!/^[A-Za-z0-9_-]{4,48}$/.test(v) || tomb.has(v)) continue;
    tomb.add(v); demolishedBuilds.push(v);
    if (demolishedBuilds.length >= 500) break;
  }
  const builds = [];
  const seen = new Set();
  for (const b of Array.isArray(raw.builds) ? raw.builds.slice(0, 500) : []) {
    const type = b?.type ?? b?.piece;
    if (!BUILD_PIECES.has(type)) continue;
    const x = clampNum(b.x, -560, 560, null); const z = clampNum(b.z, -560, 560, null);
    const rot = clampNum(b.rot ?? 0, -7, 7, 0);
    if (x === null || z === null) continue;
    const item = { type, x: +x.toFixed(2), z: +z.toFixed(2), rot: +rot.toFixed(3) };
    const enc = (v) => String(Math.round(v * 100)).replace('-', 'm');
    item.id = /^[A-Za-z0-9_-]{4,48}$/.test(b.id || '') ? b.id
      : `b_${type}_${enc(item.x)}_${enc(item.z)}_${enc(item.rot)}`.slice(0, 48);
    item.owner = cleanText(b.owner, 24);
    if (tomb.has(item.id)) continue; // demolished pieces never resurrect
    const key = item.id;
    if (seen.has(key)) continue;
    seen.add(key); builds.push(item);
  }
  const ownedWeapons = [...new Set(['bow', 'melee',
    ...(Array.isArray(raw.weapons) ? raw.weapons.filter((w) => WEAPON_IDS.has(w)) : []),
    ...(raw.weapon === 'gun' ? ['rifle'] : []),
    ...(WEAPON_IDS.has(raw.weapon) ? [raw.weapon] : [])])];
  return {
    version: SAVE_VERSION, // older saves migrate forward, fields defaulted
    updatedAt: Math.floor(clampNum(raw.updatedAt, 0, 4_102_444_800_000, 0)),
    name: cleanText(raw.name, 24),
    room: cleanText(raw.room, 16).toUpperCase(),
    inv,
    hp: clampNum(raw.hp, 0, 100, 100),
    hunger: clampNum(raw.hunger, 0, 100, 100),
    thirst: clampNum(raw.thirst, 0, 100, 100),
    toiletNeed: clampNum(raw.toiletNeed, 0, 100, 100),
    hygiene: clampNum(raw.hygiene, 0, 100, 100),
    energy: clampNum(raw.energy, 0, 100, 100),
    fitness: clampNum(raw.fitness, 0, 100, 0),
    injuries: {
      bleeding: clampNum(raw.injuries?.bleeding, 0, 3, 0),
      fracture: clampNum(raw.injuries?.fracture, 0, 3, 0),
      burn: clampNum(raw.injuries?.burn, 0, 3, 0) },
    dropBag: cleanDropBag(raw.dropBag),
    day: Math.floor(clampNum(raw.day, 1, 999_999, 1)),
    time: clampNum(raw.time, 0, 24, 8),
    weapon: raw.weapon === 'gun' ? 'rifle'
      : (WEAPON_IDS.has(raw.weapon) ? raw.weapon : 'bow'),
    weapons: ownedWeapons,
    controls: cleanControlLayouts(raw.controls),
    quality: cleanQuality(raw.quality),
    mags: cleanMags(raw.mags),
    weaponSlots: cleanWeaponSlots(raw.weaponSlots, ownedWeapons),
    outfit: OUTFIT_IDS.has(raw.outfit) ? raw.outfit : 'tee',
    camMode: raw.camMode === 'first' ? 'first' : 'third',
    fuel: clampNum(raw.fuel, 0, 100, 100),
    backpackTier: Math.floor(clampNum(raw.backpackTier, 0, 3, 0)),
    vehicleStorage: cleanVehicleStorage(raw.vehicleStorage),
    tutorialDone: !!raw.tutorialDone,
    vehicleSel: Object.fromEntries(Object.entries(VEHICLE_MODELS).map(([kind, ids]) =>
      [kind, ids.includes(raw.vehicleSel?.[kind]) ? raw.vehicleSel[kind] : ids[0]])),
    ownedVehicles: [...new Set(['hatch', 'scooter', 'box', 'yacht', 'cessna',
      ...(Array.isArray(raw.ownedVehicles)
        ? raw.ownedVehicles.filter((id) => VEHICLE_MODEL_IDS.has(id)) : [])])],
    vehicleMods: cleanVehicleMods(raw.vehicleMods),
    vehicleHealth: cleanVehicleHealth(raw.vehicleHealth),
    garden: cleanGarden(raw.garden),
    builds,
    demolishedBuilds,
    pos: {
      x: +clampNum(raw.pos?.x, -560, 560, 0).toFixed(2),
      z: +clampNum(raw.pos?.z, -560, 560, 2).toFixed(2),
    },
  };
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await scryptAsync(password, salt, 64)).toString('hex');
  return { salt, hash };
}
async function verifyPassword(password, salt, expectedHex) {
  const hash = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return expected.length === hash.length && timingSafeEqual(hash, expected);
}

// ---- storage backends -------------------------------------------------
function fileStore(file) {
  let data = null;
  let queue = Promise.resolve();
  async function load() {
    if (data) return data;
    try { data = JSON.parse(await readFile(file, 'utf8')); }
    catch { data = { users: {}, saves: {}, sessions: {} }; }
    data.users ??= {}; data.saves ??= {}; data.sessions ??= {};
    return data;
  }
  function persist() {
    // Serialised atomic writes: tmp file + rename, never a torn file.
    queue = queue.then(async () => {
      await mkdir(dirname(file), { recursive: true });
      const tmp = `${file}.tmp-${process.pid}`;
      await writeFile(tmp, JSON.stringify(data));
      await rename(tmp, file);
    });
    return queue;
  }
  return {
    mode: 'file',
    async getUser(lower) { return (await load()).users[lower] ?? null; },
    async createUser(user) {
      const d = await load();
      if (d.users[user.usernameLower]) return false;
      d.users[user.usernameLower] = user;
      await persist();
      return true;
    },
    async createSession(tokenHash, session) {
      const d = await load();
      d.sessions[tokenHash] = session;
      await persist();
    },
    async getSession(tokenHash) { return (await load()).sessions[tokenHash] ?? null; },
    async deleteSession(tokenHash) {
      const d = await load();
      delete d.sessions[tokenHash];
      await persist();
    },
    async getSave(userId) { return (await load()).saves[userId] ?? null; },
    async putSave(userId, record) {
      const d = await load();
      d.saves[userId] = record;
      await persist();
    },
    async close() { await queue; },
  };
}

async function pgStore(connectionString) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 8000, // never hang a register/login forever
    query_timeout: 12000,
    statement_timeout: 12000,
    idleTimeoutMillis: 30000,
    keepAlive: true,
    ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
  });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dawn_home_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      username_lower TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dawn_home_saves (
      user_id TEXT PRIMARY KEY REFERENCES dawn_home_users(id) ON DELETE CASCADE,
      save JSONB NOT NULL,
      prev_save JSONB,
      revision BIGINT NOT NULL DEFAULT 1,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dawn_home_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES dawn_home_users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL
    );`);
  const rowToUser = (r) => r && ({
    id: r.id, username: r.username, usernameLower: r.username_lower,
    displayName: r.display_name, salt: r.password_salt, hash: r.password_hash,
    createdAt: Number(r.created_at),
  });
  return {
    mode: 'postgres',
    async getUser(lower) {
      const { rows } = await pool.query('SELECT * FROM dawn_home_users WHERE username_lower=$1', [lower]);
      return rowToUser(rows[0]);
    },
    async createUser(user) {
      const { rowCount } = await pool.query(
        `INSERT INTO dawn_home_users (id,username,username_lower,display_name,password_salt,password_hash,created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (username_lower) DO NOTHING`,
        [user.id, user.username, user.usernameLower, user.displayName, user.salt, user.hash, user.createdAt]);
      return rowCount > 0;
    },
    async createSession(tokenHash, s) {
      await pool.query(
        'INSERT INTO dawn_home_sessions (token_hash,user_id,created_at,expires_at) VALUES ($1,$2,$3,$4)',
        [tokenHash, s.userId, s.createdAt, s.expiresAt]);
    },
    async getSession(tokenHash) {
      const { rows } = await pool.query(
        'SELECT * FROM dawn_home_sessions WHERE token_hash=$1', [tokenHash]);
      const r = rows[0];
      return r && { userId: r.user_id, createdAt: Number(r.created_at), expiresAt: Number(r.expires_at) };
    },
    async deleteSession(tokenHash) {
      await pool.query('DELETE FROM dawn_home_sessions WHERE token_hash=$1', [tokenHash]);
    },
    async getSave(userId) {
      const { rows } = await pool.query('SELECT * FROM dawn_home_saves WHERE user_id=$1', [userId]);
      const r = rows[0];
      return r && { save: r.save, prevSave: r.prev_save, revision: Number(r.revision), updatedAt: Number(r.updated_at) };
    },
    async putSave(userId, record) {
      await pool.query(
        `INSERT INTO dawn_home_saves (user_id,save,prev_save,revision,updated_at) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (user_id) DO UPDATE SET save=EXCLUDED.save, prev_save=EXCLUDED.prev_save,
           revision=EXCLUDED.revision, updated_at=EXCLUDED.updated_at`,
        [userId, JSON.stringify(record.save), record.prevSave ? JSON.stringify(record.prevSave) : null,
          record.revision, record.updatedAt]);
    },
    async close() { await pool.end(); },
  };
}

// ---- accounts API ------------------------------------------------------
export function createAccounts({ store, dataFile, databaseUrl, now = () => Date.now() } = {}) {
  let storePromise = null;
  const attempts = new Map(); // ip|username -> [timestamps] (auth rate limit)
  function getStore() {
    if (!storePromise) {
      storePromise = (async () => {
        if (store) return store;
        const url = databaseUrl ?? process.env.DATABASE_URL;
        if (url) return pgStore(url);
        const file = dataFile ?? process.env.DAWN_HOME_DATA_FILE
          ?? resolve(dirname(fileURLToPath(import.meta.url)), 'data.json');
        return fileStore(file);
      })().catch((err) => { storePromise = null; throw err; });
    }
    return storePromise;
  }

  function sendJson(res, status, obj) {
    if (res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }
  async function readBody(req) {
    let size = 0; const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) return { error: 413 };
      chunks.push(chunk);
    }
    try { return { body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') }; }
    catch { return { error: 400 }; }
  }
  function rateLimited(key) {
    const t = now();
    const list = (attempts.get(key) ?? []).filter((ts) => t - ts < 10 * 60_000);
    list.push(t);
    attempts.set(key, list);
    return list.length > 20;
  }
  const publicUser = (u) => ({ id: u.id, username: u.username, displayName: u.displayName || u.username });

  async function issueToken(db, user) {
    const token = randomBytes(32).toString('base64url');
    await db.createSession(sha256(token), {
      userId: user.id, createdAt: now(), expiresAt: now() + SESSION_TTL_MS,
    });
    return token;
  }
  async function authUser(db, req) {
    const m = /^Bearer\s+(.+)$/.exec(req.headers.authorization ?? '');
    if (!m) return null;
    const session = await db.getSession(sha256(m[1].trim()));
    if (!session || session.expiresAt < now()) return null;
    return { id: session.userId }; // saves are keyed by userId
  }

  // Returns true when handled.
  async function handle(req, res, url) {
    const route = url.pathname;
    if (!route.startsWith('/api/auth/') && route !== '/api/save') return false;
    let db;
    try { db = await getStore(); }
    catch (err) { console.error('accounts store unavailable', err);
      sendJson(res, 503, { error: '伺服器資料庫連線中，請稍後再試一次' }); return true; }
    try { return await handleRoute(req, res, url, db); }
    catch (err) { console.error('accounts error', err);
      sendJson(res, 503, { error: '伺服器忙碌中，請稍後再試一次' }); return true; }
  }
  async function handleRoute(req, res, url, db) {
    const route = url.pathname;

    if (route === '/api/auth/register' || route === '/api/auth/login') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      const { body, error } = await readBody(req);
      if (error) { sendJson(res, error, { error: error === 413 ? 'body too large' : 'invalid JSON' }); return true; }
      const username = cleanText(body.username, 24);
      const password = String(body.password ?? '');
      if (!USERNAME_RE.test(username)) {
        sendJson(res, 400, { error: '帳號需 3–24 個字（中英文、數字、_、-）' }); return true;
      }
      if (password.length < 6 || password.length > 128) {
        sendJson(res, 400, { error: '密碼至少 6 個字' }); return true;
      }
      const ip = req.socket?.remoteAddress ?? 'unknown';
      if (rateLimited(`${ip}|${username.toLowerCase()}`)) {
        sendJson(res, 429, { error: '嘗試太多次，請稍後再試' }); return true;
      }
      const lower = username.toLowerCase();
      if (route === '/api/auth/register') {
        const { salt, hash } = await hashPassword(password);
        const user = {
          id: randomBytes(12).toString('base64url'),
          username, usernameLower: lower,
          displayName: cleanText(body.displayName, 24) || username,
          salt, hash, createdAt: now(),
        };
        if (!(await db.createUser(user))) {
          sendJson(res, 409, { error: '這個帳號已經有人用了' }); return true;
        }
        sendJson(res, 201, { ok: true, token: await issueToken(db, user), user: publicUser(user) });
        return true;
      }
      const user = await db.getUser(lower);
      // Verify against a dummy hash too, so unknown users take similar time.
      const ok = user
        ? await verifyPassword(password, user.salt, user.hash)
        : await verifyPassword(password, '0'.repeat(32), '0'.repeat(128)).then(() => false);
      if (!ok) { sendJson(res, 401, { error: '帳號或密碼不對' }); return true; }
      sendJson(res, 200, { ok: true, token: await issueToken(db, user), user: publicUser(user) });
      return true;
    }

    if (route === '/api/auth/logout') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      const m = /^Bearer\s+(.+)$/.exec(req.headers.authorization ?? '');
      if (m) await db.deleteSession(sha256(m[1].trim()));
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (route === '/api/save') {
      const user = await authUser(db, req);
      if (!user) { sendJson(res, 401, { error: '請先登入' }); return true; }
      if (req.method === 'GET') {
        const record = await db.getSave(user.id);
        sendJson(res, 200, record
          ? { ok: true, save: record.save, revision: record.revision, updatedAt: record.updatedAt }
          : { ok: true, save: null, revision: 0, updatedAt: 0 });
        return true;
      }
      if (req.method === 'PUT' || req.method === 'POST') {
        const { body, error } = await readBody(req);
        if (error) { sendJson(res, error, { error: error === 413 ? '存檔太大' : 'invalid JSON' }); return true; }
        const save = cleanSave(body.save ?? body);
        if (!save) { sendJson(res, 400, { error: '存檔格式不對' }); return true; }
        const existing = await db.getSave(user.id);
        // Newest-wins: never let a stale device overwrite newer progress.
        if (existing && existing.updatedAt > save.updatedAt) {
          sendJson(res, 200, {
            ok: true, conflict: true, save: existing.save,
            revision: existing.revision, updatedAt: existing.updatedAt,
          });
          return true;
        }
        const record = {
          save,
          prevSave: existing?.save ?? null, // one-step rollback safety net
          revision: (existing?.revision ?? 0) + 1,
          updatedAt: save.updatedAt,
        };
        await db.putSave(user.id, record);
        sendJson(res, 200, { ok: true, revision: record.revision, updatedAt: record.updatedAt });
        return true;
      }
      sendJson(res, 405, { error: 'method not allowed' });
      return true;
    }
    sendJson(res, 404, { error: 'route not found' });
    return true;
  }

  return {
    handle,
    async mode() { try { return await Promise.race([(await getStore()).mode, new Promise(r=>setTimeout(()=>r('starting'),5000))]); } catch { return 'unavailable'; } },
    async close() { if (storePromise) await (await storePromise).close(); },
  };
}
