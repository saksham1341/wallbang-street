// Teams from the regional qualifiers: listed beside the VCT teams, promoted when they get there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql } from '../src/store.mjs';
import { season as S } from '../src/engine/params.mjs';
const HOUR = 36e5, real = JSON.parse(fs.readFileSync(new URL('./fixtures/rosters-2027-with-qualifiers.json', import.meta.url))).teams, copy = () => structuredClone(real);
const low = (l) => l.filter((t) => t.tier === 'qualifier'), five = (x) => [1, 2, 3, 4, 5].map((i) => ({ id: `${x}${i}`, name: `${x}${i}` }));
function boot(t = S.ipoStart - HOUR) { const clock = { t }, alerts = [], sql = nodeSql(new DatabaseSync(':memory:')), make = () => new Service({ sql, now: () => clock.t, alert: (a) => alerts.push(a) }), s = make(); s.setRosters(copy()); return { clock, alerts, s, make }; }
const live = (b) => { b.clock.t = S.ipoStart + HOUR; b.s.login({ id: '1', name: 'x' }); b.s.pledge('1', { target: 'stock', id: low(real)[0].players[0].id, coins: 1000 }); b.clock.t = S.ipoEnd; b.s.tick(); b.clock.t = S.open; b.s.tick(); return b; };
const twice = (b, l) => { b.s.setRosters(l); b.clock.t += 6 * HOUR + 1; b.s.setRosters(l); };
const team = (s, id) => s.market().teams.find((t) => t.id === id);

test('qualifier teams are for sale from the IPO on, and marked', () => {
  const { s, make } = boot(), m = s.market(); assert.equal(m.teams.length, real.length); assert.equal(team(s, 'T1').tier, 'vct'); assert.equal(team(s, 'Cloud9').tier, 'qualifier');
  assert.equal(team(make(), 'Cloud9').tier, 'qualifier');
});
test('they do not thin out the market: depth goes by the number of VCT players', () => {
  const few = new Service({ sql: nodeSql(new DatabaseSync(':memory:')), now: () => S.ipoStart + HOUR }), many = new Service({ sql: nodeSql(new DatabaseSync(':memory:')), now: () => S.ipoStart + HOUR });
  for (const [s, l] of [[few, real.filter((t) => t.tier === 'vct')], [many, real]]) { s.seed(l); s.m.params = { ...s.m.params, minDepth: 1 }; s.login({ id: '1', name: 'x' }); s.pledge('1', { target: 'stock', id: 'aspas', coins: 2000 }); s.now = () => S.ipoEnd; s.tick(); }
  assert.equal(many.m.k, few.m.k);
});
test('a team that reaches a main event is promoted, in the IPO and later', () => {
  const early = boot(), l = copy(); l.find((t) => t.team === 'Cloud9').tier = 'vct'; early.s.setRosters(l); assert.equal(team(early.s, 'Cloud9').tier, 'vct');
  const b = live(boot()); b.s.setRosters(l); b.clock.t += 6000; assert.equal(team(b.s, 'Cloud9').tier, 'vct'); assert.equal(b.s.lastSeq, (b.s.setRosters(l), b.s.lastSeq));
  b.s.setRosters(copy()); b.clock.t += 6000; assert.equal(team(b.s, 'Cloud9').tier, 'vct', 'never demoted'); assert.equal(b.s.admin('verify').same, true);
});
test('a new wave of qualifiers lists its teams without stopping; far too many at once still stops', () => {
  const b = live(boot()), wave = (n, x) => Array.from({ length: n }, (_, i) => ({ team: `${x}${i}`, region: 'EMEA', tier: 'qualifier', players: five(`${x}${i}-`) }));
  twice(b, [...copy(), ...wave(30, 'n')]); assert.ok(!b.s.m.roster.paused); assert.equal(team(b.s, 'n3').tier, 'qualifier'); b.clock.t += 25 * HOUR; b.s.tick(); assert.equal(b.s.m.stocks.get('n3-1').status, 'live');
  twice(b, [...copy(), ...wave(30, 'n'), ...wave(60, 'z')]); assert.ok(b.s.m.roster.paused); assert.equal(b.alerts.filter((a) => /are paused/.test(a)).length, 1);
});
test('changes in many qualifier teams go through; the same in VCT teams stops', () => {
  const change = (l, tier) => { l.filter((t) => t.tier === tier && t.players.length === 5).slice(0, 10).forEach((t, i) => { t.players[0] = { id: `new${i}`, name: `new${i}` }; }); return l; };
  const a = live(boot()); twice(a, change(copy(), 'qualifier')); assert.equal(a.s.m.swaps.size, 10); assert.ok(!a.s.m.roster.paused);
  const b = live(boot()); twice(b, change(copy(), 'vct')); assert.ok(b.s.m.roster.paused);
});
test('one bad qualifier team is skipped; a bad VCT team still stops the update', () => {
  const b = live(boot()), l = copy(); low(l)[3].players[0] = { id: 'a|b', name: 'x' }; low(l)[4].players[0] = { ...low(l)[5].players[0] }; l.push({ team: 'fine', region: 'EMEA', tier: 'qualifier', players: five('f') });
  twice(b, l); assert.ok(b.s.m.teams.has('fine')); assert.equal(b.alerts.filter((a) => /can't be used/.test(a)).length, 0); b.alerts.length = 0;
  const bad = copy(); bad.find((t) => t.tier === 'vct').players[0] = { id: 'a|b', name: 'x' }; b.s.setRosters(bad); assert.equal(b.alerts.length, 1);
});
test('logo colours come with the rosters: at the launch, for teams that join later, and when a logo changes', () => {
  const RED = ['#E6141E', '#ECE8E1'], BLUE = ['#143CDC', '#FFFFFF'], paint = (l, id, colours) => { l.find((t) => t.team === id).colours = colours; return l; }, colours = (s, id) => team(s, id).colours;
  const fresh = new Service({ sql: nodeSql(new DatabaseSync(':memory:')), now: () => S.ipoStart - HOUR }); fresh.setRosters(paint(copy(), 'T1', RED)); assert.deepEqual(colours(fresh, 'T1'), RED);
  const b = live(boot()), seq = () => b.s.lastSeq, l = () => paint(copy(), 'Chiiwa Gang', RED); assert.equal(colours(b.s, 'Chiiwa Gang'), null);
  b.s.setRosters(l()); assert.deepEqual(colours(b.s, 'Chiiwa Gang'), RED); const was = seq(); b.s.setRosters(l()); b.s.setRosters(copy()); assert.equal(seq(), was, 'nothing new, nothing stored'); assert.deepEqual(colours(b.s, 'Chiiwa Gang'), RED);
  b.s.setRosters(paint(copy(), 'Chiiwa Gang', BLUE)); assert.deepEqual(colours(b.s, 'Chiiwa Gang'), BLUE);
  twice(b, [...l(), { team: 'Late Five', region: 'EMEA', tier: 'qualifier', players: five('late'), colours: BLUE }]); assert.deepEqual(colours(b.s, 'Late Five'), BLUE);
  assert.equal(b.s.events({ type: 'team-changed' }).events.length, 3); assert.equal(b.s.admin('verify').same, true); assert.deepEqual(colours(b.make(), 'Late Five'), BLUE);
  const now = seq(); for (const bad of ['red', ['red', 'blue'], ['#E6141E'], ['#E6141E;}', '#FFFFFF'], [{}, null], 5]) b.s.setRosters(paint(l(), 'Cloud9', bad)); assert.equal(b.s.events({ type: 'team-changed' }).events.filter((e) => e.seq > now && e.data.id === 'Cloud9').length, 0);
});
test('pages and pictures draw a team in the colours it came with', async () => {
  const { teamLook, learnColours } = await import('../site/lib.js'), before = teamLook('Late Five').colour;
  learnColours([{ name: 'Late Five', colours: ['#E6141E', '#ECE8E1'] }, { name: 'Plain' }]);
  assert.notEqual(before, teamLook('Late Five').colour); assert.equal(teamLook('Late Five').second, '#ECE8E1');
  learnColours([]); assert.equal(teamLook('Late Five').colour, before);
});
test('official short names come with the rosters, also for teams already here, and stay when the source loses one', () => {
  const tag = (l, id, t) => { l.find((x) => x.team === id).tag = t; return l; }, b = live(boot()); assert.equal(team(b.s, 'Chiiwa Gang').tag, null);
  b.s.setRosters(tag(copy(), 'Chiiwa Gang', 'CG')); assert.equal(team(b.s, 'Chiiwa Gang').tag, 'CG'); const was = b.s.lastSeq;
  b.s.setRosters(copy()); b.s.setRosters(tag(copy(), 'Chiiwa Gang', '<b>')); assert.equal(team(b.s, 'Chiiwa Gang').tag, 'CG'); assert.equal(b.s.lastSeq, was);
  const fresh = new Service({ sql: nodeSql(new DatabaseSync(':memory:')), now: () => S.ipoStart - HOUR }); fresh.setRosters(tag(copy(), 'FNATIC', 'FNC')); assert.equal(team(fresh, 'FNATIC').tag, 'FNC');
  twice(b, [...tag(copy(), 'Chiiwa Gang', 'CG'), { team: 'Late Five', region: 'EMEA', tier: 'qualifier', players: five('late'), tag: 'L5' }]); assert.equal(team(b.s, 'Late Five').tag, 'L5');
  assert.equal(b.s.admin('verify').same, true); assert.equal(team(b.make(), 'Late Five').tag, 'L5');
});
