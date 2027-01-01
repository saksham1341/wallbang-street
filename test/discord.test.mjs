import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql } from '../src/store.mjs';
import { season as S } from '../src/engine/params.mjs';
import { wanted, Roles, joiners } from '../src/roles.mjs';
import { daily } from '../src/news.mjs';

const HOUR = 36e5, real = JSON.parse(fs.readFileSync(new URL('./fixtures/rosters-2026-12-31.json', import.meta.url))).teams, copy = () => structuredClone(real);
const A = '100000000000000001', B = '100000000000000002', C = '100000000000000003';
function boot() {
  const clock = { t: S.ipoStart - HOUR }, news = [], s = new Service({ sql: nodeSql(new DatabaseSync(':memory:')), now: () => clock.t, news: (l) => news.push(...l) });
  s.setRosters(copy()); clock.t = S.ipoStart + HOUR; for (const id of [A, B, C]) s.login({ id, name: `n${id.slice(-1)}` }); return { clock, news, s };
}
/** A Discord where only `inside` are members; it remembers what was asked and who has what. */
function server(s, inside, state) {
  const d = { asked: [], roles: {}, saved: null, fail: null };
  d.make = (state) => new Roles({ ids: { guild: 'g', investor: 'I', ipo: 'P' }, state, market: () => s.m, save: async (x) => { d.saved = structuredClone(x); },
    call: async (method, path) => { d.asked.push(`${method} ${path}`); if (d.fail) return { status: d.fail, code: 0 }; const [, id, r] = /members\/(\d+)\/roles\/(\w)$/.exec(path); if (!inside.has(id)) return { status: 404, code: 10007 }; (d.roles[id] ??= new Set())[method === 'PUT' ? 'add' : 'delete'](r); return { status: 204 }; } });
  d.r = d.make(state); d.has = (id) => [...(d.roles[id] || [])].sort().join(''); return d;
}

test('roles: investing gives both, taking it all back loses both, and the IPO one is settled when the IPO ends', () => {
  const { s, clock } = boot(); assert.deepEqual(wanted(s.m, A), []); assert.deepEqual(wanted(s.m, 'nobody'), []);
  s.pledge(A, { target: 'team', id: 'T1', coins: 500 }); assert.deepEqual(wanted(s.m, A), ['investor', 'ipo']);
  s.pledge(B, { target: 'team', id: 'T1', coins: 500 }); s.pledge(B, { target: 'team', id: 'T1', coins: 0 }); assert.deepEqual(wanted(s.m, B), []);
  clock.t = S.ipoEnd; s.tick(); clock.t = S.open; s.tick(); assert.deepEqual(wanted(s.m, A), ['investor', 'ipo']);
  const id = s.m.teams.get('T1').members[0]; s.order(B, { target: 'stock', id, side: 'buy', coins: 100, clientId: 'b1' }); assert.deepEqual(wanted(s.m, B), ['investor'], 'too late for the IPO role');
  s.order(A, { target: 'team', id: 'T1', side: 'sell', fraction: 1, clientId: 'a1' }); assert.deepEqual(wanted(s.m, A), ['ipo'], 'kept after selling everything');
  assert.ok(s.admin('verify').ok !== false); s.admin('exclude', { id: A, on: true }); assert.deepEqual(wanted(s.m, A), []);
});
test('roles reach members only, once, and someone who joins or comes back gets theirs', async () => {
  const { s } = boot(), inside = new Set([A]), d = server(s, inside); for (const id of [A, B]) s.pledge(id, { target: 'team', id: 'T1', coins: 500 });
  await d.r.sweep(); assert.equal(d.has(A), 'IP'); assert.equal(d.has(B), ''); const n = d.asked.length; assert.equal(n, 3, 'two for A, one that finds B is not there');
  await d.r.check(A); await d.r.check(B); assert.equal(d.asked.length, n, 'nothing new to ask');
  inside.add(B); await d.r.check(B, true); assert.equal(d.has(B), 'IP');
  d.roles[A].clear(); await d.r.check(A, true); assert.equal(d.has(A), 'IP', 'left and came back');
  s.pledge(A, { target: 'team', id: 'T1', coins: 0 }); await d.r.check(A); assert.equal(d.has(A), '');
  const m = d.asked.length, again = d.make(d.saved); await again.sweep(); assert.equal(d.asked.length, m, 'remembered over a restart');
});
test('Discord being busy changes nothing for good; a long list is worked off in parts', async () => {
  const { s } = boot(), ids = Array.from({ length: 40 }, (_, i) => `2000000000000000${String(i).padStart(2, '0')}`); for (const id of ids) { s.login({ id, name: `p${id.slice(-2)}` }); s.pledge(id, { target: 'team', id: 'T1', coins: 50 }); }
  const d = server(s, new Set(ids.slice(30))); d.fail = 429; await d.r.sweep(); assert.equal(d.asked.length, 1); d.fail = null;
  for (let i = 0; i < 3; i++) await d.r.sweep(); assert.ok(ids.slice(30).every((id) => d.has(id) === 'IP'), 'also those behind many who are not in the server');
});
test('accounts that are not from Discord are never looked up there', async () => { const { s } = boot(); s.login({ id: 'g-123', name: 'goo' }); s.pledge('g-123', { target: 'team', id: 'T1', coins: 50 }); const d = server(s, new Set()); await d.r.sweep(); await d.r.check('g-123', true); assert.equal(d.asked.length, 0); });
test('joiners: only fresh welcome messages', () => { const t = Date.parse('2027-01-01T10:00:00Z'); assert.deepEqual(joiners([{ type: 7, timestamp: '2027-01-01T10:00:30Z', author: { id: A } }, { type: 0, timestamp: '2027-01-01T10:00:30Z', author: { id: B } }, { type: 7, timestamp: '2027-01-01T09:00:00Z', author: { id: C } }], t), [A]); assert.deepEqual(joiners({ message: 'no' }, t), []); });

test('news: who moved where, new teams, the IPO and trading; nothing about people, nothing before the IPO', () => {
  const { s, clock, news } = boot(); assert.deepEqual(news, []); s.pledge(A, { target: 'team', id: 'T1', coins: 500 }); assert.deepEqual(news, [], 'an investment is nobody\'s business');
  const l = copy(), t1 = l.find((t) => t.team === 'T1'), out = t1.players[4]; t1.players[4] = { id: 'New_bie', name: 'New_bie @everyone' }; l.push({ team: 'Fresh', region: 'EMEA', tier: 'qualifier', players: ['f1', 'f2', 'f3', 'f4', 'f5'].map((id) => ({ id, name: id })) }); s.setRosters(l);
  assert.equal(news.length, 2); assert.match(news[0], /^\*\*\[T1\].*New\\_bie \\@everyone.* in, .* out$/); assert.ok(news[0].includes(encodeURIComponent(out.id))); assert.match(news[1], /New team: .*Fresh/);
  news.length = 0; l.find((t) => t.team === 'T1').players.reverse(); s.setRosters(l); assert.deepEqual(news, [], 'another order is no news');
  clock.t = S.ipoEnd; s.tick(); clock.t = S.open; s.tick(); assert.equal(news.length, 2); assert.match(news[0], /IPO is closed/); assert.match(news[1], /Trading is open/);
  news.length = 0; const k = structuredClone(l); k.find((t) => t.team === 'T1').players[0] = { id: 'Later', name: 'Later' }; s.setRosters(k); clock.t += s.m.params.swapHoldHours * HOUR + 1; s.setRosters(k); assert.ok(news.some((x) => /T1.*Later.* in, .* out/.test(x)), news.join('\n'));
});
test('the day: investments during the IPO, moves once trading, nothing when there is nothing', () => {
  const { s, clock } = boot(); assert.equal(daily(s.market()), null); s.pledge(A, { target: 'team', id: 'T1', coins: 500 }); clock.t += 6000;
  const d = daily(s.market()); assert.match(d, /500 coins invested by 3 people/); assert.match(d, /Teams: \[T1\]/); assert.ok(!d.includes('n1'), 'no names of people');
  const x = (id, change24h) => ({ id, name: id, status: 'live', change24h }), m = { phase: 'live', stocks: [x('a', 0.1), x('b', -0.2), x('c', 0.0001), x('d', null)], teams: [] };
  assert.equal(daily(m).split('\n').length, 3); assert.match(daily(m), /a.*\+10\.0%/); assert.match(daily(m), /b.*-20\.0%/); assert.ok(!/\[c\]|\[d\]/.test(daily(m))); assert.equal(daily({ ...m, stocks: [] }), null); assert.equal(daily({ phase: 'ended', stocks: [], teams: [] }), null);
});
