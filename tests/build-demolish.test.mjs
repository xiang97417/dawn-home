// 1.9.4 建造預覽 + 拆除 regression: pure helpers extracted from game.js,
// plus static audit that preview/demolish UI + sync wiring exists.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const src = readFileSync(new URL('../game.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const start = src.indexOf('// __PURE_BUILD_START__');
const end = src.indexOf('// __PURE_BUILD_END__');
assert(start > 0 && end > start, 'pure build markers found');
const { cleanBuildIds, buildIdFor, newBuildId, demolishRefund, canDemolishPiece } =
  new Function(src.slice(start, end) +
    ';return {cleanBuildIds,buildIdFor,newBuildId,demolishRefund,canDemolishPiece};')();

let n = 0;
const check = (name, cond) => { assert(cond, name); n++; console.log('ok -', name); };

// ids: deterministic legacy id, stable across clients, negatives encoded
check('legacy id deterministic', buildIdFor('wall', 1.5, -3, 0) === buildIdFor('wall', 1.5, -3, 0));
check('legacy id encodes negatives', buildIdFor('wall', 1.5, -3, 0) === 'b_wall_150_m300_0');
check('different pieces differ', buildIdFor('wall', 1.5, 3, 0) !== buildIdFor('floor', 1.5, 3, 0));
check('new ids unique + valid', newBuildId() !== newBuildId() &&
  /^[A-Za-z0-9_-]{4,48}$/.test(newBuildId()));

// tombstone cleaning
check('cleanBuildIds dedupes + drops junk',
  JSON.stringify(cleanBuildIds(['b_a_1', 'b_a_1', 'bad id!', '', 42, 'b_b_2'])) ===
  JSON.stringify(['b_a_1', 'b_b_2']));
check('cleanBuildIds caps at 500', cleanBuildIds(Array.from({ length: 900 }, (_, i) => 'b_' + i)).length === 500);
check('cleanBuildIds non-array', cleanBuildIds(null).length === 0);

// refund: half rounded up, never zero
check('refund bed wood4 hide1 -> wood2 hide1',
  JSON.stringify(demolishRefund({ wood: 4, hide: 1 })) === JSON.stringify({ wood: 2, hide: 1 }));
check('refund shower wood4 iron2 -> 2/1',
  JSON.stringify(demolishRefund({ wood: 4, iron: 2 })) === JSON.stringify({ wood: 2, iron: 1 }));
check('refund lamp 1/1 -> 1/1', JSON.stringify(demolishRefund({ wood: 1, stone: 1 })) ===
  JSON.stringify({ wood: 1, stone: 1 }));

// ownership rule
check('own piece demolishable', canDemolishPiece('云卿', '云卿'));
check('shared/legacy piece demolishable', canDemolishPiece('', '云卿') && canDemolishPiece(null, '云卿'));
check('partner piece protected', !canDemolishPiece('莛芸', '云卿'));

// static wiring audit
for (const [name, needle] of [
  ['footprint outline maker', 'function makeFootprintMark'],
  ['ghost carries footprint mark', 'ghost.userData.mark=mark'],
  ['snap grid 1.5m', 'Math.round((player.position.x+fwd.x*4.6)/1.5)*1.5'],
  ['preview hint shows distance+cost+rotate', '格線吸附'],
  ['preview invalid reason', 'hintBad'],
  ['confirm place label', '確認放置'],
  ['demolish toggle in build bar', 'id="demolishBtn"'],
  ['demolish aim assist', 'function updateDemolishAim'],
  ['demolish confirm panel flow', 'function requestDemolish'],
  ['demolish refund applied', 'demolishRefund(BUILD_DEFS[piece.type].cost)'],
  ['demolish net send', "netSend({type:'demolish'"],
  ['demolish net receive', "m.type==='demolish'"],
  ['tombstone blocks resurrection', 'tombstoned: never resurrect'],
  ['save carries demolishedBuilds', 'demolishedBuilds:cleanBuildIds(S.demolishedBuilds)'],
  ['merge filters tombstoned', 'filter(x=>!tomb.has(x.id))'],
  ['tap-to-demolish raycast', 'rc.intersectObjects(placed.map(p=>p.group),true)'],
  ['X key toggles demolish', "k==='x'&&S.buildMode"],
]) check(name, src.includes(needle));
check('placeHint element', html.includes('id="placeHint"'));
check('demolishConfirm element', html.includes('id="demolishConfirm"'));
check('placeHint styled + bad state', css.includes('#placeHint.bad'));

console.log(`build-demolish: ${n} checks passed`);
