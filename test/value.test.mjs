import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trade } from '../src/engine/trade.mjs';
import { accountValue, sampleValues, board } from '../src/engine/value.mjs';
import { transact, edit } from '../src/engine/state.mjs';
import { liveMarket, NOW, U, near } from './helpers.mjs';

const o = (side, x, id = 'a') => ({ accountId: 'u', target: 'stock', id, side, coins: x * U });

test('neither buying nor shorting raises your own value', () => {
  for (const pool of [2_000, 14_000, 90_000]) for (const side of ['buy', 'short']) {
    const m = liveMarket({ pool }); let v = accountValue(m, 'u');
    for (let i = 0; i < 3; i++) { try { trade(m, o(side, 300), NOW); } catch (e) { if (!e.code) throw e; } const w = accountValue(m, 'u'); assert.ok(w <= v, `${side} ${pool}: ${w - v}`); v = w; }
  }
});
test('direct and team shares of one player are valued as one block', () => {
  const m = liveMarket({ stocks: ['a', 'b'], teams: { T: ['a', 'b'] } });
  trade(m, o('buy', 1000), NOW); trade(m, { ...o('buy', 2000, 'T'), target: 'team' }, NOW);
  near(accountValue(m, 'u') / U, 10_000 - 30, 0.01);
});
test('buying after a crash gains nothing', () => {
  const m = liveMarket(); m.k = 463; transact(m, () => { const cut = edit(m, 'stocks', 'a').R - 60 * 463 * U; m.stocks.get('a').R -= cut; m.minted -= cut; });
  const v = accountValue(m, 'u'); trade(m, o('buy', 1700), NOW); assert.ok(accountValue(m, 'u') <= v);
});
const S = (o) => new Map(Object.entries(o));
test('boards use the average of the samples', () => {
  const hours = Array.from({ length: 72 }, (_, i) => S({ u: i === 71 ? 20_000 : 10_000, v: 10_100 }));
  const b = board(hours, {});
  assert.deepEqual(b.map((x) => [x.accountId, x.rank]), [['u', 1], ['v', 2]]); near(b[0].value, 10_000 + 10_000 / 72);
});
test('checkpoints rank by gain, count newcomers from their starting coins, leave out excluded accounts, and share ties', () => {
  const now = [S({ a: 200, b: 110, c: 220, new: 150, x: 999 })];
  const b = board(now, { baseline: S({ a: 100, b: 100, c: 110, x: 1 }), exclude: new Set(['x']), start: 100 });
  assert.deepEqual(b.map((r) => [r.accountId, r.gain, r.rank]), [['a', 1, 1], ['c', 1, 1], ['new', 0.5, 3], ['b', 0.10000000000000009, 4]]);
  assert.ok(board(now, {}).some((r) => r.accountId === 'new'));
});
test('hours before an account existed count as its starting coins', () => {
  const hours = Array.from({ length: 72 }, (_, i) => S(i === 71 ? { old: 11_000, late: 30_000 } : { old: 11_000 }));
  const b = board(hours, { start: 10_000 }); assert.equal(b[0].accountId, 'old'); near(b[1].value, 10_000 + 20_000 / 72);
});
test('a sample has every account', () => { const m = liveMarket(); assert.deepEqual([...sampleValues(m).keys()].sort(), ['u', 'whale']); });
