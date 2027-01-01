// What the market costs to run: Cloudflare's free plan counts rows read and written, and one slow answer holds up everyone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import * as store from '../src/store.mjs';
import { season as S } from '../src/engine/params.mjs';
const { nodeSql, dump, restorePage } = store, HOUR = 36e5, five = (t) => Array.from({ length: 5 }, (_, i) => ({ id: `${t}${i}`, name: `${t}${i}` })), TEAMS = ['A', 'B', 'C', 'D'].map((t) => ({ team: t, region: 'EMEA', players: five(t.toLowerCase()) }));
function boot(users = 30) {
  const inner = nodeSql(new DatabaseSync(':memory:')), n = { read: 0 }, sql = { exec: (q, ...p) => { const r = inner.exec(q, ...p); if (/^SELECT/.test(q)) n.read += r.length; return r; }, transaction: (f) => inner.transaction(f) };
  const clock = { t: S.ipoStart + HOUR }, make = () => new Service({ sql, now: () => clock.t }), s = make(); s.seed(TEAMS);
  for (let i = 0; i < users; i++) { s.login({ id: `${i}`, name: `u${i}` }); for (const p of ['a0', 'b0', 'c0']) s.pledge(`${i}`, { target: 'stock', id: p, coins: 1000 }); s.pledge(`${i}`, { target: 'team', id: 'D', coins: 1000 }); }
  const written = (fn) => { const w = inner.written; fn(); return inner.written - w; }, read = (fn) => { const r = n.read; fn(); return n.read - r; };
  return { s, make, clock, sql, written, read, open() { clock.t = S.ipoEnd; s.tick(); clock.t = S.open; s.tick(); return this; } };
}
let c = 0; const buy = (s, who, id, coins, more = {}) => s.order(who, { target: 'stock', id, side: 'buy', coins, clientId: `k${c++}`, ...more });

test('closing the IPO and starting up cost about two rows a person, however much they hold', () => {
  const b = boot(100); b.clock.t = S.ipoEnd; const w = b.written(() => b.s.tick()); assert.ok(w < 300, `${w} rows for 100 people with 8 positions each`);
  b.clock.t = S.open; b.s.tick(); const r = b.read(() => b.make()); assert.ok(r < 300, `${r} rows read to start`);
  assert.deepEqual(b.make().me('5').positions, b.s.me('5').positions); assert.equal(b.make().admin('verify').same, true);
});
test('a position closed or an investment taken back is gone after a restart too', () => {
  const b = boot(3); b.s.pledge('0', { target: 'stock', id: 'a0', coins: 0 }); assert.equal(b.make().me('0').pledges.length, 3);
  b.open(); for (const p of ['b0', 'c0']) for (const fraction of [0.5, 1]) b.s.order('0', { target: 'stock', id: p, side: 'sell', fraction, clientId: p + fraction }); b.s.order('0', { target: 'team', id: 'D', side: 'sell', fraction: 1, clientId: 'd' });
  assert.deepEqual(b.make().me('0').positions, []); assert.equal(b.make().admin('verify').same, true);
});
test('a chart reads each hour once, not again for every player or trade', () => {
  const b = boot(30).open(); for (let h = 1; h <= 24 * 20; h++) { b.clock.t = S.open + h * HOUR; b.s.tick(); }
  const first = b.read(() => b.s.stock('a0')); assert.ok(first < 24 * 3 + 6 * 11 + 10, `${first} rows`);
  const more = b.read(() => { for (const p of ['a0', 'b0', 'c0', 'd1', 'd2']) { buy(b.s, '1', 'a0', 5); b.s.stock(p); } b.s.team('D'); }); assert.ok(more < 20, `${more} rows`);
  const { points } = b.s.stock('a0'), days = points.filter(([t]) => t < b.clock.t - 14 * 24 * HOUR); assert.equal(days.length, 6, 'one a day before the last two weeks'); assert.ok(points.length > 24 * 3 + 6 * 11);
  b.clock.t += HOUR; b.s.tick(); assert.ok(b.s.stock('a0').points.some(([t]) => t === b.clock.t));
});
test('what changes nothing is not stored: the same investment again, dust', () => {
  const b = boot(2); assert.equal(b.written(() => b.s.pledge('0', { target: 'stock', id: 'a0', coins: 1000 })), 0); assert.equal(b.written(() => b.s.pledge('0', { target: 'team', id: 'D', coins: 1000 })), 0);
  b.open(); assert.throws(() => b.s.order('0', { target: 'stock', id: 'a0', side: 'sell', fraction: 1e-7, clientId: 'dust' }), { code: 'too_small' });
  b.s.order('0', { target: 'stock', id: 'd0', side: 'short', coins: 60, clientId: 's' }); assert.throws(() => b.s.order('0', { target: 'stock', id: 'd0', side: 'cover', fraction: 1e-7, clientId: 'dust2' }), { code: 'too_small' });
  b.s.order('0', { target: 'stock', id: 'a0', side: 'sell', fraction: 0.5, clientId: 'half' }); b.s.order('0', { target: 'stock', id: 'a0', side: 'sell', fraction: 1, clientId: 'rest' });
});
test('working everything out again writes the hourly boards only where they are still needed, and gives the same', () => {
  const b = boot(40).open(), hours = 24 * 25; for (let h = 1; h <= hours; h++) { b.clock.t = S.open + h * HOUR; b.s.tick(); if (h % 24 === 0) buy(b.s, `${h % 40}`, 'a1', 10); }
  const before = [b.s.market(), b.s.boards(), b.s.stock('a0'), b.s.me('3')], samples = () => b.sql.exec('SELECT count(*) c FROM samples')[0].c, kept = samples();
  const w = b.written(() => b.s.admin('rebuild')); assert.ok(w < hours * 2.6, `${w} rows for ${hours} hours`); assert.equal(samples(), kept); assert.deepEqual([b.s.market(), b.s.boards(), b.s.stock('a0'), b.s.me('3')], before);
  for (let h = hours + 1; b.s.closed.length === 0; h++) { b.clock.t = S.open + h * HOUR; b.s.tick(); if (h > 5000) throw new Error('no checkpoint'); }
  const boards = b.s.boards(); b.s.admin('rebuild'); assert.deepEqual(b.s.boards(), boards, 'a finished checkpoint keeps its three-day average');
});
test('a backup goes back in page by page, and nothing counts until the last page is there', () => {
  const b = boot(20).open(); buy(b.s, '1', 'a0', 50); const sql = nodeSql(new DatabaseSync(':memory:')), fresh = () => new Service({ sql, now: () => b.clock.t }); fresh();
  let after = 0, pages = 0; do { const page = dump(b.sql, after, 40); restorePage(sql, page, after === 0); if (page.next) assert.equal(fresh().m.accounts.size, 0); after = page.next; pages++; } while (after != null);
  assert.ok(pages > 2); assert.deepEqual(fresh().me('1'), b.s.me('1')); assert.equal(fresh().admin('verify').same, true); assert.throws(() => restorePage(sql, dump(b.sql, 0, 40), true), /not empty/);
});
test('the owner may be logged in while putting a backup back; a market in use is refused', () => {
  const b = boot(5), sql = nodeSql(new DatabaseSync(':memory:')), s = new Service({ sql, now: () => b.clock.t }); s.seed(TEAMS); s.login({ id: 'owner', name: 'owner' });
  restorePage(sql, { ...dump(b.sql), next: null }, true); assert.equal(new Service({ sql, now: () => b.clock.t }).m.accounts.size, 5);
  assert.throws(() => restorePage(sql, dump(b.sql), true), { code: 'bad_request' });
});
test('a log that cannot be replayed says so instead of trying forever', () => {
  const b = boot(2), d = dump(b.sql), sql = nodeSql(new DatabaseSync(':memory:')), pledge = d.events.find((e) => e[2] === 'pledged'); pledge[1] = S.open + HOUR;
  restorePage(sql, { ...d, next: null }, true); assert.throws(() => new Service({ sql, now: () => b.clock.t }), { code: 'phase' });
});
test('one account cannot use up the writes: 120 at once, then one a minute, also after a restart, and less when the day runs out', async () => {
  const { Limiter } = await import('../src/limiter.mjs'), kept = {}; let l = new Limiter(null, (v) => { Object.assign(kept, { v: structuredClone(v) }); }), t = 1e12; const go = (n, tight) => { let k = 0; for (let i = 0; i < n; i++) if (l.take('x', t, tight)) k++; return k; };
  assert.equal(go(200), 120); t += 60_000; assert.equal(go(5), 1); assert.ok(l.take('y', t)); l = new Limiter(kept.v, () => {}); assert.ok(go(200) <= 31, 'a restart does not hand out a new burst');
  l = new Limiter(null, () => {}); assert.equal(go(50, true), 15); t += 864e5; assert.equal(go(500), 120);
});
test('data kept in an older shape is worked out again from the log', () => {
  const b = boot(3); b.sql.exec("DELETE FROM recs WHERE tbl = 'held'"); b.sql.exec("DELETE FROM meta WHERE k = 'format'"); const s = b.make(); assert.equal(s.me('1').pledges.length, 4); assert.equal(s.admin('verify').same, true);
});
