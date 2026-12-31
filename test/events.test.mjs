import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql } from '../src/store.mjs';
import { ln1p, expm1 } from '../src/engine/math.mjs';
import { scalars, TABLES, checkInvariants } from '../src/engine/state.mjs';
import { season as S } from '../src/engine/params.mjs';
import { rng } from './helpers.mjs';

const HOUR = 36e5, real = JSON.parse(fs.readFileSync(new URL('./fixtures/rosters-2026-12-31.json', import.meta.url))).teams, copy = () => structuredClone(real), team = (l, t) => l.find((x) => x.team === t);
const state = (s) => structuredClone({ ...scalars(s.m), ...Object.fromEntries(TABLES.map((t) => [t, [...s.m[t]].sort((a, b) => (a[0] < b[0] ? -1 : 1))])) });
function played({ hours = 40, seed = 3 } = {}) {
  const r = rng(seed), clock = { t: S.ipoStart - HOUR }, sql = nodeSql(new DatabaseSync(':memory:')), s = new Service({ sql, now: () => clock.t });
  s.setRosters(copy()); clock.t = S.ipoStart + HOUR; const ids = real.flatMap((t) => t.players.map((p) => p.id)).slice(0, 40), users = Array.from({ length: 25 }, (_, i) => `${i}`);
  for (const u of users) { s.login({ id: u, name: `u${u}` }); for (let i = 0; i < 4; i++) try { s.pledge(u, { target: 'stock', id: ids[Math.floor(r() * 40)], coins: 1500 }); } catch (e) { if (!e.code) throw e; } s.pledge(u, { target: 'team', id: 'T1', coins: 1000 }); }
  clock.t = S.ipoEnd; s.tick(); clock.t = S.open; s.tick();
  const l = copy(); team(l, 'T1').players[4] = { id: 'Newbie', name: 'Newbie' }; let n = 0;
  for (let h = 0; h < hours; h++) { clock.t += HOUR; s.setRosters(h > 1 ? l : copy()); s.tick();
    for (let i = 0; i < 8; i++) { const side = ['buy', 'buy', 'sell', 'short', 'cover'][Math.floor(r() * 5)], t = r() < 0.3; try { s.order(users[Math.floor(r() * 25)], { target: t ? 'team' : 'stock', id: t ? 'T1' : ids[Math.floor(r() * 40)], side, coins: 20 + Math.floor(r() * 400), fraction: r() < 0.5 ? 1 : 0.5, clientId: `c${n++}` }); } catch (e) { if (!e.code) throw e; } } }
  return { s, sql, clock, l };
}
test('our own ln and exp match the real ones and use only exact arithmetic', () => {
  const r = rng(5); for (let i = 0; i < 50_000; i++) { const x = (r() < 0.5 ? 1 : 20) * r() * 10 ** -(r() * 9), y = -Math.min(0.999, x); for (const v of [x, y]) { assert.ok(Math.abs(ln1p(v) - Math.log1p(v)) <= 1e-15 * 4 * Math.abs(Math.log1p(v)), `ln1p ${v}`); assert.ok(Math.abs(expm1(v) - Math.expm1(v)) <= 1e-15 * 8 * Math.abs(Math.expm1(v)), `expm1 ${v}`); } }
  assert.ok(!/Math\.(log|exp|pow)|[\w)] ?\*\* ?[\w(]/.test(['curve', 'trade', 'math', 'swap', 'ipo', 'basket', 'value'].map((f) => fs.readFileSync(new URL(`../src/engine/${f}.mjs`, import.meta.url), 'utf8')).join('')));
});
test('replaying the log gives exactly the market that is running, boards and charts included', () => {
  const { s } = played(), was = state(s), boards = s.boards(), chart = s.stock('stax').points;
  assert.deepEqual(s.admin('verify', {}), { ok: true, same: true, events: s.lastSeq }); assert.deepEqual(state(s), was);
  s.admin('rebuild', {}); assert.deepEqual(state(s), was); assert.deepEqual(s.boards(), boards); assert.deepEqual(s.stock('stax').points, chart); checkInvariants(s.m);
});
test('everything that happened is in the log, in order, with who and why', () => {
  const { s } = played(), all = s.events({}).events, types = new Set(all.map((e) => e.type));
  for (const t of ['season-started', 'players-listed', 'joined', 'pledged', 'ipo-closed', 'trading-opened', 'order', 'hour-passed', 'roster-change-seen', 'swap-started', 'swap-sliced', 'listings-opened']) assert.ok(types.has(t), t);
  assert.deepEqual(all.map((e) => e.seq), all.map((_, i) => i + 1));
  const mine = s.events({ about: 'Newbie' }).events; assert.ok(mine.length && mine.every((e) => JSON.stringify(e).includes('Newbie'))); assert.ok(s.events({ type: 'order', by: '3' }).events.every((e) => e.by === '3'));
});
test('a wrong transfer: preview says who changes, the fix undoes it, later trades stand, the log keeps the mistake', () => {
  const { s, clock } = played(), started = s.events({ type: 'swap-started' }).events[0]; assert.ok(s.market().teams.find((t) => t.id === 'T1').players.includes('Newbie'));
  const before = state(s), p = s.admin('preview-fix', { void: [started.seq] }); assert.deepEqual(state(s), before); assert.ok(p.accounts.length > 0 && Array.isArray(p.dropped));
  const orders = s.events({ type: 'order' }).events.length; s.admin('fix', { void: [started.seq], note: 'wiki vandalism' }, 'admin'); checkInvariants(s.m);
  const t1 = s.market().teams.find((t) => t.id === 'T1').players; assert.ok(t1.includes('TenZ') && !t1.includes('Newbie'));
  assert.ok(![...s.m.legs.values()].some((l) => l.stockId === 'Newbie')); assert.equal(s.events({ type: 'order' }).events.length, orders); assert.ok(s.events({ type: 'swap-started' }).events[0].voided);
  assert.equal(s.events({ type: 'corrected' }).events[0].by, 'admin'); assert.equal(s.admin('verify', {}).same, true);
  clock.t += HOUR; s.setRosters(copy()); s.tick(); s.login({ id: 'late', name: 'late' }); s.order('late', { target: 'team', id: 'T1', side: 'buy', coins: 10, clientId: 'after' }); assert.equal(s.admin('verify', {}).same, true);
});
test('a failed save leaves no event behind', () => {
  const { s, sql } = played({ hours: 2 }), n = s.lastSeq; sql.failNext = true; assert.throws(() => s.order('1', { target: 'team', id: 'T1', side: 'buy', coins: 10, clientId: 'x' }), /disk/);
  assert.equal(s.lastSeq, n); assert.equal(s.events({}).events.at(-1).seq, n);
});
test('a rule change is an event too, and replays with the rule of its time', () => {
  const { s, clock } = played({ hours: 3 }); s.admin('set-rule', { key: 'fee', value: 0.02 }); clock.t += 1000; s.order('1', { target: 'team', id: 'T1', side: 'buy', coins: 100, clientId: 'f' });
  assert.equal(s.market().rules.fee, 0.02); assert.equal(s.admin('verify', {}).same, true); assert.throws(() => s.admin('set-rule', { key: 'startCash', value: 5 }), (e) => e.code === 'bad_request');
});
