// 1.9.3 穿模 regression: extract the real collision module from game.js
// and run it against stubs (terrain, placed pieces, vehicles...).
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const src = readFileSync(new URL('../game.js', import.meta.url), 'utf8');
const start = src.indexOf('// ---------- collision / surface height');
const end = src.indexOf('// ---------- audio (tiny synth) ----------');
assert(start > 0 && end > start, 'collision module markers found');
const moduleCode = src.slice(start, end);

class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  clone() { return new V3(this.x, this.y, this.z); }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  addScaledVector(v, k) { this.x += v.x * k; this.y += v.y * k; this.z += v.z * k; return this; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  divideScalar(k) { this.x /= k; this.y /= k; this.z /= k; return this; }
}
const groundH = (x) => (x > 100 ? (x - 100) * 0.2 : 0); // flat + slope east
const PARKING_POS = { x: 19, z: -13 }, GARDEN_POS = { x: -15, z: 17 };
const DOCK_POS = { x: 166, z: 52 }, HANGAR_POS = { x: -86, z: 196 };
const RUNWAY = { x: -30, z: 216, len: 150, wid: 14 };
const plotPos = (i) => ({ x: GARDEN_POS.x - 4.5 + (i % 4) * 3, z: GARDEN_POS.z - 2.2 + Math.floor(i / 4) * 3.1 });
const campfirePos = { x: 4, y: 0, z: 6 };
const BODY_FACILITIES = [{ kind: 'toilet', x: -10.5, z: -7.5 }];
const GAS_STATIONS = [{ x: 24, z: -16 }];
const placed = [
  { type: 'floor', rot: 0, group: { position: { x: 0, y: 0, z: 0 } } },
  { type: 'bed', rot: 0, group: { position: { x: 30, y: 0, z: 30 } } },
  { type: 'wall', rot: 0, group: { position: { x: 0, y: 0, z: -4 } } },
];
const harvestables = [{ kind: 'tree', hp: 3, r: 1.1, group: { position: { x: 8, y: 0, z: 8 } } }];
const vehicles = [{ kind: 'car', group: { position: { x: 16, y: 0, z: -13 }, rotation: { x: 0, y: 0, z: 0 } } }];
const S = { vehicle: null };
const mkPos=(x,y,z)=>({x,y,z,set(a,b,c){this.x=a;this.y=b;this.z=c;}});
const player = { position: mkPos(0,0,2) };
const partner = { position: mkPos(2.5,0,3.5) };
const THREE = { Vector3: V3 };

const api = new Function(
  'groundH', 'PARKING_POS', 'GARDEN_POS', 'DOCK_POS', 'HANGAR_POS', 'RUNWAY',
  'plotPos', 'campfirePos', 'BODY_FACILITIES', 'GAS_STATIONS', 'placed',
  'harvestables', 'vehicles', 'S', 'player', 'partner', 'THREE',
  moduleCode + '\nreturn {surfaceH,resolveCollisions,cameraCollide,safeSpot,canPlacePiece,vehicleGroundPose,pointBlocked};'
)(groundH, PARKING_POS, GARDEN_POS, DOCK_POS, HANGAR_POS, RUNWAY, plotPos,
  campfirePos, BODY_FACILITIES, GAS_STATIONS, placed, harvestables, vehicles,
  S, player, partner, THREE);

let n = 0; const ok = (cond, msg) => { assert(cond, msg); n++; };

// surface heights: pads/floors/runway are stood ON, not sunk into
ok(Math.abs(api.surfaceH(19, -13) - 0.14) < 1e-9, 'parking pad top');
ok(Math.abs(api.surfaceH(0, 0) - 0.18) < 1e-9, 'placed floor top');
ok(Math.abs(api.surfaceH(30, 30) - 0.67) < 1e-9, 'bed top');
ok(Math.abs(api.surfaceH(-30, 216) - 0.67) < 1e-9, 'runway top');
ok(api.surfaceH(60, 60) === 0, 'plain terrain unchanged');

// player pushed out of wall / tree / vehicle / campfire
let pos = { x: 0, z: -4 }; api.resolveCollisions(pos, 0);
ok(Math.abs(pos.z + 4) >= 0.17 + 0.36 - 1e-6, 'wall pushes player out');
pos = { x: 8.1, z: 8 }; api.resolveCollisions(pos, 0);
ok(Math.hypot(pos.x - 8, pos.z - 8) >= 0.42 + 0.36 - 1e-6, 'tree trunk solid');
pos = { x: 16.4, z: -13 }; api.resolveCollisions(pos, 0.14);
ok(Math.hypot(pos.x - 16, pos.z + 13) >= 1.55 + 0.36 - 1e-6, 'parked car solid');
pos = { x: 4.2, z: 6 }; api.resolveCollisions(pos, 0);
ok(Math.hypot(pos.x - 4, pos.z - 6) >= 0.95 + 0.36 - 1e-6, 'campfire solid');
// standing on a floor next to a wall: floor height does not disable wall
pos = { x: 0, z: -3.9 }; api.resolveCollisions(pos, 0.18);
ok(Math.abs(pos.z + 4) >= 0.5, 'wall solid from floor height');

// camera pulled in before a wall, and never below surface
const cam = api.cameraCollide(new V3(0, 1.9, 0), new V3(0, 1.9, -8));
ok(cam.z > -3.6, `camera stops before wall (z=${cam.z.toFixed(2)})`);
const cam2 = api.cameraCollide(new V3(19, 2, -13), new V3(19, 0.05, -20));
ok(cam2.y >= api.surfaceH(cam2.x, cam2.z) + 0.45 - 1e-6, 'camera above pad');

// vehicle pose: on pad top; slope pitch nose-up when front is higher
const posePad = api.vehicleGroundPose({ kind: 'car' }, 19, -13, 0);
ok(Math.abs(posePad.y - 0.14) < 1e-9, 'car sits on pad, wheels not sunk');
const poseSlope = api.vehicleGroundPose({ kind: 'car' }, 110, 0, Math.PI / 2);
ok(poseSlope.y > 1.8 && poseSlope.pitch < 0, 'slope pose follows terrain');

// placement validity
ok(!api.canPlacePiece('wall', 0, -4, 0).ok, 'cannot overlap existing wall');
ok(!api.canPlacePiece('bed', 19, -13, 0).ok, 'cannot build on parking pad');
ok(!api.canPlacePiece('table', 0.5, 2, 0).ok, 'cannot build inside player');
ok(api.canPlacePiece('wall', 40, 40, 0).ok, 'open ground buildable');
ok(api.canPlacePiece('floor', 0, -4, 0).ok, 'floor under wall allowed');

// safeSpot escapes geometry
const spot = api.safeSpot(0, -4);
ok(!api.pointBlocked(spot.x, spot.y + 0.9, spot.z, 0), 'safeSpot not inside wall');
ok(Math.abs(spot.y - api.surfaceH(spot.x, spot.z)) < 1e-9, 'safeSpot y = surface');

console.log(`collision.test: ${n} checks PASS`);
