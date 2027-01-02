// The owner's page and the actions behind it: who may see it, what each action does, that it can be taken back, and that
// nothing of it shows anywhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { Service, RULES } from '../src/service.mjs';
import { nodeSql } from '../src/store.mjs';
import { limitsOf } from '../src/owner.mjs';
import { checkInvariants, scalars, TABLES } from '../src/engine/state.mjs';
import { season as S, params } from '../src/engine/params.mjs';
import { headlines } from '../src/news.mjs';
import { near, code, U } from './helpers.mjs';
registerHooks({
  resolve(id, ctx, next) { return id === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true } : /\.(ttf|wasm)$/.test(id) ? { url: 'data:text/javascript,export default null', shortCircuit: true } : next(id, ctx); },
  // the page's files are text to the Worker (wrangler.jsonc, rules)
  load(url, ctx, next) { return /\/worker\/admin\//.test(url) ? { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(fs.readFileSync(new URL(url), 'utf8'))}` } : next(url, ctx); },
});
const { default: worker } = await import('../worker/index.js');
const { signSession } = await import('../worker/auth.js');

const HOUR = 36e5, why = { note: 'because' };
const TEAMS = ['A', 'B', 'C'].map((t) => ({ team: t, tag: t, region: 'EMEA', players: [0, 1, 2, 3, 4].map((i) => ({ id: `${t.toLowerCase()}${i}`, name: `${t}-${i}` })) }));
const copy = () => structuredClone(TEAMS);
function boot(phase = 'live') {
  const clock = { t: S.ipoStart + HOUR }, sql = nodeSql(new DatabaseSync(':memory:')), said = [], s = new Service({ sql, now: () => clock.t, news: (l) => said.push(...l) }); s.seed(copy());
  for (let i = 0; i < 12; i++) { s.login({ id: `10${i}`, name: `user ${i}` }); s.pledge(`10${i}`, { target: 'stock', id: `a${i % 5}`, coins: 3000 }); s.pledge(`10${i}`, { target: 'team', id: 'B', coins: 2000 }); }
  if (phase !== 'ipo') { clock.t = S.ipoEnd; s.tick(); } if (phase === 'live') { clock.t = S.open; s.tick(); }
  return { s, clock, sql, said };
}
const buy = (s, who, id, coins, n) => s.order(who, { target: 'stock', id, side: 'buy', coins, clientId: n ?? `${who}${id}${coins}${s.lastSeq}` });
const picture = (m) => JSON.stringify([scalars(m), ...TABLES.map((t) => [...m[t]].sort())]);
/** The books balance, a replay gives the same market, and taking the last `n` events out gives the one before them. */
function sound(s, n = 0, was = null) {
  checkInvariants(s.m); assert.equal(s.admin('verify').same, true);
  if (!n) return;
  const seqs = Array.from({ length: n }, (_, i) => s.lastSeq - i), p = s.admin('preview-fix', { void: seqs }); assert.ok(Array.isArray(p.accounts));
  s.admin('fix', { void: seqs, ...why }); checkInvariants(s.m); assert.equal(s.admin('verify').same, true); if (was) assert.equal(picture(s.m), was);
}

test('every new action needs a note, and it is in the log with who did it', () => {
  const { s } = boot(); for (const [a, b] of [['halt', { what: 'trading', on: true }], ['give-coins', { id: '100', coins: 5 }], ['rename-player', { id: 'a0', name: 'X' }]]) { assert.throws(() => s.admin(a, b), /note/); assert.throws(() => s.admin(a, { ...b, note: '  ' }), /note/); }
  s.admin('halt', { what: 'trading', on: true, note: 'a fire' }, '7'); const e = s.desk('log', {}).events[0]; assert.equal(e.data.note, 'a fire'); assert.equal(e.by, '7'); assert.equal(e.type, 'halt-set');
  s.admin('freeze-account', { id: '100', on: true, note: 'alts' }); assert.equal(s.desk('log', { type: 'account-frozen' }).events[0].data.note, 'alts');
});
test('pausing all trading or investing refuses people, and nothing else stops', () => {
  const { s, clock } = boot(), was = picture(s.m); s.admin('halt', { what: 'trading', on: true, ...why }); assert.throws(() => buy(s, '100', 'c1', 10), code('frozen')); assert.throws(() => s.quote('100', { target: 'team', id: 'B', side: 'sell', fraction: 1 }), code('frozen')); assert.deepEqual(s.market().paused, { trading: true });
  assert.throws(() => s.admin('halt', { what: 'trading', on: true, ...why }), /already/); sound(s, 1, was); buy(s, '100', 'c1', 10);
  s.admin('halt', { what: 'trading', on: true, ...why }); clock.t += 2 * HOUR; s.tick(); assert.equal(s.lastHour, Math.floor(clock.t / HOUR) * HOUR); s.admin('halt', { what: 'trading', on: false, ...why }); assert.ok(!('paused' in s.market())); assert.equal(s.m.halt, undefined); sound(s);
  const i = boot('ipo'); i.s.admin('halt', { what: 'investing', on: true, ...why }); assert.throws(() => i.s.pledge('100', { target: 'stock', id: 'c1', coins: 10 }), code('frozen')); i.s.admin('halt', { what: 'investing', on: false, ...why }); i.s.pledge('100', { target: 'stock', id: 'c1', coins: 10 }); sound(i.s);
});
test('coins can be given and taken, never below nothing, and given ones taken back later undo what they bought', () => {
  const { s } = boot(), cash = s.me('100').cash, was = picture(s.m); s.admin('give-coins', { id: '100', coins: 1234.5, ...why }); assert.equal(s.me('100').cash, cash + 1234.5); sound(s, 1, was); assert.equal(s.me('100').cash, cash);
  s.admin('give-coins', { id: '100', coins: -cash, ...why }); assert.equal(s.me('100').cash, 0); assert.throws(() => s.admin('give-coins', { id: '100', coins: -1, ...why }), /only 0/); sound(s);
  for (const c of [0, 'x', 1e9, NaN]) assert.throws(() => s.admin('give-coins', { id: '100', coins: c, ...why }), code('bad_request'));
  s.admin('give-coins', { id: '100', coins: 300, ...why }); const gift = s.lastSeq; buy(s, '100', 'c1', 200); const p = s.admin('preview-fix', { void: [gift] }); assert.equal(p.dropped.length, 1); s.admin('fix', { void: [gift], ...why }); assert.equal(s.me('100').cash, 0); sound(s);
});
const match = (more = {}) => ({ id: 'M1', at: S.open + 5 * HOUR, teams: ['A', 'B'], over: false, ...more });
test('a lock by hand: its own, over the schedule, off, and back; the source does not undo it', () => {
  const { s, clock } = boot(); s.admin('lock-match', { teams: ['C'], hours: 2, ...why }); const own = s.market().matches[0]; assert.equal(own.until, clock.t + 2 * HOUR); assert.throws(() => buy(s, '100', 'c1', 10), code('locked')); buy(s, '100', 'a1', 10); sound(s);
  s.setMatches([match()]); assert.throws(() => buy(s, '100', 'c1', 10), code('locked')); s.admin('unlock-match', { id: own.id, ...why }); buy(s, '100', 'c1', 10); assert.equal(s.m.held, undefined);
  s.admin('lock-match', { id: 'M1', ...why }); assert.throws(() => buy(s, '100', 'a1', 10), code('locked')); s.setMatches([match()]); assert.throws(() => buy(s, '100', 'b1', 10), code('locked'));
  s.admin('unlock-match', { id: 'M1', ...why }); clock.t = S.open + 6 * HOUR; s.setMatches([match()]); buy(s, '100', 'a1', 11); assert.deepEqual(s.market().matches, []); assert.equal(s.desk('matches').matches[0].state, 'off');
  s.admin('follow-schedule', { id: 'M1', ...why }); assert.throws(() => buy(s, '100', 'a1', 10), code('locked')); sound(s, 1); buy(s, '100', 'a1', 12);
  for (const b of [{ id: 'nope' }, { teams: ['Z'] }, { teams: [] }, { teams: ['A'], hours: 999 }, { teams: ['A'], hours: 0 }]) assert.throws(() => s.admin('lock-match', { ...b, ...why }), code('bad_request'));
});
const flat = (r) => [...TEAMS[0].players, ...TEAMS[1].players].map((p, i) => ({ id: p.id, result: r[i] ?? 'quiet' })), stats = (p) => ({ id: p.id, name: p.name, kills: 50, deaths: 25, acs: 290, agents: ['Sova'], won: true });
test('a result by hand pays once, and the source does not pay it again', () => {
  const { s, clock, said } = boot(); s.setMatches([match()]); clock.t = S.open + 6 * HOUR; s.setMatches([match()]); s.admin('lock-match', { id: 'M1', ...why }); const was = picture(s.m), a0 = s.market().stocks[0].price;
  s.admin('set-result', { id: 'M1', players: flat(['star']), score: [2, 1], ...why }); assert.ok(s.market().stocks[0].price > a0 * 1.05); assert.deepEqual(s.market().matches, []); assert.equal(s.m.held, undefined); buy(s, '100', 'a1', 10); assert.ok(said.some((l) => /2:1/.test(l)));
  const r = s.stock('a0').results[0]; assert.equal(r.result, 'star'); assert.equal(r.won, true); assert.equal(s.stock('b0').results[0].won, false);
  const n = s.lastSeq; s.setMatches([match({ over: true, score: [2, 0], players: [...TEAMS[0].players.map(stats)] })]); assert.equal(s.lastSeq, n, 'not paid twice'); assert.throws(() => s.admin('set-result', { id: 'M1', players: flat([]), ...why }), /already/);
  s.admin('fix', { void: [n], ...why }); sound(s); assert.ok(was);
  const c = boot(), before = picture(c.s.m); c.s.admin('set-result', { teams: ['A', 'B'], players: flat(['disaster']), ...why }); sound(c.s, 1, before);
});
test('a wrong result corrected: the old one is undone, the new one counts, the source stays out of it', () => {
  const { s, clock } = boot(); clock.t = S.open + 7 * HOUR; const before = s.market().stocks[0].price, over = match({ over: true, score: [2, 0], players: TEAMS[0].players.map(stats) }); s.setMatches([over]); const seq = s.lastSeq; assert.ok(s.market().stocks[0].price > before);
  s.admin('set-result', { void: seq, players: flat(['disaster']).slice(0, 5), score: [0, 2], ...why }); assert.ok(s.market().stocks[0].price < before); assert.ok(s.voids.has(seq)); assert.equal(s.stock('a0').results.length, 1); assert.equal(s.stock('a0').results[0].kills, 50);
  const n = s.lastSeq; s.setMatches([over]); assert.equal(s.lastSeq, n); sound(s);
  for (const b of [{ void: seq, players: flat([]) }, { void: 1, players: flat([]) }, { teams: ['A', 'B'], players: [{ id: 'zz', result: 'star' }] }, { teams: ['A', 'B'], players: [{ id: 'a0', result: 'great' }] }, { teams: ['A'], players: flat([]) }, { teams: ['A', 'B'], players: [] }, { teams: ['A', 'B'], players: flat([]), score: [1, 'x'] }]) assert.throws(() => s.admin('set-result', { ...b, ...why }), code('bad_request'));
});
test('players: added, renamed for good, given back to the source', () => {
  for (const phase of ['ipo', 'live']) {
    const { s, clock } = boot(phase), was = picture(s.m); s.admin('add-player', { id: 'Newbie', ...why }); const x = () => s.market().stocks.find((p) => p.id === 'Newbie'); assert.equal(x().status, 'ipo'); sound(s, 1, was); assert.equal(x(), undefined);
    s.admin('add-player', { id: 'Newbie', ...why }); s.pledge('100', { target: 'stock', id: 'Newbie', coins: 100 }); assert.throws(() => s.admin('add-player', { id: 'newbie', ...why }), /already/); assert.throws(() => s.admin('add-player', { id: 'a|b', ...why }), code('bad_request'));
    clock.t = phase === 'ipo' ? S.ipoEnd : clock.t + 24 * HOUR; s.tick(); assert.equal(x().status, 'live'); sound(s);
  }
  const { s } = boot(); s.admin('rename-player', { id: 'a0', name: 'Ace', ...why }); s.setRosters(copy()); assert.equal(s.market().stocks[0].name, 'Ace'); s.admin('rename-player', { id: 'a0', name: null, ...why }); s.setRosters(copy()); assert.equal(s.market().stocks[0].name, 'A-0'); sound(s);
  s.admin('rename-player', { id: 'a0', name: 'Ace', ...why }); s.admin('relabel', { id: 'a0', label: 'Player 1' }); assert.ok(!/"Ace"|"a0"/.test(JSON.stringify(s.events({})))); sound(s);
});
test('a team’s name, letters, region, colours and tier stay as the owner set them', () => {
  const { s } = boot(), was = picture(s.m), set = { name: 'Alpha', tag: 'ALP', region: 'Pacific', colours: ['#ff0000', '#00FF00'], tier: 'qualifier' }; s.admin('change-team', { id: 'A', set, ...why });
  s.setRosters(copy().map((t) => ({ ...t, tier: 'vct', colours: ['#123456', '#123456'] }))); const t = s.market().teams[0]; assert.deepEqual([t.name, t.tag, t.region, t.colours, t.tier], ['Alpha', 'ALP', 'Pacific', ['#FF0000', '#00FF00'], 'qualifier']); assert.deepEqual(s.market().teams[1].colours, ['#123456', '#123456']); sound(s);
  for (const b of [{}, { name: 'B' }, { name: 'a|b' }, { tag: 'toolong' }, { colours: ['red', 'blue'] }, { tier: 'best' }, { region: '' }, { name: 'Alpha' }]) assert.throws(() => s.admin('change-team', { id: 'A', set: b, ...why }), code('bad_request'));
  const o = boot(); const w = picture(o.s.m); o.s.admin('change-team', { id: 'A', set, ...why }); sound(o.s, 1, w); assert.ok(was);
});
test('moving a player during the IPO: at once, their team’s coins follow, and the source does not move them back', () => {
  const { s } = boot('ipo'), was = picture(s.m), cash = s.me('100').cash; s.admin('lineup', { team: 'B', out: 'b0', in: { id: 'a0' }, ...why }); const team = (id) => s.market().teams.find((t) => t.id === id).players;
  assert.deepEqual(team('B'), ['b1', 'b2', 'b3', 'b4', 'a0']); assert.ok(!team('A').includes('a0')); assert.ok(Math.abs(s.market().stocks.find((x) => x.id === 'b0').pledged) < 0.01); assert.equal(s.me('100').cash, cash);
  s.setRosters(copy()); assert.ok(team('B').includes('a0')); assert.equal(team('A').length, 4); sound(s); s.admin('hold-team', { id: 'B', on: false, ...why }); s.admin('hold-team', { id: 'A', on: false, ...why }); s.setRosters(copy()); assert.deepEqual(team('B'), ['b0', 'b1', 'b2', 'b3', 'b4']); sound(s);
  const o = boot('ipo'); o.s.admin('lineup', { team: 'C', in: { id: 'Fresh', name: 'Fresh' }, ...why }); assert.equal(o.s.market().teams[2].players.length, 6); sound(o.s, 1, was); assert.throws(() => o.s.admin('lineup', { team: 'C', out: 'a0', ...why }), code('bad_request')); assert.throws(() => o.s.admin('lineup', { team: 'C', ...why }), code('bad_request'));
  const c = boot('closed'); assert.throws(() => c.s.admin('lineup', { team: 'C', out: 'c0', ...why }), code('bad_request'));
});
test('moving a player while trading is open: both teams change over a day, and stay that way', () => {
  const { s, clock } = boot(), was = picture(s.m); s.admin('lineup', { team: 'B', out: 'b0', in: { id: 'a0' }, ...why }); assert.equal(s.m.swaps.size, 2); assert.throws(() => s.admin('lineup', { team: 'C', in: { id: 'a0' }, ...why }), /already/); sound(s, 3, was); assert.equal(s.m.swaps.size, 0);
  s.admin('lineup', { team: 'B', out: 'b0', in: { id: 'a0' }, ...why }); for (let i = 0; i < 40; i++) { clock.t += HOUR; s.setRosters(copy()); s.tick(); checkInvariants(s.m); }
  assert.equal(s.m.swaps.size, 0); assert.deepEqual(s.m.teams.get('B').members, ['a0', 'b1', 'b2', 'b3', 'b4']); assert.deepEqual(s.m.teams.get('A').members, ['a1', 'a2', 'a3', 'a4']); assert.equal(s.m.stocks.get('a0').teamId, 'B'); assert.deepEqual(s.m.roster.pending, {}); sound(s);
  s.admin('hold-team', { id: 'B', on: false, ...why }); s.admin('hold-team', { id: 'A', on: false, ...why }); s.setRosters(copy()); assert.ok(Object.keys(s.m.roster.pending).length); sound(s);
});
test('one waiting roster change can be let through at once, even while the others are paused', () => {
  const { s } = boot(), l = copy(); l[0].players[0] = { id: 'n0', name: 'n0' }; l[1].players[0] = { id: 'n1', name: 'n1' }; s.setRosters(l); s.admin('pause-swaps', { ...why }); const r = s.desk('rosters'); assert.equal(r.pending.length, 2); assert.ok(r.paused); assert.deepEqual([r.pending[0].team, r.pending[0].out, r.pending[0].in], ['A', 'a0', 'n0']);
  s.admin('approve-change', { key: r.pending[0].key, ...why }); s.setRosters(l); assert.deepEqual([...s.m.swaps.values()].map((w) => w.inId), ['n0']); assert.equal(Object.keys(s.m.roster.pending).length, 1); assert.throws(() => s.admin('approve-change', { key: r.pending[0].key, ...why }), code('bad_request')); sound(s);
});
test('the IPO’s end, the start of trading and checkpoints move, to a time to come and in order', () => {
  const { s, clock } = boot('ipo'), end = S.ipoEnd - 24 * HOUR, move = (id, at) => s.admin('move-date', { id, at, ...why });
  for (const [id, at] of [['ipoEnd', clock.t - 1], ['ipoEnd', S.open + 1], ['open', S.ipoEnd - 1], ['open', S.checkpoints[0].closesAt + 1], ['ipoStart', clock.t + HOUR], ['kickoff', clock.t + HOUR], ['ipoEnd', 'soon']]) assert.throws(() => move(id, at), code('bad_request'), `${id} ${at}`);
  move('ipoEnd', end); assert.equal(s.market().dates.ipoEnd, end); assert.equal(s.market().dates.pledgesLock, end - 12 * HOUR); assert.equal(s.tick(), end); clock.t = end - HOUR; assert.throws(() => s.pledge('100', { target: 'stock', id: 'a0', coins: 1 }), code('phase'));
  clock.t = end; assert.throws(() => s.pledge('100', { target: 'stock', id: 'a0', coins: 9000 }), code('phase')); s.tick(); assert.equal(s.phase, 'closed'); move('open', end + 2 * HOUR); assert.ok(headlines(s.m, { type: 'ipo-closed' })[0].includes(`<t:${(end + 2 * HOUR) / 1000}:`)); clock.t = end + 2 * HOUR; s.tick(); assert.equal(s.phase, 'live'); assert.throws(() => move('open', clock.t + HOUR), code('bad_request')); sound(s);
  assert.throws(() => s.admin('move-checkpoint', { id: 'seoul', closesAt: S.checkpoints[0].closesAt - 1 }), /after Kickoff/); s.admin('move-checkpoint', { id: 'kickoff', closesAt: clock.t + HOUR, ...why }); clock.t += HOUR; s.tick(); assert.equal(s.boards().closed[0].id, 'kickoff'); sound(s);
});
test('every rule can change, within what the market can bear', () => {
  const { s } = boot(), r = s.desk('season').rules; assert.deepEqual(r.map((x) => x.key), RULES); for (const x of r) { assert.ok(Number.isFinite(x.value) && x.usual === params[x.key], x.key); assert.ok(x.usual >= x.least && x.usual <= x.most, x.key); assert.notDeepEqual(limitsOf(x.key), [0, 1e9], `${x.key} has limits`); }
  for (const [key, value] of [['fee', 2], ['swapMaxTeams', -1], ['swapMaxTeams', 2.5], ['maintenance', 0.5], ['dropDisaster', 1], ['nope', 1], ['fee', -1]]) assert.throws(() => s.admin('set-rule', { key, value }), code('bad_request'), key);
  s.admin('set-rule', { key: 'fee', value: 0.02, ...why }); assert.equal(s.desk('season').rules.find((x) => x.key === 'fee').value, 0.02); sound(s, 1); assert.equal(s.m.params.fee, 0.01);
});

// ---- what the page reads
test('people: numbers, search, order and pages', () => {
  const { s, clock } = boot(); buy(s, '103', 'c1', 100); buy(s, '103', 'c2', 100); clock.t += 60_000; s.admin('freeze-account', { id: '104', on: true }); const all = s.desk('people', {}); assert.equal(all.total, 12); assert.equal(all.counts.frozen, 1);
  const x = all.people.find((p) => p.id === '103'); assert.equal(x.orders, 2); assert.equal(x.investments, 2); assert.equal(x.picks.length, 3); near(x.value, s.me('103').value, 0.02); assert.equal(s.desk('people', { q: 'USER 3' }).people.length, 1); assert.equal(s.desk('people', { show: 'frozen' }).people[0].id, '104');
  const names = s.desk('people', { sort: 'name', dir: 'up', limit: '5', offset: '5' }); assert.equal(names.people.length, 5); assert.equal(names.found, 12); const values = all.people.map((p) => p.value); assert.deepEqual(values, [...values].sort((a, b) => b - a));
  const p = s.desk('person', { id: '103' }); assert.equal(p.orders, 2); assert.ok(p.positions.length); assert.throws(() => s.desk('person', { id: 'nobody' }), code('bad_request'));
});
test('buys that keep landing where one other account holds most are counted', () => {
  const { s, clock } = boot(); for (let i = 0; i < 6; i++) { buy(s, '105', 'c3', 150); clock.t += 1000; } s.login({ id: '200', name: 'helper' }); for (let i = 0; i < 6; i++) { buy(s, '200', 'c3', 50); clock.t += 1000; } clock.t += 20_000;
  const f = s.desk('person', { id: '200' }).feeding; assert.equal(f.to.id, '105'); assert.deepEqual([f.buys, f.of, f.players, f.striking], [6, 6, ['c3'], true]); assert.equal(s.desk('person', { id: '105' }).fedBy[0].from.id, '200'); assert.deepEqual(s.desk('people', { show: 'feeding' }).people.map((p) => p.id), ['200']); assert.ok(s.desk('overview').attention.some((a) => a.kind === 'feeding'));
});
test('the log is counted once: looking again reads only what is new, and a fix counts afresh', () => {
  const { s, clock, sql } = boot(); let read = 0; const exec = sql.exec; s.sql.exec = (q, ...p) => { const r = exec(q, ...p); if (/FROM events/.test(q)) read += r.length; return r; };
  s.desk('overview'); assert.ok(read >= s.lastSeq - 1); read = 0; clock.t += 60_000; buy(s, '100', 'c1', 10); s.desk('people', {}); assert.ok(read <= 2, `${read} rows`);
  const orders = () => s.desk('person', { id: '100' }).orders; clock.t += 60_000; assert.equal(orders(), 1); s.admin('fix', { void: [s.lastSeq], ...why }); clock.t += 60_000; assert.equal(orders(), 0);
  const o = s.desk('overview'); assert.equal(o.people, 12); assert.equal(Object.values(o.slots).reduce((t, x) => t + x[0], 0), 12); assert.equal(Object.values(o.slots).reduce((t, x) => t + x[2], 0), 24);
});
test('the log by kind, person and player, in pages that never read too much', () => {
  const { s, clock } = boot(); buy(s, '100', 'c1', 10); s.admin('give-coins', { id: '100', coins: 5, ...why }); s.admin('freeze-stock', { id: 'c1', on: true }); clock.t += HOUR; s.tick();
  const types = (q) => s.desk('log', q).events.map((e) => e.type); assert.deepEqual(types({ person: '100' }).slice(0, 2), ['account-coins', 'order']); assert.deepEqual(types({ about: 'c1' }), ['stock-frozen', 'order', 'players-listed'].filter((t) => types({ about: 'c1' }).includes(t))); assert.ok(!types({}).includes('hour-passed')); assert.deepEqual(types({ type: 'order,stock-frozen' }), ['stock-frozen', 'order']);
  const seen = []; for (let before, n = 0; n < 50; n++) { const r = s.desk('log', { limit: '7', ...(before && { before: String(before) }) }); seen.push(...r.events.map((e) => e.seq)); before = r.older; if (!before) break; } assert.equal(new Set(seen).size, seen.length); assert.equal(seen.length, s.lastSeq - s.events({ type: 'hour-passed' }).events.length);
  const e = s.desk('log', { type: 'order' }).events[0]; assert.equal(e.people['100'], 'user 0'); assert.equal(e.out.fills[0].stock, 'c1'); assert.equal(e.fixed, false);
});
test('nothing the owner sees or writes is in any public answer', () => {
  const { s, clock } = boot(); const note = 'SECRET-NOTE', n = { note }; for (let i = 0; i < 6; i++) buy(s, '105', 'c3', 150);
  s.admin('give-coins', { id: '103', coins: 777.77, ...n }); s.admin('exclude', { id: '104', on: true, ...n }); s.admin('change-team', { id: 'A', set: { tag: 'AAA' }, ...n }); s.admin('rename-player', { id: 'a1', name: 'Ren', ...n }); s.admin('lock-match', { teams: ['C'], ...n }); s.admin('halt', { what: 'trading', on: true, ...n }); s.admin('hold-team', { id: 'B', on: true, ...n }); s.desk('overview'); clock.t += 10_000;
  const sent = []; s.send = (x) => sent.push(x); s.flush(); const all = JSON.stringify([s.market(), s.stock('c3'), s.team('C'), s.boards(), s.profile('103'), sent, s.me('100')]);
  for (const x of [note, 'feeding', 'striking', 'fedBy', '"held"', '"own"', '"named"', '"cash":10']) assert.ok(!all.includes(x), x); assert.ok(!JSON.stringify([s.market(), s.stock('c3'), s.team('C')]).includes('user '), 'no people in the market itself');
});

// ---- who gets in
const KEY = 'k'.repeat(40), OWNER = '77', asked = [];
const env = { ADMIN_IDS: `5, ${OWNER}`, SESSION_KEY: KEY, DEV_LOGIN: 'on', ASSETS: { fetch: async () => new Response(fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8')) },
  MARKET: { idFromName: () => 1, get: () => ({ call: async (n, name, ...args) => { asked.push([name, ...args]); return { status: 200, body: name === 'market' ? boot('ipo').s.market() : name === 'me' ? { id: args[0], name: 'x' } : { secret: true } }; }, readRosters: async () => { asked.push(['read-rosters']); return { status: 200, body: { ok: true } }; }, say: async (t, by) => { asked.push(['post', t, by]); return { status: 200, body: { ok: true } }; } }) } };
const go = async (path, { id, ...opts } = {}) => worker.fetch(new Request(`https://x.test${path}`, { ...opts, headers: { ...opts.headers, ...(id && { cookie: `session=${await signSession(id, env)}` }) } }), env, { waitUntil() {} });
const FILES = ['/admin', '/admin/app.js', '/admin/kit.js', '/admin/words.js', '/admin/views.js', '/admin/market.js', '/admin/admin.css'];
test('only the owner gets the page; for everyone else its addresses are like any wrong one', async () => {
  const wrong = await go('/nowhere'), text = (await wrong.text()).replace(/\?v=\d+/g, ''), heads = (r) => JSON.stringify([...r.headers].sort());
  for (const path of FILES) for (const id of [undefined, '78', '7']) { const r = await go(path, { id }); assert.equal(r.status, 404, path); assert.equal((await r.text()).replace(/\?v=\d+/g, ''), text, path); assert.equal(heads(r), heads(wrong)); }
  for (const path of FILES) { const r = await go(path, { id: OWNER }); assert.equal(r.status, 200, path); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.equal(r.headers.get('x-robots-tag'), 'noindex'); assert.match(r.headers.get('content-security-policy'), /default-src 'self'/); assert.ok((await r.text()).length > 200); }
  assert.match((await go('/admin', { id: OWNER })).headers.get('content-type'), /html/); assert.match((await go('/admin/app.js', { id: OWNER })).headers.get('content-type'), /javascript/); assert.equal((await go('/admin/nope', { id: OWNER })).status, 404);
});
test('only the owner gets its data and actions; posts must come from our own pages', async () => {
  for (const what of ['overview', 'people', 'person', 'log', 'rosters', 'matches', 'season', 'names']) {
    for (const id of [undefined, '78']) { asked.length = 0; const r = await go(`/api/admin/${what}`, { id }); assert.equal(r.status, 404); assert.deepEqual(await r.json(), { error: 'not_found', message: 'Not found.' }); assert.deepEqual(asked, []); }
    const r = await go(`/api/admin/${what}?q=a`, { id: OWNER }); assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.deepEqual(asked.at(-1), ['desk', what, { q: 'a' }]); assert.equal((await go(`/api/${what}`, { id: OWNER })).status, 404);
  }
  const origin = { origin: 'https://x.test' }, send = (path, more) => go(path, { method: 'POST', body: '{"text":"hi"}', ...more });
  for (const a of ['halt', 'read-rosters', 'post']) { asked.length = 0; for (const more of [{ headers: origin }, { id: '78', headers: origin }, { id: OWNER }, { id: OWNER, headers: { origin: 'https://evil.test' } }]) assert.equal((await send(`/api/admin/${a}`, more)).status, 404); assert.deepEqual(asked, []); assert.equal((await send(`/api/admin/${a}`, { id: OWNER, headers: origin })).status, 200); assert.equal(asked.length, 1); }
  assert.deepEqual(asked[0], ['post', 'hi', OWNER]);
});
test('/api/me says admin only to the owner', async () => { assert.equal((await (await go('/api/me', { id: OWNER })).json()).admin, true); assert.ok(!('admin' in await (await go('/api/me', { id: '78' })).json())); assert.equal((await go('/api/me')).status, 401); });
test('a post to #market is exactly the text given, and only noted once Discord took it', async () => {
  const { Market } = await import('../worker/market.js'), m = Object.create(Market.prototype), { s } = boot(), real = globalThis.fetch, sent = []; m.service = s; m.env = {}; let status = 200;
  assert.equal((await m.say('Hello', '7')).status, 409); m.env = { DISCORD_BOT_TOKEN: 't', DISCORD: { market: '9' }, DEV_LOGIN: 'on' }; assert.equal((await m.say('Hello', '7')).status, 409, 'never from a local copy'); delete m.env.DEV_LOGIN;
  globalThis.fetch = async (url, o) => { sent.push([url, JSON.parse(o.body)]); return new Response('{}', { status }); };
  try { const n = s.lastSeq; for (const t of ['', '  ', 5, 'x'.repeat(1901)]) assert.equal((await m.say(t, '7')).status, 400); assert.equal(sent.length, 0); status = 500; assert.equal((await m.say('Hello', '7')).status, 502); assert.equal(s.lastSeq, n); status = 200; assert.equal((await m.say('Hello **all**', '7')).status, 200); assert.equal(sent[1][1].content, 'Hello **all**'); assert.deepEqual(sent[1][1].allowed_mentions, { parse: [] }); assert.deepEqual(s.desk('log', {}).events[0].data, { text: 'Hello **all**' }); sound(s); } finally { globalThis.fetch = real; }
});
test('the page’s own code never makes markup out of text', () => { for (const f of ['app', 'kit', 'words', 'views', 'market']) assert.doesNotMatch(fs.readFileSync(new URL(`../worker/admin/${f}.js`, import.meta.url), 'utf8'), /innerHTML|outerHTML|insertAdjacent|document\.write|eval\(/, f); });
test('a person with the same name as a player stays out of that player’s history, and keeps their name when the player’s is erased', () => {
  const { s } = boot(); s.login({ id: 'fan', name: 'c1' }); s.login({ id: 'fan', name: 'c1', avatar: 'new' });
  const seen = s.desk('log', { about: 'c1' }).events; assert.ok(seen.length); assert.ok(seen.every((e) => !['joined', 'profile-changed'].includes(e.type)), seen.map((e) => e.type).join());
  assert.ok(s.desk('log', { person: 'fan' }).events.some((e) => e.type === 'joined'));
  s.admin('relabel', { id: 'c1', label: 'Player 9' }); assert.equal(s.m.accounts.get('fan').name, 'c1'); assert.equal(s.admin('verify').same, true);
});
test('an account moves to another login with everything in it, and the move can be taken back', async () => {
  const { s, sql, clock } = boot(), { accountOf } = await import('../src/engine/state.mjs'), { wanted } = await import('../src/roles.mjs'), { avatarUrl } = await import('../site/lib.js');
  const strip = ({ name, avatar, ...x }) => x, was = strip(s.me('100')), n = s.market().accounts; s.login({ id: '900', name: 'fresh', avatar: 'pic' }); assert.equal(s.market().accounts, n + 1);
  for (const [id, to] of [['100', '999'], ['100', '100'], ['nobody', '900']]) assert.throws(() => s.admin('move-account', { id, to, note: 'x' }), (e) => Boolean(e.code) && !/note/.test(e.message), `${id} ${to}`);
  s.admin('move-account', { id: '100', to: '900', note: 'asked from both' }); const at = s.lastSeq; clock.t += 1000;
  assert.equal(accountOf(s.m, '900'), '100'); assert.equal(accountOf(s.m, '100'), null); assert.equal(accountOf(s.m, '101'), '101'); assert.equal(accountOf(s.m, 'new'), 'new'); assert.deepEqual(strip(s.me('100')), was); assert.equal(s.market().accounts, n, 'counted once');
  assert.ok(avatarUrl(s.me('100')).includes('/900/pic.png')); assert.equal(s.login({ id: '100', name: 'old', avatar: null }), false); assert.equal(s.me('100').name, 'fresh'); assert.equal(s.login({ id: '900', name: 'renamed', avatar: 'two' }), true); assert.equal(s.me('100').name, 'renamed'); assert.ok(avatarUrl(s.me('100')).includes('/900/two.png'));
  assert.deepEqual(wanted(s.m, '900'), ['investor', 'ipo']); assert.deepEqual(wanted(s.m, '100'), []); assert.ok(!s.boards().season?.some((r) => r.id === '900'));
  assert.throws(() => s.admin('move-account', { id: '900', to: '101', note: 'x' }), (e) => Boolean(e.code)); assert.equal(s.desk('person', { id: '900' }).movedTo.id, '100');
  s.login({ id: '901', name: 'third' }); s.admin('move-account', { id: '100', to: '901', note: 'again' }); assert.equal(accountOf(s.m, '901'), '100'); assert.equal(accountOf(s.m, '900'), null); assert.equal(accountOf(s.m, '100'), null); const last = s.lastSeq;
  assert.equal(s.admin('verify').same, true); assert.equal(accountOf(new Service({ sql, now: () => clock.t }).m, '901'), '100');
  s.admin('fix', { void: [last, at], note: 'wrong person' }); assert.equal(accountOf(s.m, '100'), '100'); assert.equal(accountOf(s.m, '900'), '900'); assert.equal(s.admin('verify').same, true);
});
const copying = (s) => (id, to) => s.admin('copy-account', { id, to, note: 'asked' });
test('the owner can copy what an account has invested in during the IPO, also onto one that has invested', () => {
  const { s, clock } = boot('ipo'), copy = copying(s), money = s.market().money, was = s.me('100'); s.login({ id: '900', name: 'fresh' });
  for (const [id, to] of [['900', '100'], ['100', '999'], ['100', '100']]) assert.throws(() => copy(id, to), (e) => Boolean(e.code) && !/note/.test(e.message));
  copy('100', '900'); const at = s.lastSeq, now = s.me('900'); assert.deepEqual(now.pledges, was.pledges); assert.equal(now.cash, was.cash); assert.deepEqual(s.me('100').pledges, was.pledges); assert.equal(s.market().money, money + 5000); checkInvariants(s.m);
  assert.equal(s.desk('log', { type: 'account-copied' }).events[0].people['900'], 'fresh'); assert.deepEqual(s.wallet('900').lines.map((l) => l.kind).sort(), ['invest', 'invest', 'start']); assert.equal(s.admin('verify').same, true);
  assert.throws(() => s.admin('fix', { void: [at], note: 'undo' }), (e) => Boolean(e.code), 'a copy stays'); assert.equal(s.market().money, money + 5000);
  copy('100', '101'); assert.equal(s.me('101').pledges.reduce((t, p) => t + p.coins, 0), 10_000); copy('100', '101'); const more = s.me('101'); assert.equal(more.cash, 0); assert.equal(more.given, 15_000, 'what it lacked was given'); checkInvariants(s.m);
  clock.t = S.ipoEnd; s.tick(); assert.ok(Math.abs(s.me('900').value - s.me('100').value) < 0.02); copy('102', '900'); checkInvariants(s.m); clock.t = S.open; s.tick(); assert.equal(s.admin('verify').same, true);
});
test('and while trading is open: the same shares at the same buy-in, past every limit, with books that add up', () => {
  const { s, sql, clock } = boot(), copy = copying(s), P = (id) => s.market().stocks.find((x) => x.id === id).price; s.login({ id: '900', name: 'fresh' });
  s.order('100', { target: 'stock', id: 'a3', side: 'short', coins: 50, clientId: 'sh' }); const was = s.me('100'), price = P('a0'), sum = (x) => x.positions.reduce((t, p) => t + p.value, 0);
  s.admin('freeze-account', { id: '900', on: true, note: 'x' }); s.admin('halt', { what: 'trading', on: true, note: 'x' }); copy('100', '900'); const at = s.lastSeq, now = s.me('900'); checkInvariants(s.m);
  const same = (x) => x.positions.map((p) => [p.target, p.id, p.side, p.shares?.toFixed(3), p.value.toFixed(0), p.profit.toFixed(0)].join()).sort(); assert.deepEqual(same(now), same(s.me('100'))); assert.ok(Math.abs(P('a0') / price - 1) < 1e-6, 'no price moves'); assert.ok(s.profile('900'));
  assert.ok(sum(now) >= sum(was) && sum(now) < sum(was) * 1.1, 'a little more: a deeper market'); const w = s.wallet('900').lines; assert.ok(Math.abs(w.at(-1).left - now.cash) < 0.01 || Math.abs(w[0].left - now.cash) < 0.01); assert.ok(w.some((l) => l.kind === 'short') && w.some((l) => l.kind === 'buy'));
  for (let i = 0; i < 4; i++) copy('100', '900'); checkInvariants(s.m); copy('900', '100'); checkInvariants(s.m); assert.equal(s.admin('verify').same, true); assert.equal(JSON.stringify(new Service({ sql, now: () => clock.t }).me('900')), JSON.stringify(s.me('900')));
  assert.throws(() => s.admin('fix', { void: [at], note: 'undo' }), (e) => Boolean(e.code), 'a copy stays');
});
test('a login that holds something can take over another account; its own stays behind', () => {
  const { s } = boot(), v = s.me('101').value; s.admin('move-account', { id: '100', to: '101', note: 'x' }); assert.equal(s.me('101').value, v); assert.equal(s.m.accounts.get('101').excluded, true); checkInvariants(s.m); assert.equal(s.admin('verify').same, true);
});
test('a copied account can sell everything and gets what the original would', () => {
  const { s, clock } = boot(), copy = copying(s); s.login({ id: '900', name: 'fresh' }); copy('100', '900'); clock.t += 1000; const out = (who) => { for (const p of s.me(who).positions) s.order(who, { target: p.target, id: p.id, side: 'sell', fraction: 1, clientId: `${who}${p.target}${p.id}` }); return s.me(who).value; };
  for (const a of [...s.m.accounts.keys()]) out(a); checkInvariants(s.m); for (const x of s.m.stocks.values()) assert.ok(x.longs === 0 && x.R >= 0, x.id); assert.equal(s.admin('verify').same, true);
});
test('after a copy the two accounts are on their own', () => {
  const { s, clock } = boot(), copy = copying(s), held = (id) => JSON.stringify([s.me(id).cash, s.me(id).positions.map((p) => [p.target, p.id, p.side, p.shares])]); s.login({ id: '900', name: 'fresh' }); copy('100', '900'); clock.t += 1000;
  const sell = (id) => { const p = s.me(id).positions[0]; s.order(id, { target: p.target, id: p.id, side: 'sell', fraction: 1, clientId: `x${id}` }); };
  let other = held('100'); sell('900'); assert.equal(held('100'), other); other = held('900'); sell('100'); assert.equal(held('900'), other);
  s.admin('freeze-account', { id: '100', on: true, note: 'x' }); assert.equal(s.me('900').frozen, false); checkInvariants(s.m); assert.equal(s.admin('verify').same, true);
});
