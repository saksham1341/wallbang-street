// The Worker in front of the market: what it may keep in the shared cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levels } from '../src/engine/company.mjs';
import { params } from '../src/engine/params.mjs';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(id, ctx, next) { return id === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true } : /\.(ttf|wasm)$/.test(id) ? { url: 'data:text/javascript,export default null', shortCircuit: true } : next(id, ctx); },
});
const { default: worker } = await import('../worker/index.js');

const NOW = Date.now(), MARKET = { season: 2027, now: NOW, phase: 'live', accounts: 1, dates: { ipoStart: NOW, pledgesLock: NOW, ipoEnd: NOW, open: NOW, end: NOW + 9e9 }, checkpoints: [], rules: { startCash: 10000, fee: 0.01, maxShares: 0.1, salary: 500, ownCoins: 500, pot: 0.3, potWin: 0.3, levels: levels(params), maxMove: 0.15, minOrder: 1, floor: 10 }, stocks: [], teams: [], swaps: [] };
const RECAP = { id: '1', name: 'Fan One', avatar: null, checkpoint: { id: 'kickoff', name: 'Kickoff', closedAt: NOW }, rank: 1, of: 2, gain: 0.1, start: 1, value: 2, trades: 1, picks: [] };
function setup() {
  const kept = new Map(), world = { shared: true, painted: 0 };
  globalThis.caches = { default: { match: async (r) => kept.get(r.url)?.clone(), put: async (r, res) => { kept.set(r.url, res); } } };
  const env = {
    ASSETS: { fetch: async () => new Response(fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8')) },
    MARKET: { idFromName: () => 1, get: () => ({ call: async (requests, name) => (name === 'market' ? { status: 200, body: MARKET } : name === 'recap' && world.shared ? { status: 200, body: RECAP } : { status: 409, body: { error: 'gone' } }) }) },
    PAINTER: { idFromName: () => 1, get: () => ({ paint: async () => { world.painted++; return new Uint8Array([1]); } }) },
  };
  const get = async (path) => { const waits = [], r = await worker.fetch(new Request(`https://site.example${path}`), env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); return r; };
  return { world, get, kept };
}
test('making a recap private works at once, in the API, on the page and in its picture', async () => {
  const { world, get, kept } = setup(), api = '/api/recap?id=kickoff-1', path = '/valorant/recap/kickoff-1', og = `/og${path}.png`;
  for (let i = 0; i < 2; i++) { assert.equal((await get(api)).status, 200); assert.match(await (await get(path)).text(), /Fan One/); const r = await get(og); assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-cache'); }
  assert.equal(world.painted, 1, 'the picture itself is drawn once');
  world.shared = false;
  assert.equal((await get(api)).status, 409); assert.doesNotMatch(await (await get(path)).text(), /Fan One/); assert.equal((await get(og)).status, 404);
  assert.ok([...kept.keys()].some((k) => k.includes('/api/market')), 'public answers are still kept');
});
test('one address asking too often is refused before it reaches the market; files and other addresses are not', async () => {
  let asked = 0; const refused = new Set(['1.1.1.1']), env = { DEV_LOGIN: 'on', ADDRESSES: { limit: async ({ key }) => ({ success: !refused.has(key) }) }, MARKET: { idFromName: () => 1, get: () => ({ call: async () => { asked++; return { status: 200, body: {} }; }, fetch: async () => { asked++; return new Response(null); }, login: () => { asked++; } }) } };
  const go = (path, ip) => worker.fetch(new Request(`https://x.test${path}`, { headers: { 'cf-connecting-ip': ip, upgrade: 'websocket' } }), env, { waitUntil() {} });
  for (const path of ['/api/market', '/api/live', '/api/me', '/auth/login', '/valorant']) { const r = await go(path, '1.1.1.1'); assert.equal(r.status, 429, path); assert.equal(r.headers.get('retry-after'), '10'); }
  assert.equal(asked, 0); assert.equal((await go('/api/market', '2.2.2.2')).status, 200); assert.equal(asked, 1);
});
test('the plain http address leads to the https one, except on the owner’s own machine', async () => {
  const { get } = setup(), go = (u) => worker.fetch(new Request(u), { DEV_LOGIN: 'on', MARKET: { idFromName: () => 1, get: () => ({ call: async () => ({ status: 200, body: {} }) }) } }, {});
  const r = await go('http://site.example/valorant?a=1'); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), 'https://site.example/valorant?a=1');
  assert.equal((await go('http://localhost:8790/api/market')).status, 200); assert.equal((await get('/valorant')).status, 200);
});
test('the calendar can say that rosters changed: the market reads them at once, but not over and over', async () => {
  const { Market } = await import('../worker/market.js'), m = Object.create(Market.prototype); let polls = 0; m.poll = async () => { polls++; };
  const env = { MARKET: { idFromName: () => 1, get: () => m } }, go = (method) => worker.fetch(new Request('https://site.example/api/rosters/changed', { method }), env, { waitUntil() {} });
  assert.equal((await go('POST')).status, 200); assert.equal(polls, 1);
  const again = await go('POST'); assert.equal(again.status, 429); assert.equal(again.headers.get('retry-after'), '20'); assert.equal(polls, 1);
  m.poked -= 20_000; assert.equal((await go('POST')).status, 200); assert.equal(polls, 2);
});
