import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql } from '../src/store.mjs';
import { scalars, TABLES, checkInvariants } from '../src/engine/state.mjs';
import { season as S } from '../src/engine/params.mjs';
import { U } from './helpers.mjs';

const HOUR = 36e5, five = (t) => Array.from({ length: 5 }, (_, i) => ({ id: `${t}${i}`, name: `${t}-${i}` }));
const TEAMS = [{ team: 'A', region: 'EMEA', players: five('a') }, { team: 'B', region: 'China', players: five('b') }];
function boot(db = new DatabaseSync(':memory:')) {
  const clock = { t: S.ipoStart + HOUR }, sql = nodeSql(db), sent = [];
  const make = () => new Service({ sql, now: () => clock.t, send: (m) => sent.push(m) });
  return { clock, sql, sent, make, db };
}
function opened(users = 30) {
  const b = boot(), s = b.make(); s.seed(TEAMS);
  for (let i = 0; i < users; i++) { s.login({ id: `${i}`, name: `user ${i}` }); for (const p of ['a0', 'a1', 'b0']) s.pledge(`${i}`, { target: 'stock', id: p, coins: 2000 }); s.pledge(`${i}`, { target: 'team', id: 'B', coins: 2000 }); }
  b.clock.t = S.ipoEnd; s.tick(); b.clock.t = S.open; s.tick();
  return { ...b, s };
}
const state = (s) => structuredClone({ ...scalars(s.m), ...Object.fromEntries(TABLES.map((t) => [t, [...s.m[t]].sort((a, b) => (a[0] < b[0] ? -1 : 1))])) });
const buy = (o = {}) => ({ target: 'stock', id: 'a0', side: 'buy', coins: 100, clientId: 'c1', ...o });

test('a restart brings back exactly the same market', () => {
  const { s, make } = opened();
  s.order('0', buy()); s.order('1', buy({ side: 'short', id: 'b1' })); s.order('2', buy({ target: 'team', id: 'A', clientId: 't' })); s.order('0', buy({ side: 'sell', fraction: 1, clientId: 'c2' }));
  const again = make(); assert.deepEqual(state(again), state(s)); checkInvariants(again.m);
  assert.deepEqual(again.me('2'), s.me('2')); assert.deepEqual(again.stock('a0'), s.stock('a0'));
});
test('the same order sent twice happens once, also after a restart', () => {
  const { s, make } = opened(), one = s.order('0', buy()), cash = s.me('0').cash;
  assert.deepEqual(s.order('0', buy()), one); assert.equal(s.me('0').cash, cash);
  assert.deepEqual(make().order('0', buy()), one);
  assert.throws(() => s.order('0', buy({ clientId: undefined })), (e) => e.code === 'bad_request');
});
test('phase changes missed while asleep happen once', () => {
  const b = boot(), s = b.make(); s.seed(TEAMS); s.login({ id: '0', name: 'x' }); s.pledge('0', { target: 'stock', id: 'a0', coins: 1000 });
  b.clock.t = S.open + 5 * HOUR; const late = b.make(); late.tick(); assert.equal(late.market().phase, 'live');
  const before = state(late); late.tick(); assert.deepEqual(state(late), before); checkInvariants(late.m);
});
test('a player order writes at most 8 rows, a team order at most 30', () => {
  const { s, sql } = opened(); const count = (fn) => { const w = sql.written; fn(); return sql.written - w; };
  const a = count(() => s.order('0', buy())), b = count(() => s.order('0', buy({ target: 'team', id: 'A', clientId: 'x' })));
  assert.ok(a > 0 && a <= 8, `${a}`); assert.ok(b > 5 && b <= 30, `${b}`);
});
test('if saving fails, the order did not happen', () => {
  const { s, sql } = opened(), before = state(s); sql.failNext = true;
  assert.throws(() => s.order('0', buy()), /disk/); assert.deepEqual(state(s), before);
  s.order('0', buy()); checkInvariants(s.m);
});
test('phases: before, during, between, live, over', () => {
  const b = boot(), s = b.make(); s.seed(TEAMS); s.login({ id: '0', name: 'x' });
  b.clock.t = S.ipoStart - 1; assert.equal(s.market().phase, 'soon');
  b.clock.t = S.ipoStart; assert.equal(s.market().phase, 'ipo'); assert.throws(() => s.order('0', buy()), (e) => e.code === 'phase');
  b.clock.t = S.ipoEnd; s.tick(); assert.equal(s.market().phase, 'closed');
  b.clock.t = S.checkpoints.at(-1).closesAt; s.tick(); s.tick(); assert.equal(s.market().phase, 'ended'); assert.throws(() => s.order('0', buy()), (e) => e.code === 'phase');
});
test('hourly prices, the 24 h change and value samples', () => {
  const { s, clock } = opened(); for (let h = 1; h <= 26; h++) { clock.t = S.open + h * HOUR; s.tick(); if (h === 10) s.order('0', buy({ coins: 500 })); }
  const a = s.market().stocks.find((x) => x.id === 'a0'); assert.ok(a.change24h > 0);
  assert.ok(s.stock('a0').points.length >= 26); assert.ok(s.team('A').points.at(-1)[1] > 100);
});
test('checkpoints close by themselves, keep their board, and the next starts from there', () => {
  const { s, clock, make } = opened(); s.order('0', buy());
  const k = S.checkpoints[0]; for (let t = k.closesAt - 73 * HOUR; t <= k.closesAt; t += HOUR) { clock.t = t; s.tick(); }
  const b = make().boards(); assert.equal(b.closed[0].id, 'kickoff'); assert.equal(b.closed[0].rows.length, 30); assert.equal(b.checkpoint.id, 'seoul');
  assert.equal(b.closed[0].rows.at(-1).name, 'user 0', 'paid a fee, so last');
});
test('what one person sees', () => {
  const { s } = opened(); s.order('0', buy({ target: 'team', id: 'A' })); s.order('0', buy({ side: 'short', id: 'b1', clientId: 'z' }));
  const me = s.me('0'); assert.ok(me.value > 9000 && me.cash < 10_000);
  const t = me.positions.find((p) => p.target === 'team' && p.id === 'A'); assert.equal(t.players.length, 5); assert.equal(t.side, 'long');
  const sh = me.positions.find((p) => p.side === 'short'); assert.ok(sh.closesAtPrice > s.market().stocks.find((x) => x.id === 'b1').price); assert.ok(sh.locked > 0);
  assert.equal(me.trades.length, 6); // five for the team
});
test('live prices go out for what changed, bundled', () => {
  const { s, sent } = opened(); s.flush(); sent.length = 0; s.order('0', buy()); s.flush(); s.flush();
  assert.equal(sent.length, 1); assert.deepEqual(Object.keys(sent[0].prices), ['a0']); assert.ok(sent[0].teams.A > 100);
});
test('investing stays quick however many others have invested', () => {
  const run = (users) => { const b = boot(), s = b.make(); s.seed(TEAMS); for (let i = 0; i < users; i++) { s.login({ id: `${i}`, name: `u${i}` }); for (const p of ['a0', 'a1', 'a2', 'b0']) s.pledge(`${i}`, { target: 'stock', id: p, coins: 1000 }); }
    let best = Infinity; for (let r = 0; r < 5; r++) { const t = performance.now(); for (let i = 0; i < 40; i++) s.pledge(`${i}`, { target: 'stock', id: 'b1', coins: 100 + r }); best = Math.min(best, performance.now() - t); } return best; };
  run(40); const few = run(50), many = run(800); assert.ok(many < few * 5 + 10, `${few.toFixed(1)} ms with 50 people, ${many.toFixed(1)} ms with 800`);
});
test('a refused investment leaves the list of investments as it was', () => {
  const b = boot(), s = b.make(); s.seed(TEAMS); s.login({ id: '0', name: 'x' }); for (const p of ['a0', 'a1', 'b0']) s.pledge('0', { target: 'stock', id: p, coins: 1000 });
  const was = s.me('0').pledges; for (const o of [{ id: 'a0', coins: 9000 }, { id: 'b2', coins: 9000 }]) assert.throws(() => s.pledge('0', { target: 'stock', ...o })); assert.deepEqual(s.me('0').pledges, was);
  s.pledge('0', { target: 'stock', id: 'a1', coins: 0 }); assert.deepEqual(s.me('0').pledges.map((p) => p.id), ['a0', 'b0']); assert.deepEqual(b.make().me('0').pledges, s.me('0').pledges);
});
test('the money in the market: what is invested during the IPO, what the players hold after it, live with the prices', () => {
  const b = boot(), s = b.make(); s.seed(TEAMS); assert.equal(s.market().money, 0);
  s.login({ id: '1', name: 'one' }); s.pledge('1', { target: 'stock', id: 'a0', coins: 1500 }); s.pledge('1', { target: 'team', id: 'B', coins: 1000 }); assert.equal(s.market().money, 2500);
  const o = opened(), was = o.s.market().money; assert.ok(was > 100_000, `${was}`);
  o.s.order('0', buy()); const now = o.s.market().money; assert.ok(now > was + 90 && now <= was + 100, `${now - was}`);
  o.s.flush(); assert.equal(o.sent.findLast((m) => m.type === 'prices').money, now);
});
