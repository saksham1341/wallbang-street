// The site's logic that must not break quietly: untrusted names, addresses, numbers, and never ordering twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../site/lib.js';
import { GAME } from '../site/config.js';
import { OrderSender, Quoter, newId } from '../site/order.js';

const EVIL = '<img src=x onerror=alert(1)>"\'&</script>';
/** The few DOM calls h() uses. */
class Node { constructor(tag) { this.nodeType = 1; this.tag = tag; this.kids = []; this.attrs = {}; this.on = {}; this.vars = {}; this.style = { setProperty: (k, v) => { this.vars[k] = v; } }; } append(x) { this.kids.push(x); } setAttribute(k, v) { this.attrs[k] = v; } addEventListener(k, f) { this.on[k] = f; } replaceChildren() { this.kids = []; } }
globalThis.document = { createElement: (t) => new Node(t), createElementNS: (_, t) => new Node(t), createTextNode: (text) => ({ nodeType: 3, text }) };

test('names only ever become text nodes', () => {
  const el = L.h('p.who', { title: EVIL }, 'hi ', EVIL, [EVIL, null, false], L.h('b', EVIL));
  assert.deepEqual(el.kids.slice(0, 3).map((k) => [k.nodeType, k.text]), [[3, 'hi '], [3, EVIL], [3, EVIL]]);
  assert.equal(el.kids[3].kids[0].text, EVIL); assert.equal(el.attrs.title, EVIL); assert.equal(el.attrs.class, 'who');
  L.fill(el, EVIL); assert.deepEqual(el.kids, [{ nodeType: 3, text: EVIL }]);
});
test('no markup, script addresses or string handlers get through', () => {
  for (const k of ['innerHTML', 'outerHTML', 'srcdoc']) assert.throws(() => L.h('p', { [k]: 'x' }));
  for (const href of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'http://plain.example']) assert.throws(() => L.h('a', { href }), href);
  assert.throws(() => L.h('p', { onclick: 'alert(1)' }));
  for (const href of ['/how', '#x', 'https://vct.sxm.li/']) assert.equal(L.h('a', { href }).attrs.href, href);
});
test('no page code writes HTML', () => {
  const dir = new URL('../site/', import.meta.url), files = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 10);
  for (const f of files.filter((x) => x !== 'lib.js')) assert.doesNotMatch(fs.readFileSync(new URL(f, dir), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|eval\(/, f);
});

test('ids survive the trip through an address', () => {
  for (const id of ['Ray (Korean player)', 'a/b?c#d', '100%', 'Leviatán', EVIL, '日本', ' x ']) for (const page of ['player', 'team', 'profile']) assert.deepEqual(L.parseRoute(L.link(page, id)), { page, id });
  assert.equal(L.link('player', 'a/b'), `${GAME}/player/a%2Fb`);
  assert.equal(L.api('stock', 'a&b=c'), '/api/stock?id=a%26b%3Dc');
  assert.equal(L.calendarTeam(2027, 'Paper Rex'), 'https://vct.sxm.li/#2027/team/Paper%20Rex');
});
test('addresses', () => {
  assert.equal(L.parseRoute('/').page, 'front'); assert.equal(L.parseRoute(GAME).page, 'home'); assert.equal(L.parseRoute(`${GAME}/how`).page, 'how');
  for (const p of ['', '/x', '/how', `${GAME}x`, `${GAME}/`, `${GAME}/nope`, `${GAME}/player`, `${GAME}/player/`, `${GAME}/player/%E0%A4%A`, `${GAME}/how/x`, `${GAME}/constructor`]) assert.equal(L.parseRoute(p).page, 'lost', p);
  for (const r of [{ page: 'front', id: null }, { page: 'home', id: null }, { page: 'boards', id: null }, { page: 'team', id: 'a b' }]) assert.deepEqual(L.parseRoute(L.pathOf(r)), r);
  assert.equal(L.oldHash('#/player/a%2Fb'), `${GAME}/player/a%2Fb`); assert.equal(L.oldHash('#/'), GAME);
  for (const x of ['', '#what', '#//evil.example']) assert.equal(L.oldHash(x), null);
});
test('avatars only come from Discord, and only for clean ids', () => {
  assert.equal(L.avatarUrl({ id: '7', avatar: 'a_1f' }), 'https://cdn.discordapp.com/avatars/7/a_1f.png?size=64');
  for (const who of [null, { id: '7', avatar: null }, { id: '7/../x', avatar: 'a' }, { id: '7', avatar: '../x' }]) assert.equal(L.avatarUrl(who), null);
});

test('numbers read well', () => {
  assert.deepEqual([9950.4, 12.5, 0, -46.96, -0.001, null, NaN].map(L.coins), ['9,950', '12.5', '0', '−46.96', '0', '–', '–']);
  assert.equal(L.cash(262.99), '262'); assert.equal(L.price(11.184), '11.18'); assert.equal(L.price(10), '10.00');
  assert.deepEqual([0.032, -0.05, 0.0001, null, 12].map((x) => L.change(x).text), ['▲ 3.2%', '▼ 5.0%', '0%', '–', '▲ 1,200%']);
  assert.equal(L.change(-0.05).words, 'down 5.0%'); assert.equal(L.signed(-2.22), '−2.22'); assert.equal(L.signed(5), '+5');
  assert.equal(L.percent(0.01), '1%'); assert.equal(L.percent(0.25), '25%'); assert.equal(L.count(1, 'backer'), '1 backer');
});
test('typed amounts: rounded down, unclear ones refused', () => {
  assert.equal(L.typed('1,500'), 1500); assert.equal(L.typed('12.349'), 12.34); assert.equal(L.typed('0.29'), 0.29);
  for (const x of ['', 'abc', '-5', '1e9', '1.2.3', '.']) assert.ok(Number.isNaN(L.typed(x)), x);
});
test('countdowns switch from days to seconds on the last day', () => {
  assert.deepEqual(L.countdown(90061000).map((x) => x[0]), [1, 1, 1]); assert.deepEqual(L.countdown(3661000).map((x) => x[0]), [1, 1, 1]); assert.deepEqual(L.countdown(-5).map((x) => x[0]), [0, 0, 0]);
});
test('a pledge can go as high as coins and the per-player limit allow', () => {
  const rules = { startCash: 10000, maxOnePlayer: 0.25 }, playersOf = () => ['a', 'b'], base = { rules, playersOf };
  assert.equal(L.pledgeMax({ ...base, cash: 10000, pledges: [], target: 'stock', id: 'a', players: ['a'] }), 2500);
  assert.equal(L.pledgeMax({ ...base, cash: 9000, pledges: [{ target: 'team', id: 'T', coins: 1000 }], target: 'stock', id: 'a', players: ['a'] }), 2000);
  assert.equal(L.pledgeMax({ ...base, cash: 100, pledges: [{ target: 'stock', id: 'a', coins: 700 }], target: 'stock', id: 'a', players: ['a'] }), 800);
});
test('a team order shows as one line, separate orders do not', () => {
  const t = (x) => ({ at: 1, who: { id: '7', name: 'x' }, side: 'buy', reason: 'order', teamId: null, coins: 10, ...x });
  const g = L.groupTrades([t({ teamId: 'T', stockId: 'a' }), t({ teamId: 'T', stockId: 'b' }), t({ stockId: 'a' }), t({ stockId: 'a' })]);
  assert.deepEqual(g.map((x) => [x.coins, x.players]), [[20, 2], [10, 1], [10, 1]]);
});

const lost = () => Object.assign(new Error('gone'), { network: true });
test('after a lost connection the very same order is sent again', async () => {
  const sent = []; let fail = 2, n = 0;
  const s = new OrderSender(async (o) => { sent.push(o); if (fail-- > 0) throw lost(); return 'done'; }, () => `id${++n}`);
  await assert.rejects(s.send({ coins: 100, expect: [1] })); await assert.rejects(s.send({ coins: 999 }));
  assert.equal(await s.send(), 'done');
  assert.deepEqual(sent, Array(3).fill({ coins: 100, expect: [1], clientId: 'id1' }));
  await s.send({ coins: 5 }); assert.equal(sent[3].clientId, 'id2');
});
test('a refused order is over: the next one gets a new id', async () => {
  const sent = []; const s = new OrderSender(async (o) => { sent.push(o); throw new Error('slippage'); });
  await assert.rejects(s.send({ coins: 1 })); await assert.rejects(s.send({ coins: 1 }));
  assert.notEqual(sent[0].clientId, sent[1].clientId); assert.equal(s.unsure, null); assert.ok(newId().length >= 32 && newId().length <= 64);
});
test('pressing twice sends once', async () => {
  let n = 0, open; const s = new OrderSender(() => { n++; return new Promise((r) => { open = r; }); });
  const first = s.send({}); assert.equal(await s.send({}), null); open('ok'); assert.equal(await first, 'ok'); assert.equal(n, 1);
});
test('only the newest quote is shown', async () => {
  const shown = [], waits = { a: 30, b: 1 }, q = new Quoter((x) => new Promise((r) => { setTimeout(() => r(x), waits[x]); }), (v) => shown.push(v), 1), sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
  q.change('a'); await sleep(10); q.change('b'); await sleep(60); assert.deepEqual(shown, ['b']);
  q.change('a'); await sleep(10); q.change(null); await sleep(50); assert.deepEqual(shown, ['b']);
});
test('team colours come with the teams, and every card stays readable', async () => {
  const { teamLook, contrast, learnColours } = await import('../site/lib.js'), teams = JSON.parse((await import('node:fs')).readFileSync(new URL('./fixtures/rosters-2027-with-qualifiers.json', import.meta.url))).teams;
  learnColours(teams.map((t) => ({ name: t.team, colours: t.colours }))); assert.deepEqual(teams.filter((t) => t.tier === 'vct' && !t.colours).map((t) => t.team), ['A Team', 'Mix My Miks']); // no page on the wiki
  for (const n of [...teams.map((t) => t.team), 'Somebody New', '', '__proto__', 'constructor']) { const l = teamLook(n); assert.match(l.colour, /^#[0-9A-F]{6}$/); assert.ok(contrast(l.colour, l.on) >= 4.5, `${n} ${l.colour} ${contrast(l.colour, l.on)}`); }
  assert.equal(teamLook('LOUD').colour, '#13FD00'); assert.equal(teamLook('LOUD').on, '#0F1923'); assert.equal(teamLook('YFP').on, '#FFFFFF');
});
test('a team shows its official short name, else letters from its name', async () => {
  const { teamLook, learnColours } = await import('../site/lib.js'); learnColours([{ name: 'FNATIC', colours: null, tag: 'FNC' }, { name: 'Paper Rex', colours: ['#ECE8E1', '#0B0B0D'], tag: 'PRX' }, { name: 'Gen.G Esports', colours: ['#D2B984', '#0B0B0D'], tag: null }]);
  assert.deepEqual(['FNATIC', 'Paper Rex', 'Gen.G Esports', 'Sentinels'].map((n) => teamLook(n).mono), ['FNC', 'PRX', 'GG', 'SEN']); assert.equal(teamLook('Paper Rex').colour, '#ECE8E1'); learnColours([]);
});
test('teams are found by their letters, and an exact match comes first', async () => {
  const { search, lettersOf, lettersFirst, learnColours } = await import('../site/lib.js'); learnColours([{ name: 'Gentle Mates', tag: 'M8' }, { name: 'Team Heretics', tag: 'TH' }, { name: 'KRÜ Esports', tag: 'KRÜ' }]);
  const found = (q, n) => search(q)(n, lettersOf(n)); assert.ok(found('m8', 'Gentle Mates')); assert.ok(found('kru', 'KRÜ Esports')); assert.ok(!found('m8', 'Team Heretics')); assert.ok(found('', 'Anyone'));
  assert.deepEqual(['100 Thieves', 'Team Heretics', 'Xth'].sort(lettersFirst('th')), ['Team Heretics', '100 Thieves', 'Xth']); assert.deepEqual(['B', 'A'].sort(lettersFirst('')), ['B', 'A']); assert.equal(lettersOf(null), ''); assert.equal(lettersFirst('?')(null, 'A'), 0); learnColours([]);
});
