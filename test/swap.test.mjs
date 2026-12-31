import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffRosters, observe, startSwap, runSlice, dueSwaps, cancelSwap } from '../src/engine/swap.mjs';
import { closeListings, setPledge } from '../src/engine/ipo.mjs';
import { trade } from '../src/engine/trade.mjs';
import { indexLevel, rebase } from '../src/engine/basket.mjs';
import { transact, edit, checkInvariants } from '../src/engine/state.mjs';
import { liveMarket, NOW, U, near } from './helpers.mjs';

const HOUR = 36e5, five = ['a', 'b', 'c', 'd', 'e'], P = (...ids) => ids.map((id) => ({ id, name: id }));
function mk(users = ['u', 'v']) {
  const m = liveMarket({ stocks: [...five, 'f', 'x'], teams: { T: five, V: ['x'] }, accounts: users });
  transact(m, () => { rebase(m, 'T', five); rebase(m, 'V', ['x']); for (const [t, ids] of [['T', five], ['V', ['x']]]) for (const s of ids) edit(m, 'stocks', s).teamId = t; });
  return m;
}
const T = (accountId, side, x) => ({ accountId, target: 'team', id: 'T', side, ...(side === 'buy' || side === 'short' ? { coins: x * U } : { fraction: x }) });
const src = (o = {}) => Object.entries({ T: five, V: ['x'], ...o }).map(([team, ids]) => ({ team, region: 'EMEA', players: P(...ids) }));
const run = (m, id, upto = Infinity) => { let n = 0; for (const t of [...m.swaps.get(id).slices]) { if (n++ >= upto) break; runSlice(m, id, t); checkInvariants(m); } };
const outShares = (m, side = 'long') => [...m.legs.values()].filter((l) => l.stockId === 'e' && l.teamId === 'T' && l.side === side).length;
const swapIn = (m, inId, now = NOW) => startSwap(m, { teamId: 'T', outId: 'e', inPlayer: { id: inId, name: inId } }, now, () => 0.5);

test('differences: swaps are pairs, a leaver without a replacement stays, arrivals fill empty places only', () => {
  const m = mk();
  assert.deepEqual(diffRosters(m, src()), { swaps: [], joins: [], teams: [] });
  assert.deepEqual(diffRosters(m, src({ T: ['a', 'b', 'c', 'd', 'n'] })).swaps, [{ teamId: 'T', outId: 'e', inPlayer: { id: 'n', name: 'n' } }]);
  assert.deepEqual(diffRosters(m, src({ T: ['a', 'b', 'c', 'd'] })), { swaps: [], joins: [], teams: [] });
  assert.deepEqual(diffRosters(m, src({ T: [...five, 'n'] })).joins, []);
  assert.deepEqual(diffRosters(m, src({ V: ['x', 'n'] })).joins, [{ teamId: 'V', player: { id: 'n', name: 'n' } }]);
  assert.deepEqual(diffRosters(m, [...src(), { team: 'New', region: 'China', players: P('q', 'r') }]).teams.map((t) => t.team), ['New']);
  assert.deepEqual(diffRosters(m, src({ T: [] })).swaps, []); assert.deepEqual(diffRosters(m, []).swaps, []);
});
test('a change must hold for 6 hours; a revert forgets it', () => {
  let r = observe({}, ['k'], NOW, 6 * HOUR); assert.deepEqual(r.ready, []);
  r = observe(r.pending, ['k'], NOW + 6 * HOUR - 6e4, 6 * HOUR); assert.deepEqual(r.ready, []);
  assert.deepEqual(observe(r.pending, ['k'], NOW + 6 * HOUR, 6 * HOUR).ready, ['k']);
  r = observe(r.pending, [], NOW + 6 * HOUR, 6 * HOUR); assert.deepEqual(observe(r.pending, ['k'], NOW + 7 * HOUR, 6 * HOUR).ready, []);
});
test('swap for a listed player: matching slices, holders keep their proportions, the index does not jump', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); trade(m, T('v', 'buy', 1000), NOW);
  const id = swapIn(m, 'f'); const w = m.swaps.get(id);
  assert.equal(w.slices.length, m.params.swapSlices); assert.ok(w.slices.every((t) => t > NOW && t <= NOW + 24 * HOUR));
  run(m, id, 3); assert.deepEqual(m.teams.get('T').members, five); assert.equal(outShares(m), 2);
  trade(m, T('v', 'buy', 500), NOW + HOUR); // buys the leaver too, sold by the remaining slices
  const before = indexLevel(m, 'T'); for (const t of w.slices.slice(3)) runSlice(m, id, t);
  assert.equal(outShares(m), 0); assert.deepEqual(m.teams.get('T').members, ['a', 'b', 'c', 'd', 'f']); assert.ok(!m.swaps.has(id));
  near(indexLevel(m, 'T'), before, 1.5); assert.equal(m.stocks.get('e').teamId, null); assert.equal(m.stocks.get('f').teamId, 'T');
  near(m.legs.get('u|f|T').n / m.legs.get('v|f|T').n, 2000 / 1500, 0.05); checkInvariants(m);
});
test('swap for a new player: their own IPO, and holders get the pledgers\' price', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW);
  const id = swapIn(m, 'new'); assert.equal(m.stocks.get('new').status, 'ipo'); assert.equal(m.stocks.get('new').closesAt, NOW + 24 * HOUR);
  setPledge(m, { accountId: 'v', target: 'stock', id: 'new', coins: 1000 * U }, NOW + HOUR);
  run(m, id, 5); checkInvariants(m); assert.deepEqual(m.teams.get('T').members, five);
  assert.deepEqual(closeListings(m, NOW + 24 * HOUR), ['new']); checkInvariants(m); // sells what is left first
  assert.equal(outShares(m), 0); assert.ok(m.teams.get('T').members.includes('new')); assert.ok(!m.swaps.has(id));
  const u = m.legs.get('u|new|T'), v = m.legs.get('v|new|'); near(u.cost / u.n, v.cost / v.n, 1e-4);
});
test('a revert stops the rest and keeps what was done', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); const id = swapIn(m, 'f'); run(m, id, 3); cancelSwap(m, id);
  assert.ok(!m.swaps.has(id)); assert.ok(m.legs.has('u|e|T') && m.legs.has('u|f|T')); assert.deepEqual(m.teams.get('T').members, five); checkInvariants(m);
  trade(m, T('u', 'sell', 1), NOW + HOUR); assert.ok(![...m.legs.values()].some((l) => l.accountId === 'u')); checkInvariants(m);
});
test('a revert during a new player\'s IPO still delivers the coins already moved', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); const id = swapIn(m, 'new'); run(m, id, 3); cancelSwap(m, id); checkInvariants(m);
  closeListings(m, NOW + 24 * HOUR); assert.ok(m.legs.has('u|new|T') && m.legs.has('u|e|T')); assert.ok(!m.swaps.has(id)); assert.deepEqual(m.teams.get('T').members, five); checkInvariants(m);
});
test('team shorts move over too, or come back as cash when there is no room', () => {
  for (const room of [true, false]) {
    const m = mk(); trade(m, T('u', 'short', 1000), NOW); const cash = m.accounts.get('u').cash, id = swapIn(m, 'f');
    if (!room) m.params.shortLimit = 0;
    run(m, id); assert.equal(outShares(m, 'short'), 0);
    const f = [...m.legs.values()].filter((l) => l.stockId === 'f' && l.side === 'short'); assert.equal(f.length, room ? 1 : 0);
    if (!room) near((m.accounts.get('u').cash - cash) / U, 198, 5); else near(m.accounts.get('u').cash / U, cash / U, 5);
    checkInvariants(m);
  }
});
test('a move between two listed teams is one stock and a swap on each side', () => {
  const m = mk(), d = diffRosters(m, src({ T: ['a', 'b', 'c', 'd', 'x'], V: ['e'] })); assert.equal(d.swaps.length, 2);
  const ids = d.swaps.map((s) => startSwap(m, s, NOW, Math.random)); assert.equal(m.stocks.size, 7);
  for (const id of ids) run(m, id); assert.ok(m.teams.get('T').members.includes('x')); assert.deepEqual(m.teams.get('V').members, ['e']);
  assert.equal(m.stocks.get('x').teamId, 'T'); assert.equal(m.stocks.get('e').teamId, 'V'); checkInvariants(m);
});
test('due swaps are found by time, and an empty index swaps cleanly', () => {
  const m = mk(), id = swapIn(m, 'f'), [t] = m.swaps.get(id).slices; assert.deepEqual(dueSwaps(m, t - 1), []); assert.deepEqual(dueSwaps(m, t), [id]);
  run(m, id); assert.ok(m.teams.get('T').members.includes('f'));
});
test('stopping and restarting a swap into the same IPO loses nobody\'s coins', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); const one = swapIn(m, 'new'); run(m, one, 3); cancelSwap(m, one);
  const two = swapIn(m, 'new', NOW + HOUR); run(m, two, 2); checkInvariants(m); closeListings(m, NOW + 24 * HOUR); checkInvariants(m);
  assert.ok(m.legs.has('u|new|T')); assert.equal(outShares(m), 0); assert.equal(m.pledges.size, 0); assert.ok(m.teams.get('T').members.includes('new'));
});
