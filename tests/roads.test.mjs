// 2.0.0 roads regression: extract the pure road module from game.js and
// verify terrain-conforming ribbons never sink/float on slopes and curves.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const src = readFileSync(new URL('../game.js', import.meta.url), 'utf8');
const start = src.indexOf('// __PURE_ROAD_START__');
const end = src.indexOf('// __PURE_ROAD_END__');
assert(start > 0 && end > start, 'pure road markers found');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const api = new Function('clamp', src.slice(start, end) +
  '\nreturn {roadSamplePath,roadProfileHeights,roadRibbonData,roadDashData,roadSurfaceSegments,roadSurfaceAtSegments};')(clamp);

let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// sloped, bumpy terrain (the old flat boxes clipped badly here)
const ground = (x, z) => Math.sin(x * .05) * 3 + Math.cos(z * .04) * 2.5 + x * .03;

// --- sampling: smooth curve, uniform step, endpoints preserved
const line = api.roadSamplePath([[0, 0], [60, 20], [120, -10], [180, 30]],
  { step: 3, smooth: true });
ok(line.length > 50, 'line sampled densely');
ok(Math.hypot(line[0].x, line[0].z) < .01, 'start preserved');
const last = line[line.length - 1];
ok(Math.hypot(last.x - 180, last.z - 30) < .01, 'end preserved');
let maxStep = 0;
for (let i = 1; i < line.length; i++)
  maxStep = Math.max(maxStep, Math.hypot(line[i].x - line[i-1].x, line[i].z - line[i-1].z));
ok(maxStep <= 3.6, `uniform step (max ${maxStep.toFixed(2)})`);
ok(line.totalLength > 190, 'arc length tracked');

const ring = api.roadSamplePath(
  Array.from({ length: 72 }, (_, i) => [Math.cos(i / 72 * 6.283) * 62, Math.sin(i / 72 * 6.283) * 52]),
  { closed: true, step: 2.8, smooth: false });
ok(ring.totalLength > 340 && ring.totalLength < 380, 'ring length sane');

// --- bed profile: smoothed (grade reduced) but deviation capped
const bed = api.roadProfileHeights(line, ground, {});
const raw = line.map(p => ground(p.x, p.z));
const grade = h => Math.max(...h.slice(1).map((v, i) => Math.abs(v - h[i])));
ok(grade(bed) < grade(raw), `bed grade ${grade(bed).toFixed(2)} < raw ${grade(raw).toFixed(2)}`);
ok(bed.every((v, i) => Math.abs(v - raw[i]) <= 1.8 + 1e-9), 'bed deviation capped');

// --- ribbon: no vertex sinks under terrain, none floats far above it
for (const [samples, closed, width] of [[line, false, 5.8], [ring, true, 5.6]]) {
  const data = api.roadRibbonData(samples, width, ground,
    { closed, lift: .095, crown: .045, cross: [-.5, -.34, -.17, 0, .17, .34, .5], minLift: .06 });
  ok(data.positions.length / 3 === (samples.length + (closed ? 1 : 0)) * 7, 'ribbon vertex count');
  ok(data.indices.length === (samples.length + (closed ? 1 : 0) - 1) * 6 * 6, 'ribbon index count');
  let minClear = 1e9, maxClear = -1e9;
  for (let i = 0; i < data.positions.length; i += 3) {
    const clear = data.positions[i + 1] - ground(data.positions[i], data.positions[i + 2]);
    minClear = Math.min(minClear, clear); maxClear = Math.max(maxClear, clear);
  }
  ok(minClear >= .055, `never sunk (min clearance ${minClear.toFixed(3)})`);
  ok(maxClear < 1.1, `never floating (max clearance ${maxClear.toFixed(3)})`);
  // closed seam: duplicated first row matches positions (no gap at wrap)
  if (closed) {
    const cols = 7, firstRow = data.positions.slice(0, cols * 3);
    const lastRow = data.positions.slice(-cols * 3);
    ok(firstRow.every((v, i) => Math.abs(v - lastRow[i]) < .35), 'closed seam aligned');
  }
}

// steep cross-slope: edge vertices follow their own ground, not the centre
const crossSlope = (x) => x * .35;
const straight = api.roadSamplePath([[0, -40], [0, 40]], { step: 3, smooth: false });
const cs = api.roadRibbonData(straight, 6, crossSlope,
  { lift: .1, crown: .045, cross: [-.5, 0, .5], minLift: .06 });
let csMin = 1e9;
for (let i = 0; i < cs.positions.length; i += 3)
  csMin = Math.min(csMin, cs.positions[i + 1] - crossSlope(cs.positions[i]));
ok(csMin >= .055, `cross-slope edges conform (${csMin.toFixed(3)})`);

// --- dashes sit above the deck along the whole route
const dashes = api.roadDashData(line, .26, ground, { lift: .17, dashLen: 2.4, gap: 3.4 });
ok(dashes.positions.length > 100, 'dashes generated');
let dashMin = 1e9;
for (let i = 0; i < dashes.positions.length; i += 3)
  dashMin = Math.min(dashMin, dashes.positions[i + 1] - ground(dashes.positions[i], dashes.positions[i + 2]));
ok(dashMin >= .16, `dashes above deck (${dashMin.toFixed(3)})`);

// --- surface height for player/vehicles
line.forEach((sm, i) => { sm.bed = bed[i]; });
const segs = api.roadSurfaceSegments(line, 5.8, .095, .045, false);
const mid = line[Math.floor(line.length / 2)];
const onRoad = api.roadSurfaceAtSegments(segs, mid.x, mid.z, ground);
ok(onRoad != null && onRoad >= ground(mid.x, mid.z) + .07, 'deck height on road');
ok(Math.abs(onRoad - (mid.bed + .14)) < .25, 'deck height matches bed+lift+crown');
ok(api.roadSurfaceAtSegments(segs, mid.x + 60, mid.z + 60, ground) === null,
  'off-road returns null');

console.log(`roads.test: ${n} checks passed`);
