import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trade, liquidationPrice } from '../src/engine/trade.mjs';
import { checkInvariants, transact, edit, put } from '../src/engine/state.mjs';
import { coinsToMove } from '../src/engine/curve.mjs';
import { liveMarket, NOW, U, near, code, rng } from './helpers.mjs';

const order = (accountId, side, x, id = 'a') => ({ accountId, target: 'stock', id, side, ...(side === 'buy' || side === 'short' ? { coins: Math.round(x * U) } : { fraction: x }) });
const shorts = (m, who) => [...m.legs.values()].filter((l) => l.side === 'short' && (!who || l.accountId === who));
const rich = (m, ...ids) => transact(m, () => ids.forEach((id) => { edit(m, 'accounts', id).cash += 1e6 * U; m.minted += 1e6 * U; }));

test('shorting 50 shares: price 95.12, locks 9,754.12, liquidation near 146.34', () => {
  const m = liveMarket(); rich(m, 'u');
  const cash = m.accounts.get('u').cash;
  trade(m, order('u', 'short', 4877.05755 * 1.01), NOW);
  const [l] = shorts(m);
  near(l.n / U, 50, 0.01); near(l.locked / U, 9754.115, 0.01);
  near((cash - m.accounts.get('u').cash) / U, 4925.828, 0.01);
  near(m.stocks.get('a').R / U, 90_000 - 4877.058, 0.01);
  near(liquidationPrice(m, l), 146.343, 0.01);
  checkInvariants(m);
});
test('covering pays back what is left, and part covers part', () => {
  const m = liveMarket(); trade(m, order('u', 'short', 1000), NOW);
  trade(m, order('u', 'cover', 0.5), NOW); assert.equal(shorts(m).length, 1);
  trade(m, order('u', 'cover', 1), NOW); assert.equal(shorts(m).length, 0);
  const cash = m.accounts.get('u').cash / U; assert.ok(cash < 10_000 && cash > 9_979, cash);
  checkInvariants(m);
});
test('new shorts stop at the borrowing limit', () => {
  const m = liveMarket({ accounts: ['u', 'v'] }); rich(m, 'u', 'v');
  trade(m, order('u', 'short', 5_000), NOW);
  m.params.shortDepth = 1; m.params.shortLimit = 0.1; // 90 of 900 shares
  assert.throws(() => trade(m, order('v', 'short', 5_000), NOW), code('short_limit'));
});
test('a rally closes the short inside the same order, with no fee', () => {
  const m = liveMarket({ accounts: ['u', 'v'] }); m.params.capShares = 1; rich(m, 'v');
  trade(m, order('u', 'short', 1200), NOW);
  let r; for (let i = 0; i < 6 && shorts(m).length; i++) r = trade(m, order('v', 'buy', 13_000), NOW);
  assert.equal(shorts(m).length, 0);
  assert.equal(r.forced.length, 1); assert.equal(r.forced[0].reason, 'liquidated'); assert.equal(r.forced[0].fee, 0);
  checkInvariants(m);
  assert.throws(() => trade(m, order('u', 'cover', 1), NOW), code('gone'));
});
test('one liquidation can set off the next', () => {
  const m = liveMarket({ accounts: ['u', 'w', 'v'] }); m.params.capShares = 1; rich(m, 'u', 'w', 'v');
  m.params.shortDepth = 1; trade(m, order('u', 'short', 8000), NOW); trade(m, order('w', 'short', 7000), NOW);
  let most = 0; for (let i = 0; i < 8 && shorts(m).length; i++) most = Math.max(most, trade(m, order('v', 'buy', 12_000), NOW).forced.length);
  assert.equal(most, 2);
  checkInvariants(m);
});
test('holders selling recalls the newest shorts first, back to the limit', () => {
  const m = liveMarket({ accounts: ['u', 'w'] }); rich(m, 'u', 'w', 'whale');
  Object.assign(m.params, { shortDepth: 1, shortLimit: 0.2, recallLimit: 0.25 }); trade(m, order('u', 'short', 8000), NOW); trade(m, order('w', 'short', 4000), NOW);
  let forced = []; for (let i = 0; i < 8 && !forced.length; i++) forced = trade(m, order('whale', 'sell', 0.12), NOW).forced;
  assert.equal(forced[0].reason, 'recalled'); assert.equal(forced[0].accountId, 'w');
  const s = m.stocks.get('a'); assert.ok(s.shorts <= 0.25 * s.longs);
  checkInvariants(m);
});
test('a loss past the collateral is paid by the reserve, then minted', () => {
  const m = liveMarket({ accounts: ['u', 'v'] }); rich(m, 'v');
  trade(m, order('u', 'short', 1200), NOW);
  const minted = m.minted;
  transact(m, () => { const l = shorts(m)[0], e = edit(m, 'legs', l.id); const cut = Math.floor(e.locked * 0.7); e.locked -= cut; m.minted -= cut; m.reserve = 5 * U; m.minted += 5 * U; });
  const held = m.minted, reserve = m.reserve;
  trade(m, order('v', 'buy', 100), NOW);
  assert.equal(shorts(m).length, 0); assert.equal(m.reserve, 0); assert.ok(m.minted > held);
  assert.ok(minted > 0 && reserve > 0);
});
test('locked coins, not half of them, count toward the 25% cap', () => {
  const m = liveMarket(); trade(m, order('u', 'short', 1200), NOW); // locks about 2,376
  assert.throws(() => trade(m, order('u', 'short', 200), NOW), code('cap_value'));
});
test('orders under 1 coin a player, and an 11th open short in one player, are refused', () => {
  const m = liveMarket();
  for (const side of ['buy', 'short']) assert.throws(() => trade(m, order('u', side, 0.99), NOW), code('too_small'));
  for (let i = 0; i < 10; i++) trade(m, order('u', 'short', 5), NOW);
  assert.throws(() => trade(m, order('u', 'short', 5), NOW), code('short_limit'));
});
test('shorts together stay under a tenth of the depth, so a chain of closings is always covered', () => {
  const users = Array.from({ length: 30 }, (_, i) => `u${i}`), m = liveMarket({ pool: 400_000, accounts: [...users, 'v'] }); // price 410
  Object.assign(m.params, { capValue: 1, capShares: 1 }); rich(m, ...users, 'v'); const minted = m.minted;
  let refused = 0; for (const u of users) { try { trade(m, order(u, 'short', 5000), NOW); } catch (e) { code('short_limit')(e); refused++; } }
  assert.ok(refused > 0); assert.ok(m.stocks.get('a').shorts <= 100 * U);
  let most = 0; for (let i = 0; i < 8 && shorts(m).length; i++) most = Math.max(most, trade(m, order('v', 'buy', coinsToMove(m.stocks.get('a').R, m.k, 10, 0.145) / U), NOW).forced.length);
  assert.ok(most > 5, `${most} closed at once`); assert.equal(m.minted, minted); checkInvariants(m);
});
test('no direct long and short in the same player', () => {
  const m = liveMarket(); trade(m, order('u', 'buy', 100), NOW);
  assert.throws(() => trade(m, order('u', 'short', 100), NOW), code('opposite_side'));
});
test('20,000 random orders keep the books balanced', () => {
  const r = rng(7), ids = Array.from({ length: 20 }, (_, i) => `s${i}`), users = Array.from({ length: 40 }, (_, i) => `u${i}`);
  const m = liveMarket({ stocks: ids, accounts: users, pool: 20_000 });
  Object.assign(m.params, { capShares: 1, capValue: 1, shortLimit: 0.2, recallLimit: 0.25 }); // caps would keep it too calm
  let done = 0; const why = { liquidated: 0, recalled: 0 };
  for (let i = 0; i < 20_000; i++) {
    const mood = Math.floor(i / 500) % 3, hot = ids[Math.floor(i / 1500) % 20]; // each player in turn: shorted, bought up, dumped
    const side = r() < 0.6 ? ['short', 'buy', 'sell'][mood] : ['buy', 'sell', 'short', 'cover'][Math.floor(r() * 4)];
    const id = r() < 0.7 ? hot : ids[Math.floor(r() * 20)], big = side === 'buy' || side === 'short';
    const who = side === 'sell' && r() < 0.5 ? 'whale' : users[Math.floor(r() * 40)];
    try { for (const f of trade(m, order(who, side, big ? 1 + r() * 2500 : 0.1 + 0.4 * r(), id), NOW + i * 6e4).forced) why[f.reason]++; done++; } catch (e) { if (!e.code) throw e; }
    checkInvariants(m);
  }
  assert.ok(done > 4000 && why.liquidated > 5 && why.recalled > 5, `${done} done, ${JSON.stringify(why)}`);
});
