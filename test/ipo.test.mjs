import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPledge, closeIpo, openTrading, listStocks, closeListings } from '../src/engine/ipo.mjs';
import { newMarket, addStock, addTeam, addAccount, transact, checkInvariants, edit } from '../src/engine/state.mjs';
import { price, sellQuote } from '../src/engine/curve.mjs';
import { season } from '../src/engine/params.mjs';
import { U, near, code, liveMarket, NOW } from './helpers.mjs';

const T0 = season.ipoStart + 36e5, HOUR = 36e5;
function ipoMarket(stocks, users, teams = {}, more = {}) { // without the players' own coins, to keep the sums simple
  const m = newMarket({ season: 2027, params: { leastDepth: 300, coinsPerDepth: 180, ownCoins: 0, ...more } });
  transact(m, () => {
    stocks.forEach((id) => addStock(m, { id, name: id }));
    Object.entries(teams).forEach(([id, members]) => addTeam(m, { id, name: id, members }));
    for (let i = 0; i < users; i++) addAccount(m, { id: `u${i}`, name: `u${i}`, createdAt: T0 });
  });
  return m;
}
const pledge = (m, u, id, coins, now = T0, target = 'stock') => setPledge(m, { accountId: `u${u}`, target, id, coins: coins * U }, now);
const open = (m, id) => price(m.stocks.get(id).R, m.k, 10);
const leg = (m, id) => m.legs.get(id);

test('depth follows the coins invested; everyone pays the same average, and it lists above that', () => {
  const m = ipoMarket(['a', 'b'], 72);
  for (let i = 0; i < 36; i++) { pledge(m, i, 'a', 2500); pledge(m, i + 36, 'b', 2500); }
  closeIpo(m, season.ipoEnd);
  near(m.k, 1000); near(open(m, 'a'), 100); near(m.stocks.get('a').openPrice, 100);
  const each = (1000 * Math.log(10)) / 36; near(leg(m, 'u0|a|').n / U, each, 0.01); near(leg(m, 'u35|a|').n / U, each, 0.01); near(m.stocks.get('a').issuePrice, 2500 / each, 0.01); // 39.09, lists at 100
  assert.equal(m.phase, 'closed'); assert.equal(m.pledges.size, 0);
  checkInvariants(m);
  openTrading(m); assert.equal(m.phase, 'live');
});
test('a small launch uses the minimum depth; an ignored player opens at 10', () => {
  const m = ipoMarket(['a', 'b'], 4);
  for (let i = 0; i < 4; i++) pledge(m, i, 'a', 2500);
  closeIpo(m, season.ipoEnd);
  assert.equal(m.k, 300); near(open(m, 'a'), 10 + 10_000 / 300); assert.equal(open(m, 'b'), 10);
  checkInvariants(m);
});
test('the order of pledging changes nothing', () => {
  const run = (order) => { const m = ipoMarket(['a', 'b'], 5); order.forEach((i) => pledge(m, i, i % 2 ? 'a' : 'b', 500 * (i + 1) > 2500 ? 2500 : 500 * (i + 1))); closeIpo(m, season.ipoEnd); return [open(m, 'a'), open(m, 'b'), ...[0, 1, 2, 3, 4].map((i) => leg(m, `u${i}|${i % 2 ? 'a' : 'b'}|`).n)]; };
  assert.deepEqual(run([0, 1, 2, 3, 4]), run([4, 2, 0, 3, 1]));
});
test('a team pledge splits across its players and becomes a team position', () => {
  const five = ['a', 'b', 'c', 'd', 'e'], m = ipoMarket(five, 1, { T: five });
  pledge(m, 0, 'T', 2500, T0, 'team');
  closeIpo(m, season.ipoEnd);
  for (const s of five) { assert.equal(m.stocks.get(s).R, 500 * U); assert.ok(leg(m, `u0|${s}|T`)); }
  checkInvariants(m);
});
test('a pledge sets the total: raise, lower, remove', () => {
  const m = ipoMarket(['a'], 1), cash = () => m.accounts.get('u0').cash / U;
  pledge(m, 0, 'a', 1000); assert.equal(cash(), 9000);
  pledge(m, 0, 'a', 400); assert.equal(cash(), 9600);
  pledge(m, 0, 'a', 0); assert.equal(cash(), 10_000); assert.equal(m.pledges.size, 0);
  assert.throws(() => pledge(m, 0, 'a', -5), code('too_small'));
  assert.throws(() => pledge(m, 0, 'zz', 5), code('gone'));
});
test('someone can put everything on one player', () => {
  const m = ipoMarket(['a'], 1); pledge(m, 0, 'a', 10_000); assert.equal(m.accounts.get('u0').cash, 0);
  assert.throws(() => pledge(m, 0, 'a', 10_001), code('cash')); closeIpo(m, season.ipoEnd); checkInvariants(m);
});
test('in the last 12 hours pledges only go up; after the end, nothing', () => {
  const m = ipoMarket(['a'], 1); pledge(m, 0, 'a', 1000);
  const late = season.ipoEnd - 12 * HOUR + 1;
  assert.throws(() => pledge(m, 0, 'a', 900, late), code('phase'));
  pledge(m, 0, 'a', 1100, late);
  assert.throws(() => pledge(m, 0, 'a', 1200, season.ipoEnd), code('phase'));
  assert.throws(() => pledge(m, 0, 'a', 1200, season.ipoStart - 1), code('phase'));
});
test('a later listing runs its own 24 hours with the season depth', () => {
  const m = liveMarket({ accounts: ['u'] });
  listStocks(m, [{ id: 'new', name: 'new', teamId: 'T' }], NOW + 24 * HOUR);
  const p = (coins, now) => setPledge(m, { accountId: 'u', target: 'stock', id: 'new', coins: coins * U }, now);
  p(2000, NOW); assert.throws(() => p(1000, NOW + 22 * HOUR + 1), code('phase'));
  assert.deepEqual(closeListings(m, NOW + 23 * HOUR), []);
  assert.deepEqual(closeListings(m, NOW + 24 * HOUR), ['new']);
  assert.equal(m.stocks.get('new').status, 'live'); near(open(m, 'new'), 12.5); near(leg(m, 'u|new|').n / U, 1000 * Math.log(12.5 / 10.5)); near(m.stocks.get('new').issuePrice, 2000 / (1000 * Math.log(12.5 / 10.5)), 0.01); // their own 500 went in first
  assert.equal(m.k, 1000);
  checkInvariants(m);
});

test('a team pledge keeps the five it was made for', () => {
  const five = ['a', 'b', 'c', 'd', 'e'], m = ipoMarket([...five, 'f'], 1, { T: five }); pledge(m, 0, 'T', 1000, T0, 'team');
  transact(m, () => { edit(m, 'teams', 'T').members = ['a', 'b', 'c', 'd', 'f']; });
  closeIpo(m); assert.equal(m.stocks.get('e').R, 200 * U); assert.equal(m.stocks.get('f').R, 0); checkInvariants(m);
});
test('a team whose players open at different times takes no team pledge', () => {
  const m = liveMarket(); listStocks(m, [{ id: 'x', name: 'x' }], NOW + HOUR * 24); listStocks(m, [{ id: 'y', name: 'y' }], NOW + HOUR * 30);
  transact(m, () => addTeam(m, { id: 'N', name: 'N', members: ['x', 'y'] }));
  assert.throws(() => setPledge(m, { accountId: 'u', target: 'team', id: 'N', coins: 100 * U }, NOW), code('phase'));
});
test('opening does not lift a freeze', () => {
  const m = ipoMarket(['a'], 1); transact(m, () => { edit(m, 'stocks', 'a').frozen = true; }); closeIpo(m); assert.equal(m.stocks.get('a').frozen, true);
});
test('unknown pledge targets and crumbs are refused', () => {
  const m = ipoMarket(['a'], 1); assert.throws(() => pledge(m, 0, 'a', 100, T0, 'stock2'), code('gone')); assert.throws(() => pledge(m, 0, 'a', 0.5), code('too_small'));
});
test('after a roster change, a team pledge is judged player by player', () => {
  const five = ['a', 'b', 'c', 'd', 'e'], m = ipoMarket([...five, 'f'], 1, { T: five });
  pledge(m, 0, 'T', 5000, T0, 'team'); pledge(m, 0, 'f', 2000);
  transact(m, () => { edit(m, 'teams', 'T').members = ['a', 'b', 'c', 'd', 'f']; });
  assert.throws(() => pledge(m, 0, 'T', 5100, season.ipoEnd - HOUR, 'team'), code('phase')); // e would lose its coins in the locked hours
});
test('a paused player takes no pledges, directly or through the team', () => {
  const m = ipoMarket(['a', 'b'], 1, { T: ['a', 'b'] }); transact(m, () => { edit(m, 'stocks', 'a').frozen = true; });
  assert.throws(() => pledge(m, 0, 'a', 100), code('frozen')); assert.throws(() => pledge(m, 0, 'T', 100, T0, 'team'), code('frozen'));
});

test('the listing gain grows with the hype, is nothing without it, and the pool can pay every holder', () => {
  const m = ipoMarket(['hot', 'warm', 'cold', 'none'], 12); for (let i = 0; i < 12; i++) { pledge(m, i, 'hot', 2500); pledge(m, i, 'warm', 300); } pledge(m, 0, 'cold', 20);
  const coins = [...m.accounts.values()].reduce((t, a) => t + a.cash, 0) + [...m.pledges.values()].reduce((t, p) => t + p.coins, 0); closeIpo(m, season.ipoEnd);
  const gain = (id) => m.stocks.get(id).openPrice / m.stocks.get(id).issuePrice - 1; assert.ok(gain('hot') > 1 && gain('hot') > gain('warm') && gain('warm') > gain('cold') && gain('cold') < 0.01); assert.equal(gain('none'), 0);
  const own = [0, 1].map((i) => leg(m, `u${i}|hot|`).n); assert.equal(own[0], own[1]); checkInvariants(m); openTrading(m);
  for (const s of m.stocks.values()) { const q = sellQuote(s.R, m.k, 10, s.longs); assert.ok(q.coins <= s.R && q.price >= 10 - 1e-6 && q.price < 10.01, s.id); }
  assert.equal([...m.accounts.values()].reduce((t, a) => t + a.cash, 0) + [...m.stocks.values()].reduce((t, s) => t + s.R, 0), coins);
});
test('the prices shown during the IPO are the ones it closes at', async () => {
  const { ipoPrices } = await import('../site/lib.js'), m = ipoMarket(['a', 'b'], 9); for (let i = 0; i < 9; i++) { pledge(m, i, 'a', 1700); pledge(m, i, 'b', 7); } closeIpo(m, season.ipoEnd);
  for (const [id, n] of [['a', 15300], ['b', 63]]) { const at = ipoPrices(n, { depth: m.k, rules: { floor: 10 } }), s = m.stocks.get(id); near(at.pay, s.issuePrice, 0.001); near(at.lists, s.openPrice, 0.001); }
  assert.deepEqual(ipoPrices(0, { depth: 150, rules: { floor: 10 } }), { pay: 10, lists: 10 });
});
test('the listing gain shown is what investors get for their own shares: nothing alone, more the smaller the part', async () => {
  const { ownGain, soldFor } = await import('../site/lib.js'), T = ['a', 'b', 'c', 'd', 'e'], m = ipoMarket([...T, 'solo'], 7, { T }), put = { u0: 2500, u6: 3000 };
  pledge(m, 0, 'T', 2500, T0, 'team'); for (let i = 1; i < 6; i++) pledge(m, i, 'a', 2000); pledge(m, 6, 'solo', 3000); closeIpo(m, season.ipoEnd); const at = { depth: m.k, rules: { floor: 10 } };
  const real = (who, ids) => ids.reduce((t, id) => { const s = m.stocks.get(id), l = leg(m, `${who}|${id}|T`) ?? leg(m, `${who}|${id}|`); return t + (l ? sellQuote(s.R, m.k, 10, l.n).coins / U : 0); }, 0);
  near(ownGain([[10500, 500], [500, 500], [500, 500], [500, 500], [500, 500]], at), real('u0', T) / put.u0 - 1, 0.001);
  near(ownGain([[10500, 2000]], at), real('u1', ['a']) / 2000 - 1, 0.001); near(ownGain([[3000, 3000]], at), 0, 1e-9); near(real('u6', ['solo']), 3000, 0.01);
  near(soldFor(10500, [500, 2000, 2000, 2000, 2000, 2000], at), real('u0', ['a']) + 5 * real('u1', ['a']), 0.01);
  const by = [1, 2, 5, 50].map((n) => ownGain([[10000, 10000 / n]], at)); assert.ok(by.every((x, i) => !i || x > by[i - 1])); assert.equal(ownGain([], at), 0); assert.equal(soldFor(0, [], at), 0);
});
