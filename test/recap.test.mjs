import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql, dump, restore } from '../src/store.mjs';
import { season as S } from '../src/engine/params.mjs';
import { rng } from './helpers.mjs';

const HOUR = 36e5, five = (t) => Array.from({ length: 5 }, (_, i) => ({ id: `${t}${i}`, name: `${t}-${i}` }));
const TEAMS = ['A', 'B', 'C'].map((t) => ({ team: t, region: 'EMEA', players: five(t.toLowerCase()) }));
const K = S.checkpoints[0], M = S.checkpoints[1], weeks = (c) => Math.floor((c.closesAt - S.open) / (7 * 864e5));
const refused = (fn, c = 'gone') => assert.throws(fn, (e) => e.code === c);
function opened(users = 12) {
  const clock = { t: S.ipoStart + HOUR }, sql = nodeSql(new DatabaseSync(':memory:')), make = () => new Service({ sql, now: () => clock.t }), s = make();
  s.seed(TEAMS);
  for (let i = 0; i < users; i++) { s.login({ id: `${i}`, name: `user ${i}` }); for (const p of ['a0', 'a1', 'b0']) s.pledge(`${i}`, { target: 'stock', id: p, coins: 1500 }); s.pledge(`${i}`, { target: 'team', id: 'C', coins: 1500 }); }
  clock.t = S.ipoEnd; s.tick(); clock.t = S.open; s.tick();
  let n = 0; const go = (who, side, id, x, target = 'stock') => { try { return s.order(`${who}`, { target, id, side, clientId: `c${n++}`, ...(side === 'buy' || side === 'short' ? { coins: x } : { fraction: x }) }); } catch (e) { if (!e.code) throw e; return null; } };
  const close = (c, svc = s) => { for (let t = c.closesAt - 73 * HOUR; t <= c.closesAt; t += HOUR) { clock.t = t; svc.tick(); } };
  return { s, clock, sql, make, go, close };
}
const sum = (r) => r.picks.reduce((t, p) => t + p.profit, 0);

test('nobody can see who traded or what someone holds', () => {
  const { s, go } = opened(); go(3, 'buy', 'a0', 200); go(4, 'short', 'c0', 200); go(5, 'buy', 'A', 300, 'team');
  for (const x of [s.stock('a0'), s.stock('c0'), s.team('A')]) { assert.ok(x.trades.length); assert.doesNotMatch(JSON.stringify(x.trades), /user \d|"id"|avatar/); assert.equal(x.trades[0].who, null); }
  const p = s.profile('4'); assert.deepEqual(Object.keys(p).sort(), ['avatar', 'finishes', 'id', 'joined', 'name', 'rank', 'score']);
  assert.ok(s.me('4').positions.length && s.me('4').trades.length, 'you still see your own');
});
test('a recap’s picks add up to what the account gained, through buys, sells, shorts and teams', () => {
  const { s, go, close, clock } = opened(), r = rng(5), ids = ['a0', 'a1', 'b0', 'b1', 'b2'];
  for (let i = 0; i < 400; i++) { clock.t += 5 * 6e4; const team = r() < 0.2, side = ['buy', 'sell', 'short', 'cover'][Math.floor(r() * 4)]; go(Math.floor(r() * 12), side, team ? 'C' : ids[Math.floor(r() * 5)], side === 'short' ? 20 + r() * 60 : side === 'buy' ? 60 + r() * 200 : r(), team ? 'team' : 'stock'); }
  // sell and cover need a share, buys need coins: about half of these are refused, which is fine
  close(K); let shorts = 0;
  for (let i = 0; i < 12; i++) { const x = s.mine(`${i}`, 'kickoff'); assert.ok(Math.abs(sum(x) - (x.value - x.start)) < 0.1, `${i}: ${sum(x)} against ${x.value - x.start}`); shorts += x.picks.filter((p) => p.side === 'short').length; assert.equal(x.of, 12); assert.ok(x.rank >= 1); }
  assert.ok(shorts > 3);
});
test('picks add up when a roster change moves longs and shorts, and in a newcomer’s IPO', () => {
  const { s, go, close, clock } = opened(); go(1, 'buy', 'A', 500, 'team'); go(2, 'short', 'C', 400, 'team');
  s.admin('add-swap', { team: 'C', out: 'c0', in: { id: 'b4', name: 'b-4' } });
  for (let h = 1; h < 40; h++) { clock.t += HOUR; s.tick(); }
  s.setRosters([...TEAMS, { team: 'D', region: 'EMEA', players: five('d') }]); clock.t += 7 * HOUR; s.setRosters([...TEAMS, { team: 'D', region: 'EMEA', players: five('d') }]);
  s.pledge('3', { target: 'stock', id: 'd0', coins: 300 }); s.pledge('3', { target: 'stock', id: 'd0', coins: 200 }); clock.t += 25 * HOUR; s.tick(); assert.equal(s.market().stocks.find((x) => x.id === 'd0').status, 'live');
  close(K);
  for (const i of ['0', '1', '2', '3']) { const x = s.mine(i, 'kickoff'); assert.ok(Math.abs(sum(x) - (x.value - x.start)) < 0.1, `${i}: ${sum(x)} against ${x.value - x.start}`); }
  assert.ok(s.mine('3', 'kickoff').picks.some((p) => p.id === 'd0'));
});
test('the next recap starts where the last one ended, also after a restart, a rebuild and a restored backup', () => {
  const b = opened(); b.go(1, 'buy', 'a1', 300); b.close(K); b.go(1, 'sell', 'a1', 1); b.go(2, 'short', 'c0', 200);
  const again = b.make(); b.close(M, again);
  const first = again.mine('1', 'kickoff'), x = again.mine('1', 'seoul'); assert.ok(Math.abs(x.start - first.value - again.me('1').given + 10_000 + 500 * weeks(K)) < 0.02); assert.ok(Math.abs(sum(x) - (x.value - x.start)) < 0.1); assert.equal(x.trades, 1);
  assert.deepEqual(again.me('1').recaps, ['kickoff', 'seoul']);
  const all = () => ['0', '1', '2'].flatMap((i) => ['kickoff', 'seoul'].map((c) => again.mine(i, c))), was = structuredClone(all()), closed = structuredClone(again.boards().closed);
  again.admin('rebuild'); assert.deepEqual(all(), was); assert.deepEqual(again.boards().closed, closed);
  const other = nodeSql(new DatabaseSync(':memory:')); restore(other, dump(b.sql)); const copy = new Service({ sql: other, now: () => b.clock.t }); assert.deepEqual(copy.mine('1', 'seoul'), was[3]);
});
test('an order taken out by a fix leaves the recap, and so does one that depended on it', () => {
  const b = opened(), s = b.s; b.go(1, 'short', 'c0', 300); const seq = s.lastSeq; b.go(1, 'cover', 'c0', 1); b.close(K);
  assert.ok(s.mine('1', 'kickoff').picks.some((p) => p.side === 'short')); s.admin('fix', { void: [seq] });
  for (const svc of [s, b.make()]) { const x = svc.mine('1', 'kickoff'); assert.ok(!x.picks.some((p) => p.side === 'short')); assert.equal(x.trades, 0); assert.ok(!svc.me('1').trades.length); }
});
test('results: the crowd’s numbers, without saying who holds what', () => {
  const b = opened(); for (let i = 0; i < 6; i++) b.go(i, 'buy', 'b0', 200); b.go(7, 'sell', 'a0', 1); b.go(8, 'short', 'c0', 300); b.close(K);
  const { results: x } = b.s.boards().closed[0]; assert.equal(x.climb.id, 'b0'); assert.ok(x.climb.change > 0); assert.ok(x.drop.change < 0); assert.equal(x.shorted.id, 'c0'); assert.ok(x.held.holders >= 11); assert.equal(x.trades, 8); assert.equal(x.fans, 12);
});
test('a recap is private until its owner shares it, and again after they stop', () => {
  const b = opened(), s = b.s; b.go(1, 'buy', 'a1', 300); refused(() => s.mine('1', 'kickoff')); refused(() => s.share('1', { checkpoint: 'kickoff', on: true })); b.close(K);
  refused(() => s.recap('kickoff-1')); assert.equal(s.mine('1', 'kickoff').shared, false);
  s.share('1', { checkpoint: 'kickoff', on: true }); assert.equal(s.recap('kickoff-1').name, 'user 1'); assert.equal(s.mine('1', 'kickoff').shared, true);
  assert.doesNotMatch(JSON.stringify(s.recap('kickoff-1')), /held|shared|"value"|"start"/); refused(() => s.recap('kickoff-2'));
  assert.ok(b.make().recap('kickoff-1')); s.admin('rebuild'); assert.ok(s.recap('kickoff-1')); assert.equal(s.admin('verify').same, true);
  s.share('1', { checkpoint: 'kickoff', on: false }); refused(() => s.recap('kickoff-1'));
  for (const x of ['', 'kickoff', 'kickoff-', '-1', 'kickoff-__proto__', 'nope-1', undefined]) refused(() => s.recap(x));
});
test('someone who joined midway gets a recap from their first coins, with a rank', () => {
  const b = opened(); b.clock.t += HOUR; b.s.login({ id: '99', name: 'late' }); b.go(99, 'buy', 'a0', 100); b.close(K);
  const x = b.s.mine('99', 'kickoff'); assert.ok(x.rank >= 1 && x.rank <= x.of); assert.equal(x.start, 10_000 + 500 * weeks(K)); assert.ok(Math.abs(sum(x) - (x.value - x.start)) < 0.1);
  b.s.login({ id: '98', name: 'idle' }); refused(() => b.s.mine('98', 'kickoff'));
});
test('a trade does not show up in anyone’s public worth until the hour, and then only roughly', () => {
  const { s, go, clock } = opened(), seen = () => { clock.t += 3 * 6e4; return JSON.stringify([s.profile('3'), s.boards().season, s.boards().checkpoint]); };
  clock.t += 6e4; const before = seen(), own = s.me('3').value; assert.ok(go(3, 'buy', 'a0', 200)); assert.ok(s.me('3').value < own, 'you see your own at once'); assert.equal(seen(), before);
  s.login({ id: '77', name: 'new' }); assert.equal(s.profile('77').score, 0);
  clock.t = S.open + HOUR; s.tick(); clock.t += 3 * 6e4; const p = s.profile('3'), r = s.boards().season.find((x) => x.id === '3'); assert.equal(r.score, p.score); assert.notEqual(p.score, 0);
  for (const x of [p, ...s.boards().season, ...s.boards().checkpoint.rows]) { assert.equal(x.score, Math.round(x.score * 1000) / 1000); assert.ok(!('value' in x) && !('gain' in x)); }
});
test('someone who joins in the middle of a checkpoint trades without a special limit and can win it', () => {
  const { s, clock, go, close, make } = opened(); clock.t = K.closesAt - 200 * HOUR; s.tick(); s.login({ id: 'late', name: 'Late' });
  assert.ok(go('late', 'buy', 'a0', 900)); go('late', 'buy', 'a0', 900);
  for (let i = 0; i < 12; i++) go(i, 'buy', 'a0', 1500);
  clock.t += 2 * HOUR; s.tick(); const row = s.boards().checkpoint.rows.find((r) => r.id === 'late'); assert.ok(row?.rank >= 1, 'on the board at once');
  close(K); const r = s.closed[0]; assert.ok(r.rows.some((x) => x.id === 'late')); assert.ok(s.me('late').recaps.includes(K.id));
  assert.equal(s.admin('verify').same, true); assert.deepEqual(make().closed[0].rows, r.rows);
});

test('the season ending sells everything for everyone at the final price: whoever did nothing keeps all of it, without a fee', () => {
  const { s, go, clock } = opened(); go(1, 'short', 'c0', 300); go(2, 'buy', 'A', 300, 'team'); const last = S.checkpoints.at(-1).closesAt;
  clock.t = last - HOUR; s.tick(); const before = [...Array(12).keys()].map((i) => s.me(`${i}`).value), held = s.me('5').positions.reduce((t, p) => t + p.value, 0); assert.ok(held > 1000);
  clock.t = last; s.tick(); s.tick(); assert.equal(s.market().phase, 'ended');
  assert.deepEqual([...Array(12).keys()].map((i) => s.me(`${i}`).value), before); assert.ok(Math.abs(s.me('5').cash + held - before[5]) < 0.1);
  clock.t = last + 30 * 24 * HOUR; s.tick(); assert.deepEqual([...Array(12).keys()].map((i) => s.me(`${i}`).value), before); assert.ok(s.profile('5').rank >= 1); refused(() => s.order('5', { target: 'stock', id: 'a0', side: 'sell', fraction: 1, clientId: 'late' }), 'phase');
});
