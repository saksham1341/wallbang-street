// Players as companies: results pay holders, buy back shares or sell new ones; nobody trades in a match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { playMatch, matchOf } from '../src/engine/company.mjs';
import { trade } from '../src/engine/trade.mjs';
import { checkInvariants, transact, edit, addStock } from '../src/engine/state.mjs';
import { priceOf, sellQuote, lineOf } from '../src/engine/curve.mjs';
import { accountValue } from '../src/engine/value.mjs';
import { indexLevel, rebase } from '../src/engine/basket.mjs';
import { season as S } from '../src/engine/params.mjs';
import { Service } from '../src/service.mjs';
import { nodeSql } from '../src/store.mjs';
import { resultOf, roleOf } from '../src/form.mjs';
import { liveMarket, NOW, U, near, code, rng } from './helpers.mjs';

const five = ['a', 'b', 'c', 'd', 'e'], P = (m, id) => priceOf(m, m.stocks.get(id)), of = (r) => Object.fromEntries(Object.entries(r).map(([id, x]) => [id, x === 'win' ? { result: 'quiet', won: true } : { result: x, won: false }])), play = (m, r) => transact(m, () => playMatch(m, of(r))).result;
const order = (accountId, side, x, id = 'a', target = 'stock') => ({ accountId, target, id, side, ...(side === 'buy' || side === 'short' ? { coins: x * U } : { fraction: x }) });
const based = (m) => { transact(m, () => { for (const t of m.teams.keys()) { const ids = m.teams.get(t).members; edit(m, 'teams', t).basePrices = ids.map((x) => P(m, x)); } }); return m; };

test('popping off: a fifth of the price is paid on every share, and the price goes up a fifth; shares stay', () => {
  const m = liveMarket(), n = m.legs.get('whale|a|').n, cash = m.accounts.get('whale').cash, before = P(m, 'a'), r = play(m, { a: 'star' });
  near(P(m, 'a'), before * 1.2, 0.01); near(m.accounts.get('whale').cash - cash, 0.2 * before * n, U / 100); assert.equal(m.legs.get('whale|a|').n, n);
  assert.equal(r.fills[0].reason, 'buyback'); assert.equal(r.income.length, 1); checkInvariants(m);
});
test('each result moves the price by exactly its part and pays its part, at any price, with the win on top', () => {
  for (const pool of [20, 2000, 20000, 90000]) for (const [result, won, price, pays] of [['star', true, 0.3, 0.3], ['star', false, 0.2, 0.2], ['quiet', true, 0.15, 0.15], ['quiet', false, 0.05, 0.05], ['quiet', null, 0.05, 0.05], ['flop', true, 0, 0.1], ['flop', false, -0.1, 0], ['disaster', true, -0.2, 0.1], ['disaster', false, -0.3, 0], [null, true, 0.1, 0.1], [null, false, 0, 0]]) {
    const m = liveMarket({ pool }), b = P(m, 'a'), n = m.legs.get('whale|a|').n, c = m.accounts.get('whale').cash; transact(m, () => playMatch(m, { a: { result, won } })); checkInvariants(m);
    near(P(m, 'a') / b, 1 + price, 1e-4); near((m.accounts.get('whale').cash - c) / n / b, pays, 1e-4);
  }
});
test('a flop and a team win cancel out to the coin, whatever they are set to', () => {
  for (const x of [0.1, 0.07, 0.3]) { const m = liveMarket(); m.params = { ...m.params, earnWin: x, dropFlop: x }; const before = P(m, 'a'), r = transact(m, () => playMatch(m, { a: { result: 'flop', won: true } })).result; assert.equal(P(m, 'a'), before); assert.deepEqual(r.fills, []); }
});
test('everyone can still get out after any run of results, and no coin appears from nowhere', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const r = rng(seed), users = ['u', 'v', 'w', 'x'], m = based(liveMarket({ stocks: five, teams: { T: five }, pool: 4000, accounts: users }));
    transact(m, () => { m.k = 150; }); based(m);
    for (let i = 0; i < 150; i++) {
      const who = users[Math.floor(r() * 4)], team = r() < 0.4, side = ['buy', 'sell', 'short', 'cover'][Math.floor(r() * 4)];
      try { trade(m, order(who, side, side === 'buy' || side === 'short' ? 20 + r() * 300 : r(), team ? 'T' : five[Math.floor(r() * 5)], team ? 'team' : 'stock'), NOW); } catch (e) { if (!e.code) throw e; }
      if (i % 6 === 5) play(m, Object.fromEntries(five.map((x) => [x, ['star', 'win', 'quiet', 'flop', 'disaster'][Math.floor(r() * 5)]])));
      checkInvariants(m);
    }
    for (const s of m.stocks.values()) { const { k, F } = lineOf(m, s), net = s.longs - s.shorts; assert.ok(Number.isFinite(P(m, s.id)) && P(m, s.id) >= 0.009); if (net > 0) assert.ok(sellQuote(s.R, k, F, net).coins <= s.R, `seed ${seed}: ${s.id} can't pay everyone`); }
  }
});
test('a short gains from a crash and never pays or gets earnings', () => {
  const m = liveMarket(), v0 = accountValue(m, 'u'); trade(m, order('u', 'short', 500), NOW); const cash = m.accounts.get('u').cash;
  play(m, { a: 'win' }); assert.equal(m.accounts.get('u').cash, cash); assert.ok(accountValue(m, 'u') < v0);
  play(m, { a: 'disaster' }); assert.ok(accountValue(m, 'u') > v0 + 100); checkInvariants(m);
});
test('a team pays its holders for every player in it, and its index moves with them', () => {
  const m = based(liveMarket({ stocks: five, teams: { T: five } })); trade(m, order('u', 'buy', 1000, 'T', 'team'), NOW);
  const cash = m.accounts.get('u').cash, level = indexLevel(m, 'T'), was = five.map((x) => P(m, x)), n = five.map((x) => m.legs.get(`u|${x}|T`).n);
  const r = play(m, { a: 'star', b: 'win', c: 'quiet', d: 'flop', e: 'quiet' });
  near((m.accounts.get('u').cash - cash) / U, five.reduce((t, x, i) => t + [0.2, 0.15, 0.05, 0, 0.05][i] * was[i] * n[i], 0) / U, 0.01); assert.ok(r.income.filter(([a]) => a === 'u').every(([, , t]) => t === 'T'));
  assert.ok(Math.abs(indexLevel(m, 'T') - level) > 0.1); checkInvariants(m);
  trade(m, order('u', 'sell', 1, 'T', 'team'), NOW); assert.ok(!m.legs.has('u|a|T'));
});
test('shorting a whole team wins when it collapses and loses when it pops off', () => {
  for (const [result, sign] of [['disaster', 1], ['star', -1]]) {
    const m = based(liveMarket({ stocks: five, teams: { T: five } })), v = accountValue(m, 'u'); trade(m, order('u', 'short', 1000, 'T', 'team'), NOW);
    play(m, Object.fromEntries(five.map((x) => [x, result]))); assert.ok(sign * (accountValue(m, 'u') - v) > 50, `${result}: ${(accountValue(m, 'u') - v) / U}`); checkInvariants(m);
  }
});
test('a player nobody owns still moves, without coins', () => {
  const x = liveMarket(); transact(x, () => addStock(x, { id: 'b', name: 'b', status: 'live' }));
  const minted = x.minted; transact(x, () => playMatch(x, of({ b: 'star' }))); near(P(x, 'b'), 12); transact(x, () => playMatch(x, of({ b: 'disaster' }))); near(P(x, 'b'), 8.4); assert.equal(x.minted, minted);
});
test('during a match its players and both teams are locked, others are not, and never for longer than lockHours', () => {
  const m = based(liveMarket({ stocks: [...five, 'z'], teams: { T: five, Z: ['z'] } })); transact(m, () => { for (const x of five) edit(m, 'stocks', x).teamId = 'T'; edit(m, 'stocks', 'z').teamId = 'Z'; });
  trade(m, order('u', 'buy', 100), NOW); m.matches = { x1: { at: NOW + 1000, teams: ['T'] } };
  trade(m, order('u', 'buy', 100), NOW + 999);
  for (const o of [order('u', 'buy', 10), order('u', 'sell', 1), order('u', 'short', 10, 'b'), order('u', 'buy', 50, 'T', 'team')]) assert.throws(() => trade(m, o, NOW + 1000), code('locked'));
  trade(m, order('u', 'buy', 100, 'z'), NOW + 1000); trade(m, order('u', 'buy', 50, 'Z', 'team'), NOW + 1000);
  assert.equal(matchOf(m, 'a', NOW + 1000 + 12 * 36e5), null); trade(m, order('u', 'buy', 10), NOW + 1000 + 12 * 36e5);
});

test('results: role and stats, whether the team won or not', () => {
  assert.equal(roleOf(['Jett', 'Raze', 'Omen']), 'duelist'); assert.equal(roleOf(['KAY/O']), 'initiator'); assert.equal(roleOf(['Someone New']), 'any');
  const p = (kills, deaths, acs, won) => resultOf({ kills, deaths, acs, won, agents: ['Jett'] });
  assert.equal(p(50, 28, 280, true), 'star'); assert.equal(p(32, 30, 215, true), 'quiet'); assert.equal(p(36, 29, 240, true), 'quiet'); assert.equal(p(20, 38, 140, false), 'disaster'); assert.equal(p(20, 38, 140, true), 'disaster'); assert.equal(p(50, 30, 270, false), 'star'); assert.equal(p(0, 0, 0, false), 'disaster');
});

const TEAMS = ['A', 'B', 'C'].map((t) => ({ team: t, region: 'EMEA', players: [0, 1, 2, 3, 4].map((i) => ({ id: `${t.toLowerCase()}${i}`, name: `${t}-${i}` })) }));
function market(news = () => {}) {
  const clock = { t: S.ipoStart + 36e5 }, sql = nodeSql(new DatabaseSync(':memory:')), make = () => new Service({ sql, now: () => clock.t, news }), s = make(); s.seed(TEAMS);
  for (let i = 0; i < 12; i++) { s.login({ id: `${i}`, name: `user ${i}` }); s.pledge(`${i}`, { target: 'stock', id: `a${i % 5}`, coins: 3000 }); s.pledge(`${i}`, { target: 'team', id: 'B', coins: 2000 }); }
  clock.t = S.ipoEnd; s.tick(); clock.t = S.open; s.tick(); return { s, clock, make };
}
const stats = (won) => (p, i) => ({ id: p.id, name: p.name, kills: won ? 50 - i : 15, deaths: won ? 25 : 40, acs: won ? 290 : 120, agents: ['Sova'], won });
const match = (more = {}) => ({ id: 'K27_0001', at: S.open + 36e5, teams: ['A', 'B'], over: false, ...more }), ended = () => match({ over: true, score: [2, 0], players: [...TEAMS[0].players.map(stats(true)), ...TEAMS[1].players.map(stats(false)), { id: 'stranger', name: 's', kills: 1, deaths: 1, acs: 100, agents: [], won: true }] });
test('a match from start to finish: listed, locked, paid once, open again, and the log says the same', () => {
  const said = [], { s, clock, make } = market((l) => said.push(...l)), buy = (id, n) => s.order('0', { target: 'stock', id, side: 'buy', coins: 20, clientId: n });
  s.setMatches([match()]); const seq = s.lastSeq; s.setMatches([match()]); assert.equal(s.lastSeq, seq, 'nothing new, nothing stored'); assert.equal(s.market().matches[0].id, 'K27_0001');
  buy('a1', 'before'); clock.t = S.open + 36e5; assert.throws(() => buy('a1', 'during'), code('locked')); buy('c1', 'other');
  const b0 = s.market().stocks.find((x) => x.id === 'b0').price, was = s.market().stocks.find((x) => x.id === 'a0').price, cash = s.me('0').cash; clock.t += 2 * 36e5; s.setMatches([ended()]);
  const now = s.market(), a0 = now.stocks.find((x) => x.id === 'a0'); near(a0.price, was * 1.3, 0.01); assert.ok(s.me('0').cash > cash); assert.ok(s.me('0').earned > 0); assert.deepEqual(now.matches, []);
  near(now.stocks.find((x) => x.id === 'b0').price, b0 * 0.7, 0.01); assert.equal(s.stock('a0').results[0].result, 'star'); assert.equal(s.stock('a0').trades[0].who.name, 'Company'); buy('a1', 'after');
  const end = s.lastSeq; s.setMatches([ended()]); assert.equal(s.lastSeq, end, 'paid once'); assert.ok(said.some((l) => l.includes('A') && l.includes('2')), said.join(' / '));
  assert.equal(s.admin('verify').same, true); const again = make(); again.setMatches([ended()]); assert.equal(again.lastSeq, end, 'also after a restart');
});
test('a wrong result can be taken back, and a fixed one played again', () => {
  const { s, clock } = market(); clock.t = S.open + 3 * 36e5; const before = s.me('0').value; s.setMatches([ended()]); const seq = s.lastSeq; assert.notEqual(s.me('0').value, before);
  s.admin('fix', { void: [seq] }); near(s.me('0').value, before, 0.02); s.setMatches([ended()]); assert.ok(s.me('0').value !== before);
});
test('a moved match moves the lock; a vanished one frees it; nonsense is ignored', () => {
  const { s, clock } = market(); s.setMatches([match()]); s.setMatches([match({ at: S.open + 5 * 36e5 })]); clock.t = S.open + 2 * 36e5; s.order('0', { target: 'stock', id: 'a1', side: 'buy', coins: 20, clientId: 'x' });
  s.setMatches([null, { id: 5 }, { id: 'x', at: 'soon', teams: ['A', 'B'] }, { id: 'y', at: S.open, teams: ['Nobody', 'Else'] }, match({ id: 'z', over: true, players: [{ id: 'a0', kills: 'many', deaths: 1, acs: 1, won: true }] })]); assert.deepEqual(s.market().matches, []); s.setMatches('broken');
});
test('recaps still add up when companies pay', () => {
  const { s, clock } = market(); clock.t = S.open + 4 * 36e5; s.setMatches([ended()]); const K = S.checkpoints[0]; for (let t = K.closesAt - 73 * 36e5; t <= K.closesAt; t += 36e5) { clock.t = t; s.tick(); }
  for (let i = 0; i < 12; i++) { const x = s.mine(`${i}`, 'kickoff'); near(x.picks.reduce((t, p) => t + p.profit, 0), x.value - x.start, 0.1); }
});

test('the K/D and ACS shown for each result are enough for it, and just short of both is not', async () => {
  const { marks } = await import('../src/form.mjs'), who = { duelist: 'jett', initiator: 'sova', controller: 'omen', sentinel: 'cypher' };
  for (const [role, m] of Object.entries(marks())) for (const [result, [kd, acs]] of Object.entries(m)) {
    const back = result === 'star' ? -1 : 1, at = (k, a, won) => resultOf({ kills: Math.round(k * 1e4), deaths: 1e4, acs: a, agents: [who[role]], won });
    assert.equal(at(kd, acs, false), result, `${role} ${result}`); assert.notEqual(at(kd + back * 0.02, acs + back * 2, false), result, `${role} just short of ${result}`);
    assert.equal(at(kd, acs, true), result, `${role} ${result} in a win`);
  }
});
test('without numbers the win still counts, also for a teammate who is not in them; a walkover pays nobody', () => {
  const { s, make } = market(), price = (id) => s.market().stocks.find((x) => x.id === id).price, a = price('a0'), a4 = price('a4'), b = price('b0');
  s.setMatches([match()]); const win = { ...ended(), players: undefined, none: true, score: ['2', '1'] }; s.setMatches([win]);
  near(price('a0'), a * 1.1, 0.01); near(price('a4'), a4 * 1.1, 0.01); assert.equal(price('b0'), b); assert.equal(s.stock('a0').results[0].won, true); assert.equal(s.stock('a0').results[0].kills, null);
  s.setMatches([{ ...win, id: 'K27_0002', score: ['W', 'FF'] }]); near(price('a0'), a * 1.1, 0.01);
  const part = ended(); s.setMatches([{ ...part, id: 'K27_0003', players: part.players.filter((p) => p.id !== 'a4') }]); near(price('a4'), a4 * 1.21, 0.01);
  assert.equal(s.admin('verify').same, true); assert.equal(make().market().stocks.find((x) => x.id === 'a4').price, price('a4'));
});
