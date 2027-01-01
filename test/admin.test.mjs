import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql, restore } from '../src/store.mjs';
import { validateLaunch } from '../src/rosters.mjs';
import { season as S } from '../src/engine/params.mjs';
import { checkInvariants } from '../src/engine/state.mjs';

const HOUR = 36e5, real = JSON.parse(fs.readFileSync(new URL('./fixtures/rosters-2026-12-31.json', import.meta.url))).teams;
const copy = () => structuredClone(real), team = (l, t) => l.find((x) => x.team === t);
function boot() { const clock = { t: S.ipoStart - HOUR }, alerts = [], sql = nodeSql(new DatabaseSync(':memory:')), s = new Service({ sql, now: () => clock.t, alert: (x) => alerts.push(x) }); return { clock, alerts, sql, s }; }
function live() {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR;
  for (let i = 0; i < 20; i++) { b.s.login({ id: `${i}`, name: `u${i}` }); b.s.pledge(`${i}`, { target: 'team', id: 'T1', coins: 3000 }); }
  b.clock.t = S.ipoEnd; b.s.tick(); b.clock.t = S.open; b.s.tick(); return b;
}
test('the real list is accepted; its gaps are only reported', () => {
  const r = validateLaunch(real); assert.deepEqual(r.problems, []); assert.ok(r.gaps.some((g) => g.includes('Gentle Mates')));
});
test('duplicates, odd ids and a half-empty list are problems', () => {
  const d = copy(); d[0].players[0] = d[1].players[0]; assert.ok(validateLaunch(d).problems[0].includes('twice'));
  const o = copy(); o[0].players[0].id = 'a|b'; assert.equal(validateLaunch(o).problems.length, 1);
  assert.equal(validateLaunch(real.slice(0, 20)).problems.length, 1);
  const b = boot(); b.s.setRosters(d); assert.equal(b.s.m.stocks.size, 0); assert.equal(b.alerts.length, 1);
});
test('before the IPO ends the list simply follows the source, pledges kept', () => {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; b.s.login({ id: '1', name: 'x' }); b.s.pledge('1', { target: 'stock', id: 'TenZ', coins: 100 });
  const l = copy(); team(l, 'T1').players[4] = { id: 'Newbie', name: 'Newbie' }; team(l, 'Gentle Mates').players.push({ id: 'Fifth', name: 'Fifth' }); l.push({ team: 'MIBR', region: 'Americas', players: [{ id: 'mm', name: 'mm' }] });
  b.s.setRosters(l); const m = b.s.market(), t = (id) => m.teams.find((x) => x.id === id);
  assert.ok(t('T1').players.includes('Newbie') && !t('T1').players.includes('TenZ')); assert.equal(t('Gentle Mates').players.length, 5); assert.ok(t('MIBR'));
  assert.equal(m.stocks.find((x) => x.id === 'TenZ').team, null); assert.equal(b.s.me('1').pledges[0].coins, 100);
});
test('a rename keeps the stock; the same nickname with another id is another stock', () => {
  const b = live(), l = copy(), p = team(l, 'T1').players.find((x) => x.id === 'TenZ'); p.name = 'Tenz2'; b.s.setRosters(l);
  assert.equal(b.s.market().stocks.find((x) => x.id === 'TenZ').name, 'Tenz2'); assert.ok(b.s.me('0').positions[0].players.some((x) => x.name === 'Tenz2'));
  assert.equal(new Set(b.s.market().stocks.map((x) => x.id)).size, b.s.market().stocks.length);
});
test('empty or broken answers change nothing', () => {
  const b = live(), n = b.s.m.stocks.size; for (const bad of [null, [], {}, [{ team: 'T1' }], [{ team: 'T1', players: [] }]]) b.s.setRosters(bad); b.clock.t += 7 * HOUR; b.s.setRosters(undefined); b.s.tick(); assert.equal(b.s.m.stocks.size, n); assert.equal(b.s.m.swaps.size, 0);
});
test('a live change waits 6 hours, then runs by itself to the end', () => {
  const b = live(), l = copy(); team(l, 'T1').players[4] = { id: 'Newbie', name: 'Newbie' };
  b.s.setRosters(l); b.clock.t += 5 * HOUR; b.s.setRosters(l); assert.equal(b.s.m.swaps.size, 0);
  b.clock.t += HOUR; b.s.setRosters(l); assert.equal(b.s.m.swaps.size, 1); assert.equal(b.s.market().swaps[0].in, 'Newbie');
  for (let i = 0; i < 25; i++) { b.clock.t += HOUR; b.s.setRosters(l); b.s.tick(); checkInvariants(b.s.m); }
  assert.equal(b.s.m.swaps.size, 0); assert.ok(b.s.market().teams.find((t) => t.id === 'T1').players.includes('Newbie')); assert.ok(b.s.me('0').positions[0].players.some((p) => p.id === 'Newbie'));
});
test('once it starts, a change to a listed player moves all the money at once; a team’s holders own the new player right away', () => {
  const b = live(), l = copy(), [x, y] = [team(l, 'T1').players[4], team(l, '100 Thieves').players[4]]; team(l, 'T1').players[4] = y; team(l, '100 Thieves').players[4] = x;
  const held = () => b.s.me('0').positions[0].players.map((p) => p.id); assert.ok(held().includes(x.id));
  b.s.setRosters(l); b.clock.t += 6 * HOUR; b.s.setRosters(l); const was = b.s.me('0').value; assert.equal(b.s.m.swaps.size, 2); b.s.tick();
  assert.equal(b.s.m.swaps.size, 0); assert.ok(held().includes(y.id) && !held().includes(x.id)); assert.equal(b.s.m.stocks.get(y.id).teamId, 'T1'); assert.ok(Math.abs(b.s.me('0').value / was - 1) < 0.01); checkInvariants(b.s.m); assert.equal(b.s.admin('verify').same, true);
});
test('going back to the old roster stops a running swap', () => {
  const b = live(), l = copy(); team(l, 'T1').players[4] = { id: 'Newbie', name: 'Newbie' };
  b.s.setRosters(l); b.clock.t += 6 * HOUR; b.s.setRosters(l); b.clock.t += 10 * HOUR; b.s.tick(); b.s.setRosters(copy());
  assert.ok([...b.s.m.swaps.values()].every((w) => w.status === 'cancelled')); b.clock.t += 24 * HOUR; b.s.tick(); assert.equal(b.s.m.swaps.size, 0); checkInvariants(b.s.m);
  assert.ok(b.s.market().teams.find((t) => t.id === 'T1').players.includes('TenZ'));
});
test('more than 6 teams changing at once pauses swaps and says so, until resumed', () => {
  const b = live(), l = copy(); l.filter((t) => t.players.length === 5).slice(0, 7).forEach((t, i) => { t.players[0] = { id: `n${i}`, name: `n${i}` }; });
  b.s.setRosters(l); b.clock.t += 6 * HOUR; b.s.setRosters(l); assert.equal(b.s.m.swaps.size, 0); assert.equal(b.alerts.filter((a) => /paused/i.test(a)).length, 1);
  b.s.admin('resume-swaps', {}); b.s.setRosters(l); assert.equal(b.s.m.swaps.size, 7);
});
test('a newly qualified team lists together', () => {
  const b = live(), l = [...copy(), { team: 'Fresh', region: 'EMEA', players: [1, 2, 3, 4, 5].map((i) => ({ id: `q${i}`, name: `q${i}` })) }];
  b.s.setRosters(l); b.clock.t += 6 * HOUR; b.s.setRosters(l); b.s.pledge('0', { target: 'team', id: 'Fresh', coins: 500 });
  b.clock.t += 24 * HOUR; b.s.tick(); const t = b.s.market().teams.find((x) => x.id === 'Fresh'); assert.equal(t.level, 100); assert.ok(b.s.me('0').positions.some((p) => p.id === 'Fresh')); checkInvariants(b.s.m);
});
test('admin tools', () => {
  const b = live(), s = b.s; s.admin('freeze-account', { id: '0', on: true }); assert.throws(() => s.order('0', { target: 'stock', id: 'TenZ', side: 'buy', coins: 5, clientId: 'q' }), (e) => e.code === 'frozen');
  s.admin('freeze-stock', { id: 'TenZ', on: true }); assert.throws(() => s.order('1', { target: 'stock', id: 'TenZ', side: 'buy', coins: 5, clientId: 'q' }), (e) => e.code === 'frozen');
  s.admin('exclude', { id: '2', on: true }); assert.ok(!s.boards().season.some((r) => r.id === '2'));
  s.admin('relabel', { id: 'TenZ', label: 'Player 12' }); const x = s.market().stocks.find((y) => y.name === 'Player 12'); assert.ok(x); assert.ok(!JSON.stringify([s.market(), s.me('1'), s.team('T1')]).includes('TenZ'));
  s.admin('move-checkpoint', { id: 'kickoff', closesAt: S.open + 5 * HOUR }); b.clock.t = S.open + 5 * HOUR; s.tick(); assert.equal(s.boards().closed[0].id, 'kickoff');
  assert.throws(() => s.admin('nope', {}), (e) => e.code === 'bad_request'); assert.throws(() => s.admin('freeze-account', { id: 'zz', on: true }), (e) => e.code === 'bad_request');
  S.checkpoints[0].closesAt = Date.parse('2027-02-10T00:00Z');
});
test('a backup restored elsewhere is the same market; a used one refuses it', () => {
  const b = live(); b.s.order('0', { target: 'team', id: 'T1', side: 'sell', fraction: 0.5, clientId: 'q' }); const dump = JSON.parse(JSON.stringify(b.s.backup())), sql = nodeSql(new DatabaseSync(':memory:'));
  restore(sql, dump); const c = new Service({ sql, now: () => b.clock.t }); checkInvariants(c.m); assert.deepEqual(c.me('0'), b.s.me('0')); assert.deepEqual([...c.m.legs].sort(), [...b.s.m.legs].sort());
  assert.throws(() => restore(sql, dump), /not empty/);
});
const change = (l, i) => { l.filter((t) => t.players.length === 5)[i].players[0] = { id: `n${i}`, name: `n${i}` }; };
test('changes trickling in over a day count together', () => {
  const b = live(), l = copy(); for (let i = 0; i < 7; i++) { change(l, i); b.s.setRosters(l); b.clock.t += HOUR; }
  for (let i = 0; i < 8; i++) { b.s.setRosters(l); b.clock.t += HOUR; }
  assert.equal(b.s.m.swaps.size, 6); assert.ok(b.s.m.roster.paused); assert.equal(b.alerts.filter((a) => /are paused/.test(a)).length, 1);
});
test('resuming lets through only the changes that were waiting then', () => {
  const b = live(), l = copy(); for (let i = 0; i < 7; i++) change(l, i); b.s.setRosters(l); b.clock.t += 6 * HOUR; b.s.setRosters(l); b.s.admin('resume-swaps', {}); b.s.setRosters(l); assert.equal(b.s.m.swaps.size, 7);
  for (let i = 7; i < 14; i++) change(l, i); b.s.setRosters(l); b.clock.t += 6 * HOUR; b.s.setRosters(l); assert.equal(b.s.m.swaps.size, 7); assert.ok(b.s.m.roster.paused);
  const c = live(); c.s.admin('resume-swaps', {}); c.s.setRosters(l); c.clock.t += 6 * HOUR; c.s.setRosters(l); assert.equal(c.s.m.swaps.size, 0);
});
test('odd names never get in, and a mass change during the IPO waits for the owner', () => {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; const has = (id) => b.s.m.stocks.has(id);
  for (const bad of ['a|b', 'x'.repeat(61), '']) { const l = copy(); l.push({ team: bad, region: 'EMEA', players: [{ id: 'zz', name: 'zz' }] }); b.s.setRosters(l); assert.ok(!has('zz')); }
  const l = copy(); for (let i = 0; i < 7; i++) change(l, i); b.s.setRosters(l); assert.ok(!has('n0')); assert.ok(b.alerts.some((a) => /paused/.test(a)));
  b.s.admin('resume-swaps', {}); b.s.setRosters(l); assert.ok(has('n0') && has('n6')); assert.deepEqual(b.s.m.roster.pending, {});
});
test('a second relabel still recognises the source\'s player, and the old name is nowhere in the log', () => {
  const b = live(), s = b.s; s.admin('relabel', { id: 'TenZ', label: 'Player 12' }); s.admin('relabel', { id: 'Player 12', label: 'Player 13' });
  s.setRosters(copy()); b.clock.t += 7 * HOUR; s.setRosters(copy()); s.tick(); assert.equal(s.m.swaps.size, 0); assert.ok(s.m.teams.get('T1').members.includes('Player 13'));
  assert.ok(!/TenZ|Player 12/.test(JSON.stringify(s.events({}).events))); assert.equal(s.admin('verify', {}).same, true); checkInvariants(s.m);
});
test('during the IPO, changes trickling in over a day count together', () => {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; const l = copy();
  for (let i = 0; i < 8; i++) { change(l, i); b.s.setRosters(l); b.clock.t += HOUR; }
  assert.ok(b.s.m.stocks.has('n5') && !b.s.m.stocks.has('n6')); assert.ok(b.s.m.roster.paused); assert.equal(b.alerts.filter((a) => /are paused/.test(a)).length, 1);
});
test('an approval covers exactly the roster that was waiting', () => {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; const l = copy(); for (let i = 0; i < 7; i++) change(l, i); b.s.setRosters(l);
  assert.equal(Object.keys(b.s.admin('roster', {}).pending).length, 7); b.s.admin('resume-swaps', {});
  l.filter((t) => t.players.length === 5)[0].players[1] = { id: 'other', name: 'other' }; b.s.setRosters(l); assert.ok(b.s.m.stocks.has('n1')); assert.ok(b.s.m.roster.allow.length === 0);
  const again = copy(); for (let i = 7; i < 14; i++) change(again, i); b.s.setRosters(again); assert.ok(b.s.m.roster.paused); b.s.setRosters(copy()); assert.equal(b.s.m.stocks.has('n8'), false);
  assert.ok(Object.keys(b.s.m.roster.pending).every((k) => !k.includes('n8'))); assert.equal(b.s.admin('verify', {}).same, true);
});
test('a new team whose players change waits its 6 hours again', () => {
  const b = live(), l = [...copy(), { team: 'Fresh', region: 'EMEA', players: [1, 2, 3, 4, 5].map((i) => ({ id: `q${i}`, name: `q${i}` })) }];
  b.s.setRosters(l); b.clock.t += 5 * HOUR; l.at(-1).players[0] = { id: 'q9', name: 'q9' }; b.s.setRosters(l); b.clock.t += HOUR; b.s.setRosters(l); assert.ok(!b.s.m.teams.has('Fresh'));
  b.clock.t += 5 * HOUR; b.s.setRosters(l); assert.ok(b.s.m.stocks.has('q9') && !b.s.m.stocks.has('q1'));
});
test('erasing a name also covers roster changes made or approved during the IPO', () => {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; const l = copy(); team(l, 'T1').players[0] = { id: 'aaNew', name: 'aaNew' }; b.s.setRosters(l);
  for (let i = 0; i < 9; i++) change(l, i); b.s.setRosters(l); assert.ok(b.s.m.roster.paused); b.s.admin('resume-swaps', {});
  for (const id of ['aaNew', 'TenZ']) if (b.s.m.stocks.has(id)) b.s.admin('relabel', { id, label: `zz ${id.length}` });
  const text = JSON.stringify([b.s.events({}).events, b.s.m.roster]); assert.ok(!/aaNew|TenZ/.test(text)); assert.equal(b.s.admin('verify', {}).same, true);
  b.s.setRosters(l); assert.ok(b.s.m.stocks.has('n8')); assert.deepEqual([b.s.m.roster.pending, b.s.m.roster.allow], [{}, []]);
});
// ---- the same person under another name
const swapIn = (l, i, was, id, name = id) => { l.flatMap((t) => t.players).forEach((p) => { if (p.id === was) { p.id = id; p.name = name; } }); return l; };
test('a page that only changed its spelling is the same player: no swap, no new IPO', () => {
  for (const make of [(id) => id.toUpperCase() === id ? id.toLowerCase() : id.toUpperCase(), (id) => `${id} (Chilean player)`]) {
    const b = live(); const was = b.s.m.stocks.keys().next().value, now = make(was), l = swapIn(copy(), 0, was, now, was);
    b.s.setRosters(l); b.clock.t += 7 * HOUR; b.s.setRosters(l); assert.equal(b.s.m.swaps.size, 0, `${was} is ${now}`); assert.equal(b.s.m.stocks.size, copy().flatMap((t) => t.players).length);
    assert.equal(b.s.events({ type: 'player-moved' }).events.length, 1); assert.equal(b.s.admin('verify').same, true);
  }
});
test('the owner hears of every roster change, and can say it is the same person under a new name', () => {
  const b = live(); b.alerts.length = 0; const was = b.s.m.stocks.keys().next().value, l = swapIn(copy(), 0, was, 'Fresh Nick');
  b.s.setRosters(l); assert.equal(b.alerts.length, 1); assert.match(b.alerts[0], /Fresh Nick/); assert.ok(b.alerts[0].includes(was)); b.s.setRosters(l); assert.equal(b.alerts.length, 1);
  assert.throws(() => b.s.admin('same-player', { id: 'no such player', now: 'Fresh Nick' })); assert.throws(() => b.s.admin('same-player', { id: was, now: [...b.s.m.stocks.keys()][3] }));
  b.s.admin('same-player', { id: was, now: 'Fresh Nick' }); b.s.setRosters(l); b.clock.t += 7 * HOUR; b.s.setRosters(l);
  assert.equal(b.s.m.swaps.size, 0); assert.equal(b.s.m.stocks.get(was).name, 'Fresh Nick'); assert.equal(b.s.admin('verify').same, true);
  b.s.admin('relabel', { id: was, label: 'Player 9' }); assert.ok(!JSON.stringify(b.s.events({ limit: 1e5 })).includes('Fresh Nick'), 'erasing covers the later name'); b.s.setRosters(l); assert.equal(b.s.m.stocks.get('Player 9').name, 'Player 9'); assert.equal(b.s.m.swaps.size, 0);
});
// ---- two people with one name
const two = () => { const b = live(), l = copy(), a = l.find((t) => t.players.length === 5 && b.s.m.teams.has(t.team)), was = a.players[0].id; a.players[0] = { id: `${was} (Brazilian player)`, name: was }; return { b, l, was, home: a.team, other: l.find((t) => t.team !== a.team && t.players.length === 5) }; };
const settle = (b, l) => { b.s.setRosters(l); b.clock.t += 7 * HOUR; b.s.setRosters(l); b.s.setRosters(l); };
test('a renamed player whose old name is still on a card that cannot be used does not send the market in circles', () => {
  const { b, l, was, home } = two(); l.push({ team: 'Messy', region: 'EMEA', tier: 'qualifier', players: [{ id: was, name: was }, { id: 'q1', name: 'q1' }, { id: 'q1', name: 'q1' }] });
  settle(b, l); assert.equal(b.s.events({ type: 'player-moved' }).events.length, 1); assert.equal(b.s.m.stocks.get(was).teamId, home); assert.equal(b.s.m.swaps.size, 0); assert.ok(!b.s.m.teams.has('Messy'));
});
test('someone new with the old name of a renamed player never becomes that player, whichever comes first', () => {
  for (const later of [true, false]) {
    const { b, l, was, home, other } = two(); if (later) settle(b, l); other.players[0] = { id: was, name: was }; b.alerts.length = 0; settle(b, l);
    assert.equal(b.s.m.stocks.get(was).teamId, home); assert.equal(b.s.m.swaps.size, 0); assert.equal(b.alerts.filter((a) => a.includes(other.team) && a.includes('add-swap')).length, 1); assert.equal(b.s.admin('verify').same, true);
  }
  const { b, l, was, home } = two(); settle(b, l); settle(b, copy()); assert.equal(b.s.m.stocks.get(was).teamId, home); assert.equal(b.s.m.swaps.size, 0, 'the wiki taking the brackets off again changes nothing');
});
test('the wiki writing a name with another first capital is the same player, also on another team: nobody’s coins are left behind', () => {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; b.s.login({ id: '1', name: 'x' });
  const l = copy(), from = l.find((t) => t.players.some((p) => /^[a-z]/.test(p.id))), p = from.players.find((x) => /^[a-z]/.test(x.id)), to = l.find((t) => t !== from && t.tier === from.tier), id = p.id, n = b.s.m.stocks.size;
  b.s.pledge('1', { target: 'stock', id, coins: 500 });
  from.players = from.players.filter((x) => x !== p); to.players.push({ id: id[0].toUpperCase() + id.slice(1), name: p.name }); b.s.setRosters(l);
  assert.equal(b.s.m.stocks.size, n); assert.equal(b.s.m.stocks.get(id).teamId, to.team); assert.equal(b.s.me('1').pledges[0].id, id);
});
test('until the IPO closes a team investment follows the lineup; money on a player stays, and so does everyone’s total', () => {
  const b = boot(); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; for (const id of ['1', '2']) b.s.login({ id, name: `x${id}` });
  b.s.pledge('1', { target: 'team', id: 'T1', coins: 500 }); b.s.pledge('1', { target: 'stock', id: 'TenZ', coins: 100 }); b.s.pledge('2', { target: 'team', id: 'LOUD', coins: 50 });
  const l = copy(), t1 = team(l, 'T1'); t1.players = [...t1.players.filter((p) => p.id !== 'TenZ'), { id: 'New1', name: 'New1' }, { id: 'New2', name: 'New2' }];
  const before = b.s.me('1'), loud = JSON.stringify(b.s.me('2')), on = (id) => b.s.market().stocks.find((x) => x.id === id).pledged; b.s.setRosters(l);
  assert.equal(on('TenZ'), 100); for (const p of t1.players) assert.ok(Math.abs(on(p.id) - 500 / 6) < 0.01, p.id);
  const now = b.s.me('1'); assert.equal(now.cash, before.cash); assert.deepEqual(now.pledges, before.pledges); assert.equal(JSON.stringify(b.s.me('2')), loud);
  const n = b.s.events({}).events.length; b.s.setRosters(l); assert.equal(b.s.events({}).events.length, n, 'nothing more to do'); assert.equal(b.s.admin('verify').same, true);
  b.clock.t = S.ipoEnd; b.s.tick(); assert.equal(b.s.me('1').positions.find((p) => p.target === 'team').players.length, 6);
});
test('a team counts everyone with coins in it or in any of its players, each once; those who left it no longer count for it', () => {
  const b = boot(), T1 = (x = b.s.market()) => x.teams.find((t) => t.id === 'T1'); b.s.setRosters(copy()); b.clock.t = S.ipoStart + HOUR; for (const id of ['1', '2', '3', '4']) b.s.login({ id, name: `x${id}` });
  const [p, q] = T1().players; b.s.pledge('1', { target: 'team', id: 'T1', coins: 500 }); b.s.pledge('1', { target: 'stock', id: p, coins: 50 }); b.s.pledge('2', { target: 'stock', id: p, coins: 50 }); b.s.pledge('2', { target: 'stock', id: q, coins: 50 }); b.s.pledge('3', { target: 'team', id: 'LOUD', coins: 50 });
  b.clock.t += 6000; assert.equal(T1().holders, 2); const on = (id) => b.s.market().stocks.find((x) => x.id === id).holders; assert.deepEqual([on(p), on(q), on(T1().players[2])], [2, 2, 1], 'players count those who came through the team, once');
  assert.ok(Array.isArray(b.s.pledge('3', { target: 'team', id: 'LOUD', coins: 60 }).pledges)); b.clock.t = S.ipoEnd; b.s.tick(); b.clock.t = S.open; b.s.tick(); assert.equal(T1().holders, 2);
  b.s.order('4', { target: 'stock', id: q, side: 'buy', coins: 100, clientId: 'c1' }); b.clock.t += 6000; assert.equal(T1().holders, 3);
});
