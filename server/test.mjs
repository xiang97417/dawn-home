// Two-client co-op simulation against the standalone server (ephemeral port).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './server.mjs';

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dataFile = join(mkdtempSync(join(tmpdir(), 'dawn-home-')), 'data.json');
const { server, shutdown } = createApp({ accounts: { dataFile, databaseUrl: '' } });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

function sseClient(code, playerId, name) {
  const msgs = [];
  const ctrl = new AbortController();
  const ready = (async () => {
    const res = await fetch(`${base}/api/room/${code}/events?playerId=${playerId}&name=${encodeURIComponent(name)}`,
      { signal: ctrl.signal });
    if (!res.ok) throw new Error(`SSE ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, i); buf = buf.slice(i + 2);
            for (const line of frame.split('\n')) {
              if (line.startsWith('data: ')) { try { msgs.push(JSON.parse(line.slice(6))); } catch { /* ping */ } }
            }
          }
        }
      } catch { /* aborted */ }
    })();
  })();
  return { msgs, ready, close: () => ctrl.abort(),
    waitFor: async (pred, ms = 3000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { const m = msgs.find(pred); if (m) return m; await sleep(25); }
      return null;
    } };
}
const post = async (code, body) => {
  const res = await fetch(`${base}/api/room/${code}/state`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

try {
  // static game + health, server code not public
  const home = await fetch(`${base}/`);
  check('GET / serves game', home.ok && (await home.text()).includes('曙光家園'));
  check('GET /game.js', (await fetch(`${base}/game.js`)).ok);
  check('GET /config.js', (await fetch(`${base}/config.js`)).ok);
  check('server code not served', (await fetch(`${base}/server/server.mjs`)).status === 404);
  check('health', (await (await fetch(`${base}/health`)).json()).ok === true);


  // ---- accounts + cloud save ----
  const api = async (path, { method = 'GET', token, body } = {}) => {
    const res = await fetch(`${base}${path}`, { method,
      headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  check('save requires login', (await api('/api/save')).status === 401);
  check('register validates username',
    (await api('/api/auth/register', { method: 'POST', body: { username: 'x!', password: 'secret1' } })).status === 400);
  check('register validates password',
    (await api('/api/auth/register', { method: 'POST', body: { username: 'yunqing', password: '123' } })).status === 400);
  const reg = await api('/api/auth/register', { method: 'POST',
    body: { username: 'YunQing', password: 'secret1', displayName: '云卿' } });
  check('register ok + token', reg.status === 201 && !!reg.json.token
    && reg.json.user.displayName === '云卿', JSON.stringify(reg.json.user));
  check('duplicate register 409',
    (await api('/api/auth/register', { method: 'POST', body: { username: 'yunqing', password: 'secret2' } })).status === 409);
  check('login wrong password 401',
    (await api('/api/auth/login', { method: 'POST', body: { username: 'yunqing', password: 'wrong-pass' } })).status === 401);
  check('login unknown user 401',
    (await api('/api/auth/login', { method: 'POST', body: { username: 'nobody1', password: 'secret1' } })).status === 401);
  const login = await api('/api/auth/login', { method: 'POST',
    body: { username: 'yunqing', password: 'secret1' } });
  check('login ok (case-insensitive username)', login.status === 200 && !!login.json.token);
  const token = login.json.token;
  let sv = await api('/api/save', { token });
  check('no cloud save yet', sv.status === 200 && sv.json.save === null);
  const saveV2 = { version: 7, updatedAt: 1_700_000_000_000, name: '云卿', room: 'HOME417',
    inv: { wood: 30, stone: 9, iron: 7, ammo: 48, fish: 2, meat: 1, grilledFish: 1, stew: 0, berry: 4, hide: 1, seed: 9, part: 4, repairKit: 2, waterBottle: 3, bandage: 4, splint: 1, medicine: 2, tomato: 3, pumpkin: 1, vegSoup: 2 },
    hp: 88, hunger: 66, thirst: 41, toiletNeed: 130, hygiene: 57, energy: 23, fitness: 88, injuries: { bleeding: 2, fracture: 9, burn: 1 }, dropBag: { x: 10, z: -5, items: { wood: 12, bandage: 2, bogus: 5 }, expiresAt: Date.now() + 1800_000, owner: '云卿' }, day: 3, time: 14.5, weapon: 'sniper',
    weapons: ['bow', 'pistol', 'sniper', 'bogus-gun'], outfit: 'hanfu', camMode: 'first', fuel: 63,
    quality: 'low', mags: { pistol: 3, rifle: 99, sniper: -2, bogus: 5 },
    weaponSlots: { primary: 'sniper', secondary: 'pistol', melee: 'bogus' },
    controls: { v: 2, active: 'custom1', layouts: {
      custom1: { fire: { x: 150, y: -5, scale: 9, opacity: 0, c: 1 }, bogusBtn: { x: 1, y: 1 } },
      shooter: { joystick: { x: 20, y: 65, scale: 1.4, opacity: .5 } } } },
    backpackTier: 2, tutorialDone: true,
    vehicleSel: { car: 'sports', moto: 'bogus', truck: 'tanker', boat: 'sailboat', plane: 'seaplane' },
    ownedVehicles: ['sports', 'tanker', 'sailboat', 'seaplane', 'bogus-car'],
    vehicleHealth: { sports: { engine: 42, oil: 18, coolant: 130, tires: 12, brakes: 55,
        battery: 8, body: 61, odometer: 1234.5, trip: 56, fuelLeak: true, hack: 1 },
      yacht: { engine: 0, oil: 0, coolant: 0, tires: 0, brakes: 0, battery: 0, body: 0 },
      'bogus-car': { engine: 1 } },
    vehicleMods: { sports: { paint: 0xffd166, spoiler: true, engine: 9, storage: 2, hack: true },
      'bogus-car': { engine: 3 } },
    garden: { expanded: 2, fence: true, plots: [
      { crop: 'tomato', plantedAt: 123.5, watered: true },
      { crop: 'bogus', plantedAt: 1 }, { crop: 'pumpkin', plantedAt: 99 }] },
    vehicleStorage: {
      moto: { wood: 99999, bogus: 5, weapon_pistol: 2 }, // 140 slots (40+storage mods): wood capped 7000
      car: { fish: 25, weapon_rifle: 1 },
      truck: { iron: 120, stew: 3, weapon_bow: 1, weapon_sniper: 1 },
      boat: { fish: 40, repairKit: 3 }, plane: { wood: 999 },
    },
    builds: [{ type: 'floor', x: 1.5, z: 3, rot: 0 }, { type: 'wall', x: 1.5, z: 4.5, rot: 0 }, { type: 'toilet', x: 3, z: 3, rot: 0 }, { type: 'treadmill', x: 4.5, z: 3, rot: 0 },
      { type: 'bogus', x: 0, z: 0, rot: 0 }, { type: 'floor', x: 1.5, z: 3, rot: 0 },
      { type: 'bed', id: 'b_bed_test1', owner: '云卿', x: 9, z: 9, rot: 0 }],
    demolishedBuilds: ['b_bed_test1', 'bad id!'],
    pos: { x: 5, z: -2 } };
  sv = await api('/api/save', { method: 'PUT', token, body: { save: saveV2 } });
  check('cloud save PUT revision 1', sv.status === 200 && sv.json.revision === 1, JSON.stringify(sv.json));
  sv = await api('/api/save', { token });
  check('cloud save GET roundtrip (invalid/dup builds cleaned)',
    sv.json.save?.builds.length === 4 && sv.json.save.inv.wood === 30
    && sv.json.save.name === '云卿' && sv.json.save.day === 3);
  check('demolished tombstone kept, demolished build filtered, ids assigned',
    JSON.stringify(sv.json.save.demolishedBuilds) === JSON.stringify(['b_bed_test1'])
    && sv.json.save.builds.every((b) => /^[A-Za-z0-9_-]{4,48}$/.test(b.id)));
  check('cloud save keeps iron/ammo/weapons/outfit (bogus weapon dropped)',
    sv.json.save.inv.iron === 7 && sv.json.save.inv.ammo === 48
    && sv.json.save.weapon === 'sniper' && sv.json.save.outfit === 'hanfu'
    && JSON.stringify(sv.json.save.weapons) === JSON.stringify(['bow', 'melee', 'pistol', 'sniper'])
    && sv.json.save.camMode === 'first' && sv.json.save.fuel === 63,
    JSON.stringify(sv.json.save.weapons));
  check('cloud save keeps backpack tier/tutorial, vehicle storage validated+capped (base+storage mods)',
    sv.json.save.backpackTier === 2 && sv.json.save.tutorialDone === true
    && sv.json.save.vehicleStorage.moto.wood === 7000
    && !('bogus' in sv.json.save.vehicleStorage.moto)
    && !('weapon_pistol' in sv.json.save.vehicleStorage.moto)
    && sv.json.save.vehicleStorage.car.fish === 25
    && sv.json.save.vehicleStorage.car.weapon_rifle === 1
    && sv.json.save.vehicleStorage.truck.iron === 120
    && sv.json.save.vehicleStorage.truck.weapon_sniper === 1
    && !('weapon_bow' in sv.json.save.vehicleStorage.truck)
    && sv.json.save.vehicleStorage.boat.fish === 40
    && sv.json.save.vehicleStorage.boat.repairKit === 3
    && sv.json.save.vehicleStorage.plane.wood === 999,
    JSON.stringify(sv.json.save.vehicleStorage));
  check('cloud save v6: vehicle selection/owned/mods/garden/health validated',
    sv.json.save.vehicleSel.car === 'sports' && sv.json.save.vehicleSel.moto === 'scooter'
    && sv.json.save.vehicleSel.truck === 'tanker'
    && sv.json.save.ownedVehicles.includes('sports')
    && !sv.json.save.ownedVehicles.includes('bogus-car')
    && sv.json.save.vehicleMods.sports.paint === 0xffd166
    && sv.json.save.vehicleMods.sports.spoiler === true
    && sv.json.save.vehicleMods.sports.engine === 3
    && !('bogus-car' in sv.json.save.vehicleMods)
    && sv.json.save.garden.expanded === 2 && sv.json.save.garden.fence === true
    && sv.json.save.garden.plots[0].crop === 'tomato'
    && sv.json.save.garden.plots[1].crop === null
    && sv.json.save.garden.plots[2].crop === 'pumpkin'
    && sv.json.save.inv.seed === 9 && sv.json.save.inv.part === 4
    && sv.json.save.inv.tomato === 3
    && sv.json.save.inv.repairKit === 2
    && sv.json.save.inv.waterBottle === 3
    && sv.json.save.thirst === 41 && sv.json.save.toiletNeed === 100
    && sv.json.save.hygiene === 57 && sv.json.save.energy === 23
    && sv.json.save.fitness === 88
    && sv.json.save.injuries.bleeding === 2 && sv.json.save.injuries.fracture === 3
    && sv.json.save.inv.bandage === 4 && sv.json.save.inv.splint === 1
    && sv.json.save.dropBag.items.wood === 12 && !('bogus' in sv.json.save.dropBag.items)
    && sv.json.save.vehicleSel.boat === 'sailboat'
    && sv.json.save.vehicleSel.plane === 'seaplane'
    && sv.json.save.ownedVehicles.includes('yacht')
    && sv.json.save.ownedVehicles.includes('cessna')
    && sv.json.save.vehicleHealth.sports.engine === 42
    && sv.json.save.vehicleHealth.sports.coolant === 100
    && sv.json.save.vehicleHealth.sports.fuelLeak === true
    && sv.json.save.vehicleHealth.sports.odometer === 1234.5
    && sv.json.save.vehicleHealth.yacht.engine === 100
    && !('bogus-car' in sv.json.save.vehicleHealth),
    JSON.stringify(sv.json.save.vehicleSel));
  check('cloud save v7: controls/quality/mags/slots validated, not stripped',
    sv.json.save.version === 7 && sv.json.save.quality === 'low'
    && sv.json.save.mags.pistol === 3 && sv.json.save.mags.rifle === 30
    && sv.json.save.mags.sniper === 0 && !('bogus' in sv.json.save.mags)
    && sv.json.save.weaponSlots.primary === 'sniper'
    && sv.json.save.weaponSlots.secondary === 'pistol'
    && sv.json.save.weaponSlots.melee === 'melee'
    && sv.json.save.controls.active === 'custom1'
    && sv.json.save.controls.layouts.custom1.fire.x === 100
    && sv.json.save.controls.layouts.custom1.fire.y === 0
    && sv.json.save.controls.layouts.custom1.fire.scale === 1.3
    && sv.json.save.controls.v === 2
    && sv.json.save.controls.layouts.custom1.fire.c === 1
    && sv.json.save.controls.layouts.custom1.fire.opacity === .25
    && !('bogusBtn' in sv.json.save.controls.layouts.custom1)
    && sv.json.save.controls.layouts.shooter.joystick.x === 20
    && sv.json.save.controls.layouts.default.fire.x === 94
    && !!sv.json.save.controls.layouts.custom2.weapons,
    JSON.stringify(sv.json.save.controls));
  const stale = { ...saveV2, updatedAt: 1_600_000_000_000, inv: { ...saveV2.inv, wood: 1 } };
  sv = await api('/api/save', { method: 'PUT', token, body: { save: stale } });
  check('stale save cannot overwrite newer (conflict + newer returned)',
    sv.json.conflict === true && sv.json.save.inv.wood === 30 && sv.json.revision === 1);
  const newer = { ...saveV2, updatedAt: 1_700_000_100_000, inv: { ...saveV2.inv, wood: 41 } };
  sv = await api('/api/save', { method: 'PUT', token, body: { save: newer } });
  check('newer save wins revision 2', sv.json.revision === 2 && !sv.json.conflict);
  check('bad save rejected',
    (await api('/api/save', { method: 'PUT', token, body: { save: { nope: true } } })).status === 400);
  check('bad token rejected', (await api('/api/save', { token: 'not-a-token' })).status === 401);
  // second account is isolated
  const reg2 = await api('/api/auth/register', { method: 'POST',
    body: { username: 'tingyun', password: 'secret9', displayName: '莛芸' } });
  sv = await api('/api/save', { token: reg2.json.token });
  check('other account has own (empty) save', sv.json.save === null);
  // logout invalidates token but cloud save survives for next login
  check('logout ok', (await api('/api/auth/logout', { method: 'POST', token, body: {} })).status === 200);
  check('token dead after logout', (await api('/api/save', { token })).status === 401);
  const relogin = await api('/api/auth/login', { method: 'POST',
    body: { username: 'yunqing', password: 'secret1' } });
  sv = await api('/api/save', { token: relogin.json.token });
  check('save survives logout + relogin', sv.json.save?.inv.wood === 41 && sv.json.revision === 2);

  // A joins, seeds a house; B joins later and gets snapshot
  const a = sseClient('HOME417', 'playerA1', '云卿');
  await a.ready;
  check('A gets snapshot', !!(await a.waitFor((m) => m.type === 'snapshot')));
  let r = await post('HOME417', { from: 'playerA1', name: '云卿', type: 'builds',
    builds: [{ piece: 'floor', x: 1, z: 2, rot: 0 }, { piece: 'wall', x: 1, z: 3.5, rot: 0 },
      { piece: 'bogus', x: 0, z: 0, rot: 0 }] });
  check('A seeds builds (invalid piece dropped)', r.status === 200 && r.json.builds === 2, JSON.stringify(r.json));

  const b = sseClient('HOME417', 'playerB2', '莛芸');
  await b.ready;
  const snap = await b.waitFor((m) => m.type === 'snapshot');
  check('B snapshot has A + house', !!snap && snap.players.some((p) => p.from === 'playerA1')
    && snap.builds.length === 2);
  check('A sees B join', !!(await a.waitFor((m) => m.type === 'join' && m.from === 'playerB2')));

  // position / action / build relay, sender excluded
  await post('HOME417', { from: 'playerA1', name: '云卿', type: 'state', x: 210, y: 1, z: -5, rot: 1.2, speed: 4, veh: 'truck', outfit: 'cowboy', weapon: 'shotgun' });
  const st = await b.waitFor((m) => m.type === 'state' && m.from === 'playerA1');
  check('B receives A position+vehicle+outfit+weapon (big map coords)', !!st && st.x === 210 && st.veh === 'truck' && st.outfit === 'cowboy' && st.weapon === 'shotgun');
  check('A does not receive own state', !a.msgs.some((m) => m.type === 'state' && m.from === 'playerA1'));
  await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'action', text: '莛芸 釣到魚了 🎣' });
  check('A receives B action', !!(await a.waitFor((m) => m.type === 'action' && m.text.includes('釣到魚'))));
  r = await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'build', piece: 'roof', x: 1, z: 2, rot: 0, text: '莛芸 蓋了屋頂' });
  const bd = await a.waitFor((m) => m.type === 'build' && m.piece === 'roof');
  check('A receives B build placement', !!bd && r.json.builds === 3);
  r = await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'build', piece: 'roof', x: 1, z: 2, rot: 0 });
  check('duplicate build deduped', r.json.builds === 3);
  // demolish: B removes the roof, A is notified, re-seed cannot resurrect it
  r = await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'demolish',
    piece: 'roof', id: bd.id, x: 1, z: 2, rot: 0, text: '莛芸 拆除了屋頂' });
  const dm = await a.waitFor((m) => m.type === 'demolish' && m.piece === 'roof');
  check('demolish relayed + room builds shrink', !!dm && r.json.builds === 2, JSON.stringify(r.json));
  r = await post('HOME417', { from: 'playerA1', name: '云卿', type: 'builds',
    builds: [{ piece: 'roof', id: bd.id, x: 1, z: 2, rot: 0 }] });
  check('demolished build not resurrected by re-seed', r.json.builds === 2);

  // shared vehicle storage: A seeds, B gets it; B updates, A sees removal
  await post('HOME417', { from: 'playerA1', name: '云卿', type: 'storage', mode: 'seed',
    vehicleStorage: { moto: { wood: 20 }, car: { fish: 5 }, truck: { iron: 999999, hack: 3 } } });
  const stor1 = await b.waitFor((m) => m.type === 'storage' && m.vehicleStorage?.car?.fish === 5);
  check('B receives shared vehicle storage seed (truck capped 340 slots w/ mods, junk dropped)',
    !!stor1 && stor1.vehicleStorage.truck.iron === 17000 && !('hack' in stor1.vehicleStorage.truck),
    JSON.stringify(stor1?.vehicleStorage));
  await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'storage', mode: 'update',
    vehicleStorage: { moto: { wood: 20 }, car: {}, truck: { iron: 17000 } },
    text: '莛芸 從車上拿了魚 🚙' });
  const stor2 = await a.waitFor((m) => m.type === 'storage' && m.from === 'playerB2');
  check('A sees partner take from shared trunk (fish gone)',
    !!stor2 && !('fish' in (stor2.vehicleStorage.car || {})));
  // late joiner snapshot carries shared trunk; their solo seed must not overwrite
  const d = sseClient('HOME417', 'playerD4', '小明');
  await d.ready;
  const snapD = await d.waitFor((m) => m.type === 'snapshot');
  check('late joiner snapshot has shared vehicle storage',
    snapD?.vehicleStorage?.moto?.wood === 20);
  await post('HOME417', { from: 'playerD4', name: '小明', type: 'storage', mode: 'seed',
    vehicleStorage: { car: { wood: 777 } } });
  const stor3 = await d.waitFor((m) => m.type === 'storage' && m.from === 'server');
  check('joiner seed does not overwrite shared trunk (server replies real contents)',
    !!stor3 && stor3.vehicleStorage.moto.wood === 20 && !('wood' in (stor3.vehicleStorage.car || {})));
  d.close();

  // vehicle model + mods sync (partner sees chosen vehicle)
  await post('HOME417', { from: 'playerA1', name: '云卿', type: 'state', x: 19, y: 1, z: -13, rot: 0, speed: 8,
    veh: 'car', vehModel: 'sports', vehMods: { paint: 0xffd166, spoiler: true, engine: 2, hack: 1 },
    outfit: 'cowboy', weapon: 'shotgun' });
  const vst = await b.waitFor((m) => m.type === 'state' && m.vehModel === 'sports');
  check('B sees A chosen vehicle model + paint/mods (junk dropped)',
    !!vst && vst.vehMods.paint === 0xffd166 && vst.vehMods.spoiler === true
    && vst.vehMods.engine === 2 && !('hack' in vst.vehMods));
  // garden sync: A seeds crops, B updates harvest, late joiner snapshot
  await post('HOME417', { from: 'playerA1', name: '云卿', type: 'garden', mode: 'seed',
    garden: { expanded: 1, fence: true, plots: [{ crop: 'corn', plantedAt: 50, watered: true }, { crop: 'bogus' }] } });
  const gd1 = await b.waitFor((m) => m.type === 'garden' && m.from === 'playerA1');
  check('B receives shared garden (invalid crop cleaned)',
    !!gd1 && gd1.garden.plots[0].crop === 'corn' && gd1.garden.plots[1].crop === null
    && gd1.garden.fence === true);
  // loot claim sync + dedupe
  await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'loot', lootId: 'loot-test-123', text: '莛芸 撿了改裝零件箱 ⚙️' });
  const lt = await a.waitFor((m) => m.type === 'loot' && m.lootId === 'loot-test-123');
  check('A sees B claim random loot', !!lt && lt.text.includes('改裝零件'));
  const e = sseClient('HOME417', 'playerE5', '阿哲');
  await e.ready;
  const snapE = await e.waitFor((m) => m.type === 'snapshot');
  check('later joiner snapshot has garden + claimed loot + vehicle model',
    snapE?.garden?.plots?.[0]?.crop === 'corn'
    && snapE?.claimedLoot?.includes('loot-test-123')
    && snapE?.players?.some((pl) => pl.vehModel === 'sports'));
  e.close();
  check('bad lootId rejected',
    (await post('HOME417', { from: 'playerB2', type: 'loot', lootId: 'x!' })).status === 400);

  // validation
  check('bad room code rejected', (await post('x!', { from: 'playerA1', type: 'hello' })).status === 400);
  check('bad type rejected', (await post('HOME417', { from: 'playerA1', type: 'hack' })).status === 400);
  check('bad state rejected', (await post('HOME417', { from: 'playerA1', type: 'state', x: 'NaN-ish' })).status === 400);
  const big = await fetch(`${base}/api/room/HOME417/state`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'playerA1', type: 'action', text: 'x'.repeat(20_000) }) });
  check('oversize body 413', big.status === 413);
  const clamped = await post('HOME417', { from: 'playerA1', name: '云卿', type: 'state', x: 9999, y: 0, z: 0, rot: 0, speed: 999 });
  const st2 = await b.waitFor((m) => m.type === 'state' && m.x === 560);
  check('out-of-range state clamped', clamped.status === 200 && !!st2 && st2.speed === 80);

  // boat / plane state + smoke sync
  await post('HOME417', { from: 'playerA1', name: '云卿', type: 'state', x: 210, y: 1, z: 52,
    rot: 1.2, speed: 9, veh: 'boat', vehModel: 'yacht', vehMods: { paint: 0x2e6fb7 },
    vehSmoke: true, vehHazard: true });
  const boatSt = await a.waitFor((m) => m.type === 'state' && m.veh === 'boat').catch(() => null);
  // (A does not receive own state; use snapshot via new joiner instead)
  const f = sseClient('HOME417', 'playerF6', '小芬');
  await f.ready;
  const snapF = await f.waitFor((m) => m.type === 'snapshot');
  check('snapshot has yacht + smoke/hazard for partner',
    snapF?.players?.some((pl) => pl.veh === 'boat' && pl.vehModel === 'yacht'
      && pl.vehSmoke === true && pl.vehHazard === true));
  await post('HOME417', { from: 'playerA1', name: '云卿', type: 'state', x: -30, y: 90, z: 216,
    rot: 1.57, speed: 55, veh: 'plane', vehModel: 'cessna', vehMods: {} });
  const planeSt = await f.waitFor((m) => m.type === 'state' && m.veh === 'plane');
  check('partner receives plane state at altitude',
    !!planeSt && planeSt.vehModel === 'cessna' && planeSt.y === 90 && planeSt.speed === 55);
  f.close();

  // leave via POST, then disconnect leave
  await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'leave' });
  check('A sees B leave (POST)', !!(await a.waitFor((m) => m.type === 'leave' && m.from === 'playerB2')));
  b.close();
  const c = sseClient('HOME417', 'playerC3', '路人');
  await c.ready;
  await a.waitFor((m) => m.type === 'join' && m.from === 'playerC3');
  c.close();
  check('A sees C leave (disconnect)', !!(await a.waitFor((m) => m.type === 'leave' && m.from === 'playerC3')));
  a.close();
} finally {
  await shutdown();
}
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
