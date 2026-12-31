// A whole season in half a minute on a local `wrangler dev` (ADMIN_IDS=1), moved only by the market's own alarms: node scripts/rehearsal.mjs [port]
import fs from 'node:fs';
import assert from 'node:assert/strict';
const B = `http://localhost:${process.argv[2] || 8791}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), { teams } = JSON.parse(fs.readFileSync(new URL('../test/fixtures/rosters-2027-with-qualifiers.json', import.meta.url)));
const t0 = Date.now() + 3000, market = async () => (await fetch(`${B}/api/market?x=${Math.random()}`)).json();
const post = async (c, p, b) => { const r = await fetch(B + p, { method: 'POST', headers: { cookie: c, origin: B }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
const login = async (id) => (await fetch(`${B}/auth/dev?id=${id}&name=p${id}`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
const reach = async (phase, by) => { while (Date.now() < by + 3000) { if ((await market()).phase === phase) { console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${phase}`); return; } await sleep(200); } throw new Error(`never became ${phase}`); };
const ids = (await market()).checkpoints.map((c) => ({ id: c.id, name: c.name }));
const dates = { ipoStart: t0, ipoEnd: t0 + 7000, open: t0 + 10_000, checkpoints: ids.map((c, i) => ({ ...c, closesAt: t0 + 14_000 + i * 2500 })) };
await fetch(`${B}/api/dev/setup`, { method: 'POST', body: JSON.stringify({ phase: 'soon', crowd: 0, teams, dates }) });
const [boss, a, b] = await Promise.all([1, 2, 3].map(login)), T = 'T1', P = teams.find((t) => t.team === T).players[0].id;
assert.equal((await post(a, '/api/pledge', { target: 'team', id: T, coins: 100 }))[1].error, 'phase'); await reach('ipo', t0);
for (const [c, x] of [[a, 5000], [b, 4000]]) assert.equal((await post(c, '/api/pledge', { target: 'team', id: T, coins: x }))[0], 200);
assert.equal((await post(a, '/api/pledge', { target: 'team', id: T, coins: 10 }))[1].error, 'phase'); // the last hours: only up
await reach('closed', dates.ipoEnd); assert.equal((await post(a, '/api/order', { target: 'stock', id: P, side: 'buy', coins: 50, clientId: '0' }))[1].error, 'phase');
await reach('live', dates.open);
for (const [c, o] of [[a, { target: 'team', id: T, side: 'sell', fraction: 0.5 }], [b, { target: 'stock', id: teams[1].players[0].id, side: 'buy', coins: 300 }], [a, { target: 'team', id: teams[2].team, side: 'buy', coins: 300 }]]) { const r = await post(c, '/api/order', { ...o, clientId: String(Math.random()) }); assert.equal(r[0], 200, JSON.stringify(r)); }
await reach('ended', dates.checkpoints.at(-1).closesAt);
assert.equal((await post(a, '/api/order', { target: 'team', id: T, side: 'sell', fraction: 1, clientId: 'z' }))[1].error, 'phase');
const boards = await (await fetch(`${B}/api/boards?x=1`)).json(); assert.deepEqual(boards.closed.map((c) => c.id), ids.map((c) => c.id)); assert.equal((await post(boss, '/api/admin/verify', {}))[1].same, true);
console.log('season over, all', ids.length, 'boards closed, replay identical');
