// Matches: winnings for holders or shorts, and a pot that moves the players' prices; nobody trades in a match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { playMatch, matchOf, shares, winnings } from '../src/engine/company.mjs';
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

const TEN = [...Array(5).keys()].flatMap((i) => [`w${i}`, `l${i}`]), W = TEN.filter((x) => x[0] === 'w'), L = TEN.filter((x) => x[0] === 'l');
/** Ten players at these prices, with everyone's shares in place. */
const ten = (at = () => 50) => { const m = liveMarket({ stocks: TEN, pool: 20_000 }); transact(m, () => { for (const id of TEN) { const s = edit(m, 'stocks', id); s.scale = at(id) / P(m, id); const { k, F } = lineOf(m, s), R = Math.ceil(U * k * F * Math.expm1(s.longs / U / k)); m.minted += R - s.R; s.R = R; } }); return m; };
const game = (w, l) => Object.fromEntries([...W.map((id, i) => [id, { result: w[i], won: true }]), ...L.map((id, i) => [id, { result: l[i], won: false }])]), run = (m, g) => transact(m, () => playMatch(m, g)).result, sum = (m) => TEN.reduce((t, id) => t + P(m, id), 0), held = (m) => JSON.stringify([...m.legs.values()].map((l) => [l.id, l.n]));
const USUAL = game(['star', 'quiet', 'quiet', 'flop', 'flop'], ['quiet', 'quiet', 'flop', 'flop', 'disaster']);

test('with the same price for all, each gets exactly their share of the pot, and nobody’s shares change', () => {
  const m = ten(), at = TEN.map((id) => P(m, id)), part = shares(m.params, TEN.map((id) => USUAL[id])), all = at.reduce((a, b) => a + b, 0), had = held(m), { pot, potWin } = m.params; near(at[0], at[9], 1e-6); near(part.reduce((a, b) => a + b, 0), 1, 1e-12);
  const r = run(m, USUAL); TEN.forEach((id, i) => near(P(m, id), at[i] * (1 - pot) + all * pot * part[i], 1e-3)); near(sum(m), all, 1e-3); assert.equal(held(m), had); assert.ok(r.fills.every((f) => f.reason === 'match')); checkInvariants(m);
  near(part[TEN.indexOf('w0')], (1 - potWin) * 7 / 31 + potWin / 5); near(part[TEN.indexOf('l4')], 0); near(P(m, 'l4'), at[9] * (1 - pot), 1e-3);
});
test('the pot is always paid out in full: nobody pops off, everyone does, everyone has a disaster, all in one team', () => {
  const P0 = ten().params, all = (k) => Array(5).fill(k);
  for (const g of [game(all('quiet'), all('flop')), game(all('star'), all('star')), game(all('disaster'), all('disaster')), game(all('star'), all('disaster')), game([null, null, null, null, null], all(null))]) { const part = shares(P0, Object.values(g)); near(part.reduce((a, b) => a + b, 0), 1, 1e-12); assert.ok(part.every((x) => x >= 0)); }
  const same = shares(P0, Object.values(game(all('star'), all('star')))); near(same[0], 0.1 + P0.potWin / 10); near(same[9], 0.1 - P0.potWin / 10);
});
test('uneven teams: the cheap one wins big, the dear one loses like in any loss, and nobody loses more than the pot takes', () => {
  const big = ten((id) => (id[0] === 'l' ? 400 : 20)), at = Object.fromEntries(TEN.map((id) => [id, P(big, id)])), all = sum(big); run(big, USUAL); checkInvariants(big); near(sum(big), all, 1e-2);
  assert.ok(P(big, 'w1') > at.w1 * 2, 'the underdog jumps'); assert.ok(P(big, 'l0') < at.l0, 'the favourite falls'); for (const id of TEN) assert.ok(P(big, id) >= at[id] * (1 - big.params.pot) - 1e-6, id);
  const fav = ten((id) => (id[0] === 'w' ? 400 : 20)), f = P(fav, 'w1'), t = P(fav, 'l0'); run(fav, USUAL); assert.ok(P(fav, 'w1') > f && P(fav, 'w1') < f * 1.05, 'little to win from a cheap team'); assert.ok(P(fav, 'l0') < t);
});
test('a coin or two in a player is worth what the price says, and a big crowd does not make it more', () => {
  const small = ten(), big = ten(); transact(big, () => { for (const id of L) { const s = edit(big, 'stocks', id), at = P(big, id); s.R += 50_000 * U; big.minted += 50_000 * U; s.scale = (s.scale ?? 1) * at / P(big, id); } });
  for (const id of TEN) near(P(small, id), P(big, id), 1e-6); run(small, USUAL); run(big, USUAL); for (const id of TEN) near(P(small, id), P(big, id), 1e-3);
});
test('the winnings table, in parts of what was put in: holders above 0, shorts below', () => {
  const m = liveMarket(), P0 = m.params, pays = (result) => [true, false, null].map((won) => winnings(P0, { result, won }));
  assert.deepEqual(['star', 'quiet', 'flop', 'disaster', null].map(pays), [[0.1, 0.06, 0], [0.04, -0.02, 0], [0.02, -0.04, 0], [-0.06, -0.1, 0], [0.04, -0.02, 0]]);
  for (const result of ['star', 'quiet', 'flop', 'disaster']) for (const won of [true, false]) {
    const x = ten(); trade(x, order('u', 'short', 200, 'w0'), NOW); const g = game([result, 'quiet', 'quiet', 'flop', 'flop'], ['quiet', 'quiet', 'flop', 'flop', 'quiet']); if (!won) for (const id of TEN) g[id].won = id[0] === 'l';
    const own = (who) => [x.accounts.get(who).cash, [...x.legs.values()].find((l) => l.accountId === who && l.stockId === 'w0').cost], rate = winnings(P0, g.w0), h = own('whale'), s = own('u'), r = run(x, g), mine = (who) => r.income.filter(([a, id]) => a === who && id === 'w0');
    assert.deepEqual(mine('whale').map((i) => i[3]), rate > 0 ? [Math.floor(h[1] * rate)] : []); assert.deepEqual(mine('u').map((i) => i.slice(3)), rate < 0 ? [[Math.floor(s[1] * -rate), 'short']] : []); assert.ok(x.accounts.get('u').cash >= s[0], 'nothing is taken from a wallet'); checkInvariants(x);
  }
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
test('a team pays its holders for every player in it, and its index moves with them', () => {
  const m = based(liveMarket({ stocks: five, teams: { T: five } })); trade(m, order('u', 'buy', 1000, 'T', 'team'), NOW);
  const cash = m.accounts.get('u').cash, level = indexLevel(m, 'T'), cost = five.map((x) => m.legs.get(`u|${x}|T`).cost), r = transact(m, () => playMatch(m, Object.fromEntries(five.map((x, i) => [x, { result: ['star', 'quiet', 'quiet', 'flop', 'disaster'][i], won: true }])))).result;
  near((m.accounts.get('u').cash - cash) / U, cost.reduce((t, c, i) => t + c * [0.1, 0.04, 0.04, 0.02, 0][i], 0) / U, 0.01); assert.ok(r.income.filter(([a]) => a === 'u').every(([, , t]) => t === 'T'));
  assert.notEqual(indexLevel(m, 'T'), level); checkInvariants(m); trade(m, order('u', 'sell', 1, 'T', 'team'), NOW); assert.ok(!m.legs.has('u|a|T'));
});
test('shorting a whole team wins when it collapses against others and loses when it pops off', () => {
  for (const [mine, theirs, won, sign] of [['disaster', 'quiet', false, 1], ['star', 'quiet', true, -1]]) {
    const m = based(liveMarket({ stocks: TEN, teams: { T: W } })), v = accountValue(m, 'u'); trade(m, order('u', 'short', 1000, 'T', 'team'), NOW);
    run(m, Object.fromEntries(TEN.map((x) => [x, x[0] === 'w' ? { result: mine, won } : { result: theirs, won: !won }]))); assert.ok(sign * (accountValue(m, 'u') - v) > 50, `${mine}: ${(accountValue(m, 'u') - v) / U}`); checkInvariants(m);
  }
});
test('a player nobody put a coin into moves like any other, with nothing to pay and nobody to pay it to', () => {
  const play2 = (a, b) => { const m = liveMarket({ stocks: [] }); transact(m, () => { addStock(m, { id: 'a', name: 'a', status: 'live' }); addStock(m, { id: 'b', name: 'b', status: 'live' }); }); const r = run(m, { a: { result: a, won: true }, b: { result: b, won: false } }); checkInvariants(m); return [m, r]; };
  const [m, r] = play2('star', 'disaster'), { pot } = m.params; assert.equal(m.minted, 0); assert.deepEqual(r.income, []); assert.equal(m.stocks.get('a').R, 0); near(P(m, 'a'), 10 * (1 + pot)); near(P(m, 'b'), 10 * (1 - pot));
});
test('a run of disasters takes the same part of what is left each time and never all of it', () => {
  const m = ten(() => 20); for (let i = 0; i < 40; i++) { const was = P(m, 'l4'); run(m, USUAL); assert.ok(P(m, 'l4') >= was * (1 - m.params.pot) - 1e-6); } assert.ok(P(m, 'l4') >= 0.009); checkInvariants(m);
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
  const now = s.market(), a0 = now.stocks.find((x) => x.id === 'a0'); assert.ok(a0.price > was * 1.05); near(s.stock('a0').results[0].moved, a0.price / was - 1, 1e-3); assert.ok(s.me('0').cash > cash); assert.ok(s.me('0').earned > 0); assert.deepEqual(now.matches, []);
  assert.ok(now.stocks.find((x) => x.id === 'b0').price < b0 * 0.9); assert.equal(s.stock('a0').results[0].result, 'star'); assert.equal(s.stock('a0').trades[0].who.name, 'Match result'); buy('a1', 'after');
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
  assert.ok(price('a0') > a && price('a4') > a4 && price('b0') < b); assert.equal(s.stock('a0').results[0].won, true); assert.equal(s.stock('a0').results[0].kills, null); assert.equal(s.stock('b0').results[0].won, false); const now = price('a0');
  s.setMatches([{ ...win, id: 'K27_0002', score: ['W', 'FF'] }]); near(price('a0'), now, 1e-9);
  const part = ended(); s.setMatches([{ ...part, id: 'K27_0003', players: part.players.filter((p) => p.id !== 'a4' && p.id !== 'b4') }]); for (const [id, won] of [['a4', true], ['b4', false]]) { const r = s.stock(id).results[0]; assert.equal(r.result, null); assert.equal(r.won, won); assert.ok(r.moved); }
  assert.equal(s.admin('verify').same, true); assert.equal(make().market().stocks.find((x) => x.id === 'a4').price, price('a4'));
});

test('everyone gets the same coins every week of trading, and they count for nobody’s score', () => {
  const said = [], { s, clock, make } = market((l) => said.push(...l)), WEEK = 7 * 864e5, cash = s.me('1').cash; clock.t = S.open + WEEK - 1; s.tick(); assert.equal(s.me('1').cash, cash);
  clock.t = S.open + WEEK; s.tick(); assert.equal(s.me('1').cash, cash + 500); s.tick(); assert.equal(s.me('1').cash, cash + 500, 'once'); assert.equal(s.me('1').given, 10_500); assert.ok(said.some((l) => /500 coins for everyone/.test(l)));
  s.login({ id: 'late', name: 'late' }); assert.equal(s.me('late').cash, 10_000); assert.equal(s.me('late').given, 10_000);
  clock.t = S.open + 4 * WEEK; s.tick(); assert.equal(s.me('1').cash, cash + 2000, 'missed weeks are made up'); assert.equal(s.me('late').given, 11_500);
  clock.t += 36e5; s.tick(); assert.equal(s.profile('late').score, 0); assert.equal(s.admin('verify').same, true); assert.equal(make().me('1').cash, cash + 2000);
});
test('a match in the activity feed says how far the price moved', () => {
  const { s, clock } = market(); clock.t = S.open + 3 * 36e5; s.setMatches([ended()]); const t = s.stock('a0').trades[0]; assert.equal(t.reason, 'match'); near(t.moved, s.stock('a0').results[0].moved, 1e-9);
});
test('the page’s simulator does the same sums as the real match', async () => {
  const { playOut } = await import('../site/faq.js'), { levels } = await import('../src/engine/company.mjs'), r = rng(3), K = ['star', 'quiet', 'flop', 'disaster'];
  for (let i = 0; i < 30; i++) {
    const m = ten(() => 10 + r() * 300), g = game(W.map(() => K[Math.floor(r() * 4)]), L.map(() => K[Math.floor(r() * 4)])), at = TEN.map((id) => P(m, id));
    const page = playOut(TEN.map((id, j) => ({ k: g[id].result, won: g[id].won, price: at[j] })), { pot: m.params.pot, potWin: m.params.potWin, levels: levels(m.params) }); run(m, g);
    TEN.forEach((id, j) => { near(P(m, id) / at[j] - 1, page[j].move, 1e-6); assert.ok(page[j].back >= 0); });
  }
});
