// What crawlers and chat apps get: heads, structured data, sitemap and image drawings, with hostile names in them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GAME, NAME } from '../site/config.js';
import { parseRoute, link } from '../site/lib.js';
import { questions } from '../site/faq.js';
import { describe, render, sitemap, robots, llms, imageRoute, esc } from '../worker/pages.js';
import { assetImage, homeImage, boardsImage, frontImage, recapImage, say } from '../worker/og.js';

const EVIL = '</script><script>alert(1)</script>"\'&$&$1]]>\u0000', ORIGIN = 'https://site.example', DAY = 864e5, NOW = Date.UTC(2027, 0, 20);
const shell = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const stock = (id, x) => ({ id, name: id, team: 'T1', region: 'Pacific', status: 'live', price: 12.5, openPrice: 10, change24h: 0.05, holders: 4, shorted: 0.1, pledged: 900, ...x });
const market = (phase = 'live') => ({ season: 2027, now: NOW, phase, accounts: 3, dates: { ipoStart: NOW + DAY, pledgesLock: NOW + 2 * DAY, ipoEnd: NOW + 3 * DAY, open: NOW + 4 * DAY, end: NOW + 90 * DAY }, checkpoints: [{ id: 'k', name: 'Kickoff', closesAt: NOW + 9 * DAY, closed: false }], rules: { startCash: 10000, fee: 0.01, maxShares: 0.1, earnStar: 0.2, earnNormal: 0.05, earnWin: 0.1, dropFlop: 0.1, dropDisaster: 0.3, maxMove: 0.15, minOrder: 1, floor: 10 },
  stocks: [stock('a'), stock('b', { change24h: -0.1 }), stock(EVIL, { team: EVIL, change24h: 0.2 })].map((s) => (phase === 'soon' || phase === 'ipo' ? { ...s, price: null, change24h: null } : s)), teams: [{ id: 'T1', name: 'T1', region: 'Pacific', players: ['a', 'b'], level: 104, change24h: 0.01, holders: 2, pledged: 5 }, { id: EVIL, name: EVIL, region: 'EMEA', players: [EVIL], level: 90, change24h: 0, holders: 0, pledged: 0 }], swaps: [] });
const boards = { season: [], closed: [], checkpoint: { id: 'k', name: 'Kickoff', closesAt: NOW + DAY, rows: [{ rank: 1, id: '1', name: EVIL, score: 0.1 }, { rank: 2, id: '2', name: 'b', score: -0.1 }, { rank: 3, id: '3', name: '日本🙂', score: 0 }] } };
const html = (path, m = market()) => { const route = parseRoute(path), page = describe(route, { market: m, boards, profile: { id: '1', name: EVIL, score: 0.1, rank: 1 }, recap: route.id === 'k-1' ? RECAP : null }); return { page, html: render(shell, route, page, ORIGIN, NOW) }; };
const RECAP = { id: '1', name: EVIL, avatar: null, checkpoint: { id: 'k', name: 'Kickoff', closedAt: NOW }, rank: 3, of: 12, gain: 0.342, trades: 4, picks: [{ target: 'stock', id: EVIL, side: 'long', profit: 400 }, { target: 'team', id: 'T1', side: 'short', profit: -20 }] };
const PATHS = [link('recap', 'k-1'), '/', GAME, link('player', 'a'), link('player', EVIL), link('team', 'T1'), link('team', EVIL), link('boards'), link('how'), link('portfolio'), link('profile', '1'), '/nope', link('player', 'gone')];
const lds = (s) => [...s.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((x) => JSON.parse(x[1]));
/** Enough of an XML check: every tag closed in order, every & an entity, no control characters. */
function wellFormed(xml) {
  const open = [];
  for (const [, close, name, self] of xml.replace(/<\?.*?\?>/g, '').matchAll(/<(\/?)([\w:]+)(?:\s+[\w:-]+="[^"<]*")*\s*(\/?)>/g)) if (close) assert.equal(open.pop(), name); else if (!self) open.push(name);
  assert.equal(open.length, 0); assert.doesNotMatch(xml, /&(?!#\d+;|amp;|lt;|gt;|quot;)/); assert.doesNotMatch(xml, /[\u0000-\u0008]/);
}

test('every page has a full, single, absolute head in every phase', () => {
  for (const phase of ['soon', 'ipo', 'closed', 'live', 'ended']) for (const path of PATHS) {
    const { html: s, page } = html(path, market(phase)), at = `${phase} ${path}`;
    for (const re of [/<title>[^<]+<\/title>/g, /name="description" content="[^"]{20,}"/g, /property="og:title"/g, /property="og:url" content="https:\/\/site\.example\//g, /property="og:image" content="https:\/\/site\.example\/og\/[^"]+\.png\?v=\d+"/g, /name="twitter:card" content="summary_large_image"/g, /name="theme-color"/g, /<h1>/g]) assert.equal(s.match(re)?.length, 1, `${at} ${re}`);
    assert.doesNotMatch(s, /%NAME%|%MARK%|%GAME%|<!--head|undefined|NaN/, at); assert.match(s, /not affiliated with Riot Games/);
    assert.equal(/rel="canonical"/.test(s), !page.noindex, at);
    assert.ok(imageRoute(new URL(s.match(/og:image" content="([^"]+)"/)[1].replace(/&#39;/g, "'").replace(/&amp;/g, '&')).pathname), at);
  }
});
test('hostile names stay text', () => {
  for (const path of PATHS) {
    const s = html(path).html;
    assert.doesNotMatch(s, /<script>alert|\u0000/, path);
    assert.equal(s.match(/<script\b/g).length, 1 + lds(s).length, path); // the app and the data blocks, nothing else
  }
  assert.ok(html(link('player', EVIL)).html.includes(esc(EVIL)), 'shown whole, $& included');
});
test('people and unknown pages stay out of search engines', () => {
  for (const p of [link('portfolio'), link('profile', '1'), '/nope']) assert.match(html(p).html, /<meta name="robots" content="noindex">/);
  for (const p of ['/nope', link('player', 'gone'), link('team', 'gone')]) assert.equal(html(p).page.status, 404);
  assert.ok(!html(link('boards')).page.body.includes('alert'), 'no account names in the ranks text');
});
test('structured data matches what the page says', () => {
  assert.deepEqual(lds(html('/').html).map((x) => [x['@type'], x.name, x.url]), [['WebSite', NAME, `${ORIGIN}/`]]);
  const how = lds(html(link('how')).html), faq = how.find((x) => x['@type'] === 'FAQPage'), body = html(link('how')).page.body;
  assert.equal(faq.mainEntity.length, questions(market()).length);
  for (const q of questions(market())) { assert.ok(body.includes(esc(q.q))); for (const t of q.a) assert.ok(body.includes(esc(t))); assert.ok(faq.mainEntity.some((x) => x.name === q.q && x.acceptedAnswer.text === q.a.join(' '))); }
  const trail = lds(html(link('player', 'a')).html).find((x) => x['@type'] === 'BreadcrumbList').itemListElement;
  assert.deepEqual(trail.map((x) => [x.position, x.name, x.item]), [[1, NAME, `${ORIGIN}/`], [2, 'Valorant', ORIGIN + GAME], [3, 'T1', ORIGIN + link('team', 'T1')], [4, 'a', ORIGIN + link('player', 'a')]]);
  assert.equal(lds(html(link('player', EVIL)).html)[0].itemListElement.at(-1).name, EVIL);
});
test('sitemap, robots and llms.txt', () => {
  const xml = sitemap(ORIGIN, market()), locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((x) => x[1]);
  wellFormed(xml); assert.equal(locs.length, 4 + 2 + 3); assert.equal(new Set(locs).size, locs.length);
  for (const l of locs) assert.notEqual(parseRoute(new URL(l.replace(/&#39;/g, "'").replace(/&amp;/g, '&')).pathname).page, 'lost');
  assert.doesNotMatch(xml, /profile|portfolio/); assert.match(robots(ORIGIN), /Sitemap: https:\/\/site\.example\/sitemap\.xml/);
  const t = llms(ORIGIN, market()); assert.ok(t.startsWith(`# ${NAME}\n`)); assert.match(t, /What makes a player’s price go up or down\?/); assert.doesNotMatch(t, /[^\\]<script|\u0000/);
});
test('images: every phase draws, whatever the names', () => {
  const all = [frontImage(), boardsImage(boards), boardsImage({ ...boards, checkpoint: null }), boardsImage({ season: [], checkpoint: null, closed: [{ name: 'C', rows: [], season: boards.checkpoint.rows }] })];
  for (const phase of ['soon', 'ipo', 'closed', 'live', 'ended']) { const m = market(phase); all.push(homeImage(m)); for (const x of m.stocks) all.push(assetImage({ kind: 'player', x, teamName: x.team, phase, points: [[1, 10], [2, 12], [3, NaN]] })); for (const x of m.teams) all.push(assetImage({ kind: 'team', x, teamName: x.name, phase, points: [] })); }
  for (const svg of all) { wellFormed(svg); assert.doesNotMatch(svg, /<script|undefined|NaN/); assert.match(svg, /not affiliated with Riot Games/); }
  assert.equal(say('日本🙂'), ''); assert.match(boardsImage(boards), />Player 3</);
});
test('image addresses', () => {
  assert.equal(imageRoute('/og/front.png').page, 'front'); assert.equal(imageRoute(`/og${GAME}.png`).page, 'home');
  assert.deepEqual(imageRoute(`/og${link('player', 'a.b/c')}.png`), { page: 'player', id: 'a.b/c' });
  for (const p of ['/og/', '/og/x.png', `/og${link('profile', '1')}.png`, `/og${link('portfolio')}.png`, `/og${GAME}`]) assert.equal(imageRoute(p), null, p);
});
test('a shared recap has its own preview; a private one gives nothing away', () => {
  const names = new Map([[EVIL, EVIL], ['T1', 'T1']]), svg = recapImage(RECAP, names); wellFormed(svg); assert.doesNotMatch(svg, /<script/); assert.match(svg, /\+34%/);
  for (const r of [{ ...RECAP, picks: [], rank: null, gain: -0.5, name: '🙂' }, { ...RECAP, gain: 0 }]) wellFormed(recapImage(r, names));
  const hidden = html(link('recap', 'k-2')); assert.equal(hidden.page.noindex, true); assert.doesNotMatch(hidden.page.body + hidden.page.title, /k-2/); assert.deepEqual(imageRoute(`/og${link('recap', 'k-1')}.png`), { page: 'recap', id: 'k-1' });
  assert.equal(html(link('recap', 'k-1')).page.noindex, true);
});
test('the shell links the Discord server in the menu and the footer', async () => {
  const { readFileSync } = await import('node:fs'), { dress } = await import('../worker/pages.js'), { DISCORD } = await import('../site/config.js');
  const html = dress(readFileSync(new URL('../site/index.html', import.meta.url), 'utf8')); assert.match(DISCORD, /^https:\/\/discord\.gg\/\w+$/); assert.equal(html.split(`href="${DISCORD}"`).length, 3); assert.ok(!html.includes('%DISCORD%'));
});
test('what a match did for a player says both parts', async () => {
  const { resultWords } = await import('../site/lib.js'), r = { earnStar: 0.2, earnNormal: 0.05, earnWin: 0.1, dropFlop: 0.1, dropDisaster: 0.3 }, say = (result, won) => resultWords({ result, won }, r).join(': ');
  for (const [result, won, text] of [['star', true, 'Popped off: Price +30%, wallet +30%'], ['star', false, 'Popped off: Price +20%, wallet +20%'], ['quiet', true, 'Normal game: Price +15%, wallet +15%'], ['quiet', false, 'Normal game: Price +5%, wallet +5%'], ['flop', true, 'Flop: Wallet +10%'], ['flop', false, 'Flop: Price −10%'],
    ['disaster', true, 'Disaster: Price −20%, wallet +10%'], ['disaster', false, 'Disaster: Price −30%'], [null, true, 'Won: Price +10%, wallet +10%'], [null, false, 'No stats: ']]) assert.equal(say(result, won), text);
});
