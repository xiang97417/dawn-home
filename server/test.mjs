// Two-client co-op simulation against the standalone server (ephemeral port).
import { createApp } from './server.mjs';

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { server, shutdown } = createApp();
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
  await post('HOME417', { from: 'playerA1', name: '云卿', type: 'state', x: 10, y: 1, z: -5, rot: 1.2, speed: 4, veh: 'moto' });
  const st = await b.waitFor((m) => m.type === 'state' && m.from === 'playerA1');
  check('B receives A position+vehicle', !!st && st.x === 10 && st.veh === 'moto');
  check('A does not receive own state', !a.msgs.some((m) => m.type === 'state' && m.from === 'playerA1'));
  await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'action', text: '莛芸 釣到魚了 🎣' });
  check('A receives B action', !!(await a.waitFor((m) => m.type === 'action' && m.text.includes('釣到魚'))));
  r = await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'build', piece: 'roof', x: 1, z: 2, rot: 0, text: '莛芸 蓋了屋頂' });
  const bd = await a.waitFor((m) => m.type === 'build' && m.piece === 'roof');
  check('A receives B build placement', !!bd && r.json.builds === 3);
  r = await post('HOME417', { from: 'playerB2', name: '莛芸', type: 'build', piece: 'roof', x: 1, z: 2, rot: 0 });
  check('duplicate build deduped', r.json.builds === 3);

  // validation
  check('bad room code rejected', (await post('x!', { from: 'playerA1', type: 'hello' })).status === 400);
  check('bad type rejected', (await post('HOME417', { from: 'playerA1', type: 'hack' })).status === 400);
  check('bad state rejected', (await post('HOME417', { from: 'playerA1', type: 'state', x: 'NaN-ish' })).status === 400);
  const big = await fetch(`${base}/api/room/HOME417/state`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'playerA1', type: 'action', text: 'x'.repeat(20_000) }) });
  check('oversize body 413', big.status === 413);
  const clamped = await post('HOME417', { from: 'playerA1', name: '云卿', type: 'state', x: 9999, y: 0, z: 0, rot: 0, speed: 999 });
  const st2 = await b.waitFor((m) => m.type === 'state' && m.x === 130);
  check('out-of-range state clamped', clamped.status === 200 && !!st2 && st2.speed === 45);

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
