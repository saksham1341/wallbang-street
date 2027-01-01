import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trade, quote } from '../src/engine/trade.mjs';
import { checkInvariants, transact, edit, totalCoins } from '../src/engine/state.mjs';
import { priceOf } from '../src/engine/curve.mjs';
import { liveMarket, NOW, U, near, code } from './helpers.mjs';

const buy = (coins, o = {}) => ({ accountId: 'u', target: 'stock', id: 'a', side: 'buy', coins: coins * U, ...o });
const sell = (fraction, o = {}) => ({ accountId: 'u', target: 'stock', id: 'a', side: 'sell', fraction, ...o });

test('a 1,000 buy: 990 to the pool, 10 to the reserve', () => {
  const m = liveMarket();
  const r = trade(m, buy(1000), NOW);
  assert.equal(m.accounts.get('u').cash, 9000 * U);
  assert.equal(m.stocks.get('a').R, 90_990 * U);
  assert.equal(m.reserve, 10 * U);
  assert.equal(r.fills.length, 1);
  near(r.fills[0].priceBefore, 100); near(r.fills[0].priceAfter, 100.99);
  checkInvariants(m);
});
test('buying then selling everything loses only the fees; no coins appear', () => {
  const m = liveMarket(), before = totalCoins(m);
  trade(m, buy(1000), NOW); trade(m, sell(1), NOW);
  const cash = m.accounts.get('u').cash / U;
  assert.ok(cash < 10_000 && cash > 9_979, cash);
  assert.equal(totalCoins(m), before);
  assert.equal([...m.legs.values()].filter((l) => l.accountId === 'u').length, 0);
});
test('buys of the same stock share one leg', () => {
  const m = liveMarket(); trade(m, buy(500), NOW); trade(m, buy(500), NOW);
  assert.equal([...m.legs.values()].filter((l) => l.accountId === 'u').length, 1);
});
test('one order moves a stock by at most 15%, and the error says how much would fit', () => {
  const m = liveMarket({ pool: 1000 }); // price 11
  assert.throws(() => trade(m, buy(2000), NOW), (e) => { code('move_limit')(e); near(e.max / U, 1650 / 0.99, 1); return true; });
});
test('one account holds at most 10% of a player, but 1,000 coins is always fine', () => {
  const m = liveMarket({ pool: 9_000 }); // price 19, 473 shares
  trade(m, buy(990), NOW);
  assert.throws(() => trade(m, buy(600), NOW), code('cap_shares'));
});
test('a price that moved over 2% since the quote stops the order', () => {
  const m = liveMarket({ accounts: ['u', 'v'] });
  const q = quote(m, buy(1000), NOW);
  assert.equal(m.accounts.get('u').cash, 10_000 * U, 'a quote changes nothing');
  trade(m, buy(2400, { accountId: 'v' }), NOW);
  assert.throws(() => trade(m, buy(1000, { expect: q.expect }), NOW), code('slippage'));
  trade(m, buy(1000, { expect: quote(m, buy(1000), NOW).expect }), NOW);
});
test('bad amounts, no cash, wrong phase, frozen, nothing held', () => {
  const m = liveMarket(), untouched = () => assert.equal(m.accounts.get('u').cash, 10_000 * U);
  for (const coins of [1, 0, -5, NaN, 1.5, undefined]) { assert.throws(() => trade(m, { ...buy(1), coins }, NOW), code('too_small')); untouched(); }
  for (const f of [0, -1, 1.01, NaN]) assert.throws(() => trade(m, sell(f), NOW), (e) => ['too_small', 'gone'].includes(e.code));
  assert.throws(() => trade(m, buy(10_001), NOW), code('cash'));
  assert.throws(() => trade(m, sell(1), NOW), code('gone'));
  assert.throws(() => trade(m, buy(10, { id: 'nope' }), NOW), code('gone'));
  transact(m, () => { edit(m, 'accounts', 'u').frozen = true; });
  assert.throws(() => trade(m, buy(10), NOW), code('frozen'));
  m.phase = 'closed'; assert.throws(() => trade(m, buy(10), NOW), code('phase'));
  untouched();
});

test('someone holding most of a player can sell it all in one order, however far the price falls', () => {
  const m = liveMarket({ accounts: ['u'] }); for (let i = 0; i < 3; i++) trade(m, { accountId: 'u', target: 'stock', id: 'a', side: 'buy', coins: 1000 * U, clientId: `b${i}` }, NOW); const whale = m.legs.get('whale|a|').n, before = priceOf(m, m.stocks.get('a'));
  trade(m, { accountId: 'whale', target: 'stock', id: 'a', side: 'sell', fraction: 1, clientId: 's' }, NOW); assert.ok(!m.legs.has('whale|a|')); assert.ok(whale > 0 && priceOf(m, m.stocks.get('a')) < before * 0.85); checkInvariants(m);
});
