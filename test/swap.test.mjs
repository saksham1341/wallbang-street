import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffRosters, observe, startSwap, runSlice, dueSwaps, cancelSwap } from '../src/engine/swap.mjs';
import { closeListings, setPledge } from '../src/engine/ipo.mjs';
import { trade } from '../src/engine/trade.mjs';
import { price } from '../src/engine/curve.mjs';
import { accountValue } from '../src/engine/value.mjs';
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
// the engine can still spread a change over several steps; these tests use eight, so that what happens halfway is covered too
const steps = (now = NOW) => ({ slices: Array.from({ length: 8 }, (_, i) => now + 1 + i * 3 * HOUR) });
const swapIn = (m, inId, now = NOW) => startSwap(m, { teamId: 'T', outId: 'e', inPlayer: { id: inId, name: inId } }, now, steps(now));

test('differences: whoever can be paired is a swap; the rest join or leave', () => {
  const m = mk(), none = { swaps: [], joins: [], leaves: [], teams: [] }, n = (id) => ({ id, name: id });
  assert.deepEqual(diffRosters(m, src()), none);
  assert.deepEqual(diffRosters(m, src({ T: ['a', 'b', 'c', 'd', 'n'] })), { ...none, swaps: [{ teamId: 'T', outId: 'e', inPlayer: n('n') }] });
  assert.deepEqual(diffRosters(m, src({ T: ['a', 'b', 'c', 'd'] })), { ...none, leaves: [{ teamId: 'T', outId: 'e' }] });
  assert.deepEqual(diffRosters(m, src({ T: [...five, 'n', 'q'] })), { ...none, joins: [{ teamId: 'T', inPlayer: n('n'), of: 7 }, { teamId: 'T', inPlayer: n('q'), of: 7 }] });
  assert.deepEqual(diffRosters(m, src({ T: ['a', 'b', 'n'] })), { ...none, swaps: [{ teamId: 'T', outId: 'c', inPlayer: n('n') }], leaves: [{ teamId: 'T', outId: 'd' }, { teamId: 'T', outId: 'e' }] });
  assert.deepEqual(diffRosters(m, [...src(), { team: 'New', region: 'China', players: P('q', 'r') }]).teams.map((t) => t.team), ['New']);
  assert.deepEqual(diffRosters(m, src({ T: [] })), none); assert.deepEqual(diffRosters(m, []), none);
});
test('a change under way stays the same change when the source lists the others in another order', () => {
  const m = mk(), names = (d) => [d.swaps.map((x) => x.outId + x.inPlayer.id), d.joins.map((x) => x.inPlayer.id)];
  for (const x of diffRosters(m, src({ T: ['a', 'b', 'c', 'd', 'f', 'q'] })).swaps) startSwap(m, x, NOW, steps());
  assert.deepEqual(names(diffRosters(m, src({ T: ['q', 'f', 'a', 'b', 'c', 'd'] }))), [['ef'], ['q']]);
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
  const ids = d.swaps.map((s) => startSwap(m, s, NOW, steps())); assert.equal(m.stocks.size, 7);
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
const held = (m, a, side = 'long') => Object.fromEntries([...m.legs.values()].filter((l) => l.accountId === a && l.teamId === 'T' && l.side === side).map((l) => [l.stockId, side === 'long' ? l.n * price(m.stocks.get(l.stockId).R, m.k, m.params.floor) / U : l.locked / 2 / U]));
const worth = (m, a) => accountValue(m, a) / U, join = (m, id, of = 6, now = NOW) => startSwap(m, { teamId: 'T', inPlayer: { id, name: id }, of }, now, steps(now)), leave = (m, outId) => startSwap(m, { teamId: 'T', outId }, NOW, steps());
test('a sixth player joins: an equal part of each of the five is sold for them, and nobody loses coins over it', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); trade(m, T('v', 'buy', 1000), NOW); const was = [worth(m, 'u'), worth(m, 'v')], shares = m.legs.get('u|a|T').n, other = JSON.stringify(m.stocks.get('x')), level = indexLevel(m, 'T'); run(m, join(m, 'f'));
  assert.deepEqual(m.teams.get('T').members, [...five, 'f']); assert.equal(m.stocks.get('f').teamId, 'T'); near(m.legs.get('u|a|T').n / shares, 5 / 6, 0.001); assert.equal(JSON.stringify(m.stocks.get('x')), other);
  near(m.legs.get('u|f|T').n / m.legs.get('v|f|T').n, m.legs.get('u|a|T').n / m.legs.get('v|a|T').n, 0.02);
  const h = held(m, 'u'), all = Object.values(h).reduce((a, b) => a + b); assert.equal(Object.keys(h).length, 6); for (const v of Object.values(h)) assert.ok(v / all > 0.1 && v / all < 0.24, `${v / all}`);
  near(worth(m, 'u') / was[0], 1, 0.05); near(worth(m, 'v') / was[1], 1, 0.05); near(indexLevel(m, 'T') / level, 1, 0.05);
});
test('a new player joins through their own IPO, at the price everyone there pays', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); const id = join(m, 'new'); setPledge(m, { accountId: 'v', target: 'stock', id: 'new', coins: 1000 * U }, NOW + HOUR);
  run(m, id); assert.deepEqual(m.teams.get('T').members, five); closeListings(m, NOW + 24 * HOUR); checkInvariants(m);
  assert.deepEqual(m.teams.get('T').members, [...five, 'new']); const a = m.legs.get('u|new|T'), b = m.legs.get('v|new|'); near(a.cost / a.n, b.cost / b.n, 1e-4); assert.equal(m.swaps.size, 0); assert.equal(m.pledges.size, 0);
});
test('a join called off during the newcomer’s IPO does not put them in the index', () => {
  const m = mk(); transact(m, () => rebase(m, 'T', ['a', 'b'])); trade(m, T('u', 'buy', 500), NOW); const id = join(m, 'new', 3); run(m, id, 3); cancelSwap(m, id); closeListings(m, NOW + 24 * HOUR); checkInvariants(m);
  assert.deepEqual(m.teams.get('T').members, ['a', 'b']); assert.ok(m.legs.has('u|new|T'));
});
test('a player leaves without a replacement: the index sells them and spreads the coins over the others', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); const was = worth(m, 'u'), cash = m.accounts.get('u').cash, before = held(m, 'u'); run(m, leave(m, 'e'));
  assert.deepEqual(m.teams.get('T').members, ['a', 'b', 'c', 'd']); assert.equal(m.stocks.get('e').teamId, null); assert.equal(outShares(m), 0); assert.equal(m.accounts.get('u').cash, cash);
  const now = held(m, 'u'), rise = ['a', 'b', 'c', 'd'].map((s) => now[s] - before[s]); for (const r of rise) near(r / rise[0], 1, 0.02); assert.ok(rise[0] > 0); near(worth(m, 'u') / was, 1, 0.05);
});
test('shorts of a team follow too: part of each into a newcomer, a leaver’s over the others', () => {
  const m = mk(); trade(m, T('u', 'short', 1000), NOW); let was = worth(m, 'u'); run(m, join(m, 'f')); const s = held(m, 'u', 'short'); assert.equal(Object.keys(s).length, 6); near(s.a, 198 * 5 / 6, 8); near(s.f, 198 * 5 / 6, 30); near(worth(m, 'u') / was, 1, 0.02);
  was = worth(m, 'u'); run(m, leave(m, 'e')); assert.deepEqual(Object.keys(held(m, 'u', 'short')).sort(), ['a', 'b', 'c', 'd', 'f']); assert.equal(outShares(m, 'short'), 0); near(worth(m, 'u') / was, 1, 0.02);
});
test('several changes of one team at once end at the source’s lineup, whatever order their slices run in', () => {
  for (const to of [['a', 'n'], ['a', 'b', 'c', 'f', 'n', 'q', 'r'], ['n'], ['x', 'a', 'b', 'c', 'd', 'e']]) for (const seed of [1, 2, 3]) {
    let r = seed; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, m = mk(), d = diffRosters(m, src({ T: to, V: ['x'] })); trade(m, T('u', 'buy', 1500), NOW); trade(m, T('v', 'short', 300), NOW);
    for (const x of [...d.swaps, ...d.joins, ...d.leaves]) startSwap(m, x, NOW, { slices: Array.from({ length: 8 }, () => NOW + 1 + Math.floor(rnd() * 24 * HOUR)).sort((a, b) => a - b) });
    for (let i = 0; i < 200; i++) { const t = NOW + (i * 24.2 * HOUR) / 199; closeListings(m, t); for (const id of dueSwaps(m, t)) { runSlice(m, id, t); checkInvariants(m); } }
    assert.deepEqual([...m.teams.get('T').members].sort(), [...to].sort()); assert.equal(m.swaps.size, 0); assert.deepEqual(Object.keys(held(m, 'u')).sort(), [...to].sort());
  }
});
test('a team that nobody invested in changes without moving any price', () => {
  const m = mk(), R = () => [...m.stocks.values()].map((s) => s.R).join(), was = R(); run(m, join(m, 'f')); run(m, leave(m, 'a')); assert.equal(R(), was); assert.deepEqual(m.teams.get('T').members, ['b', 'c', 'd', 'e', 'f']);
});
test('coins put into the team after the last slice, while the newcomer’s IPO still runs, leave the leaver too', () => {
  const m = mk(), id = swapIn(m, 'new'); trade(m, T('u', 'buy', 1000), NOW); run(m, id); trade(m, T('v', 'buy', 500), NOW + 13 * HOUR); assert.equal(outShares(m), 1);
  closeListings(m, NOW + 24 * HOUR); checkInvariants(m); assert.equal(outShares(m), 0); assert.ok(m.legs.has('v|new|T'));
});
/** Start what the source asks for, with slices at `rnd`; only changes that are not under way. */
const go = (m, source, rnd = () => 0.5) => { const d = diffRosters(m, source), on = (x) => [...m.swaps.values()].some((w) => w.status === 'running' && w.teamId === x.teamId && w.outId === (x.outId ?? null) && w.inId === (x.inPlayer?.id ?? null)); return [...d.swaps, ...d.joins, ...d.leaves].filter((x) => !on(x)).map((x) => startSwap(m, x, NOW, { slices: Array.from({ length: 8 }, () => NOW + 1 + Math.floor(rnd() * 24 * HOUR)).sort((a, b) => a - b) })); };
test('a change taken back halfway is another change, the other way round: a swap, a join and a leave', () => {
  for (const [to, moved] of [[['a', 'b', 'c', 'd', 'f'], ['e', 'f']], [[...five, 'f'], ['f']], [['a', 'b', 'c', 'd'], ['e']]]) {
    const m = mk(); trade(m, T('u', 'buy', 2000), NOW); trade(m, T('v', 'buy', 700), NOW); const was = held(m, 'u'), all = worth(m, 'u'), [id] = go(m, src({ T: to })); run(m, id, 3);
    const e3 = held(m, 'u'); assert.ok(moved.some((s) => Math.abs((e3[s] || 0) - (was[s] || 0)) > 20)); cancelSwap(m, id); assert.deepEqual(held(m, 'u'), e3, 'what was done stands');
    const ids = go(m, src()); assert.equal(ids.length, 1, 'one change back'); assert.equal(go(m, src()).length, 0, 'the same change while it runs'); run(m, ids[0]);
    const now = held(m, 'u'); assert.deepEqual(Object.keys(now).sort(), five); for (const s of five) near(now[s] / was[s], 1, 0.03); near(worth(m, 'u') / all, 1, 0.03); assert.deepEqual(m.teams.get('T').members, five); assert.equal(go(m, src()).length, 0, 'and then nothing is left to do');
  }
});
test('a change taken back during the newcomer’s IPO goes back once they trade', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); const [id] = go(m, src({ T: ['a', 'b', 'c', 'd', 'new'] })); run(m, id, 3); cancelSwap(m, id); assert.equal(go(m, src()).length, 0);
  closeListings(m, NOW + 24 * HOUR); const [back] = go(m, src()); run(m, back); assert.deepEqual(Object.keys(held(m, 'u')).sort(), five); assert.equal(m.stocks.get('new').teamId, null); checkInvariants(m);
});
test('taken back, then true after all: the lineup ends right and an old way back is forgotten', () => {
  const m = mk(); trade(m, T('u', 'buy', 2000), NOW); let [id] = go(m, src({ T: ['a', 'b', 'c', 'd'] })); run(m, id, 3); cancelSwap(m, id); [id] = go(m, src({ T: ['a', 'b', 'c', 'd'] })); run(m, id);
  assert.deepEqual(Object.keys(held(m, 'u')).sort(), ['a', 'b', 'c', 'd']); [id] = go(m, src()); run(m, id); assert.deepEqual(m.teams.get('T').members, five); assert.equal(go(m, src()).length, 0);
});
