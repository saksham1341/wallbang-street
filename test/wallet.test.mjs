// The wallet history: every coin in and out since the IPO, and it always adds up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql, dump, restore } from '../src/store.mjs';
import { season as S } from '../src/engine/params.mjs';
import { rng } from './helpers.mjs';

const HOUR = 36e5, five = (t) => Array.from({ length: 5 }, (_, i) => ({ id: `${t}${i}`, name: `${t}-${i}` }));
const TEAMS = ['A', 'B', 'C'].map((t) => ({ team: t, region: 'EMEA', players: five(t.toLowerCase()) }));
function boot() {
  const clock = { t: S.ipoStart + HOUR }, sql = nodeSql(new DatabaseSync(':memory:')), make = () => new Service({ sql, now: () => clock.t }), s = make(); let n = 0; s.seed(TEAMS);
  const go = (who, side, target, id, x) => { try { return s.order(who, { target, id, side, clientId: `c${n++}`, ...(side === 'buy' || side === 'short' ? { coins: x } : { fraction: x }) }); } catch (e) { if (!e.code) throw e; return null; } };
  return { clock, sql, make, s, go, open() { clock.t = S.ipoEnd; s.tick(); clock.t = S.open; s.tick(); } };
}
const all = (s, id) => { const out = []; for (let part = null; ;) { const w = s.wallet(id, part); out.push(...w.lines); if (w.older == null) return out; part = w.older; } };
const adds = (s, ids) => { for (const id of ids) { const l = all(s, id); assert.ok(Math.abs(l.reduce((t, x) => t + x.coins, 0) - s.me(id).cash) < 0.01 * l.length + 0.01, id); assert.equal(l[0].left, s.me(id).cash); l.forEach((x, i) => i && assert.ok(Math.abs(l[i - 1].left - l[i - 1].coins - x.left) < 0.03)); } };

test('it starts with the starting coins and shows investing, raising and taking back', () => {
  const { s } = boot(); s.login({ id: 'u', name: 'u' }); s.pledge('u', { target: 'stock', id: 'a0', coins: 1000 }); s.pledge('u', { target: 'stock', id: 'a0', coins: 1500 }); s.pledge('u', { target: 'team', id: 'B', coins: 500 }); s.pledge('u', { target: 'stock', id: 'a0', coins: 0 });
  assert.deepEqual(s.wallet('u').lines.map((l) => [l.kind, l.id, l.coins, l.left]), [['back', 'a0', 1500, 9500], ['invest', 'B', -500, 8000], ['invest', 'a0', -500, 8500], ['invest', 'a0', -1000, 9000], ['start', undefined, 10000, 10000]]);
});
test('through trades, shorts, payouts, crashes, roster changes and the owner it always adds up, also after a restart, a rebuild and a restored backup', () => {
  const { s, go, clock, sql, make, open } = boot(), ids = Array.from({ length: 10 }, (_, i) => `${i}`), r = rng(9); for (const id of ids) { s.login({ id, name: `u${id}` }); s.pledge(id, { target: 'stock', id: `a${id % 5}`, coins: 2000 }); s.pledge(id, { target: 'team', id: 'C', coins: 1000 }); } open();
  const stats = (won, good) => (p, i) => ({ id: p.id, role: 'duelist', maps: 2, rounds: 40, kills: good ? 50 : 8 + i, deaths: good ? 15 : 40, acs: good ? 340 : 90, kd: good ? 3.3 : 0.2, won });
  for (let i = 0; i < 700; i++) { clock.t += 3 * 6e4; const team = r() < 0.2, side = ['buy', 'sell', 'short', 'cover'][Math.floor(r() * 4)]; go(ids[Math.floor(r() * 10)], side, team ? 'team' : 'stock', team ? 'C' : `${'ab'[Math.floor(r() * 2)]}${Math.floor(r() * 5)}`, side === 'buy' ? 20 + r() * 150 : side === 'short' ? 20 + r() * 80 : 0.1 + r() * 0.5); }
  s.setMatches([{ id: 'M1', at: clock.t - HOUR, teams: ['A', 'B'], over: true, score: [2, 0], players: [...TEAMS[0].players.map(stats(true, true)), ...TEAMS[1].players.map(stats(false, false))] }]);
  s.admin('add-swap', { team: 'C', out: 'c0', in: { id: 'b4', name: 'b-4' } }); for (let h = 0; h < 40; h++) { clock.t += HOUR; s.tick(); }
  for (let i = 0; i < 150; i++) { clock.t += 6e4; go('1', i % 2 ? 'sell' : 'buy', 'stock', 'a1', i % 2 ? 0.2 : 15); }
  adds(s, ids); const kinds = new Set(ids.flatMap((id) => all(s, id).map((l) => l.kind))); for (const k of ['start', 'invest', 'buy', 'sell', 'short', 'cover', 'match']) assert.ok(kinds.has(k), k); assert.ok(!kinds.has('correction'));
  assert.ok(s.wallet('1').older != null, 'more than one piece'); const was = ids.map((id) => all(s, id)); assert.deepEqual(ids.map((id) => all(make(), id)), was);
  s.admin('rebuild'); assert.deepEqual(ids.map((id) => all(s, id)), was);
  const other = nodeSql(new DatabaseSync(':memory:')); restore(other, dump(sql)); const copy = new Service({ sql: other, now: () => clock.t }); assert.deepEqual(ids.map((id) => all(copy, id)), was);
});
test('an order taken out by a fix leaves the history too', () => {
  const { s, go, open } = boot(); s.login({ id: 'u', name: 'u' }); s.pledge('u', { target: 'stock', id: 'a0', coins: 1000 }); open(); go('u', 'buy', 'stock', 'b0', 100); const seq = s.lastSeq; go('u', 'sell', 'stock', 'a0', 0.1); s.admin('fix', { void: [seq] });
  assert.deepEqual(s.wallet('u').lines.map((l) => l.kind), ['sell', 'invest', 'start']); adds(s, ['u']);
});
