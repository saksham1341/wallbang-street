// Routes: /auth/* logs in, /api/* is answered by the market object, files in site/ are served without running this, and
// every other address is a page: site/index.html with its own head and summary (pages.js), or a preview image (og.js).
// The API is described in docs/api.md.
import { handleAuth, sessionAccount, sameOrigin } from './auth.js';
import { parseRoute, pathOf, learnColours } from '../site/lib.js';
import { describe, render, dress, robots, sitemap, llms, imageRoute } from './pages.js';
import { assetImage, frontImage, homeImage, boardsImage, recapImage } from './og.js';
import { server, arrivals } from './discord.js';
export { Market } from './market.js';
export { Painter } from './painter.js';

const EVERY_MINUTE = '* * * * *'; // wrangler.jsonc: who joined the Discord server; the other one reads the rosters
const json = (v, status = 200, headers = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', ...headers } });
const PUBLIC = { '/api/market': 5, '/api/stock': 10, '/api/team': 10, '/api/boards': 60, '/api/profile': 30, '/api/recap': 0 }; // seconds in the edge cache; a recap's owner can take it back, so it is asked for every time

// Requests this Worker has answered itself since it last asked the market, which counts them all.
let seen = 0;
const take = () => { const n = seen; seen = 0; return n; };

/** Is this login one of the owner's? */
const isAdmin = (who, env) => Boolean(who) && String(env.ADMIN_IDS || '').split(',').map((s) => s.trim()).includes(who.id);

/** One public API answer, from this data centre's cache when it's fresh enough. */
async function publicAnswer(name, id, origin, env) {
  const path = `/api/${name}`, keyed = new Request(`${origin}${path}${id && `?id=${encodeURIComponent(id)}`}`), cache = env.DEV_LOGIN === 'on' || !PUBLIC[path] ? null : caches.default;
  const hit = await cache?.match(keyed);
  if (hit) return new Response(hit.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  const { status, body } = await env.MARKET.get(env.MARKET.idFromName('main')).call(take(), name, ...(id ? [id] : [])), res = json(body, status);
  if (res.ok && cache) { const kept = new Response(res.clone().body, res); kept.headers.set('cache-control', `public, max-age=${PUBLIC[path]}`); await cache.put(keyed, kept); }
  return res;
}

const PAGE_KEPT = 60, IMAGE_KEPT = 600; // seconds in the edge cache; also how long an erased name can linger
const SAFE = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "default-src 'self'; img-src 'self' data: https://cdn.discordapp.com; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const FILES = { '/robots.txt': [robots, 'text/plain'], '/sitemap.xml': [sitemap, 'application/xml'], '/llms.txt': [llms, 'text/plain'] };
/** The site's public address: the SITE_ORIGIN setting, else the address asked for. */
function originOf(url, env) { try { const u = new URL(env.SITE_ORIGIN); if (/^https?:$/.test(u.protocol)) return u.origin; } catch { /* not set */ } return url.origin; }

/** Pages, preview images, robots.txt and the like, for crawlers and first visits. */
async function page(req, url, env, ctx) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) return new Response(null, { status: 301, headers: { location: url.pathname.replace(/^\/+/, '/').replace(/\/+$/, '') || '/' } });
  const image = imageRoute(url.pathname), file = FILES[url.pathname], route = image || parseRoute(url.pathname), origin = originOf(url, env), lost = route.page === 'lost' && !file;
  // one entry per real address, whatever the query or spelling; the asked-for host is part of it, so hosts never mix
  const key = lost ? null : new Request(`${url.origin}/__kept${image ? '/og' : ''}${file ? url.pathname : pathOf(route)}`), personal = route.page === 'recap', cache = env.DEV_LOGIN === 'on' || lost || (personal && !image) ? null : caches.default;
  const reply = (res) => { const out = new Response(req.method === 'HEAD' ? null : res.body, res); for (const [k, v] of Object.entries({ ...SAFE, 'cache-control': image && !personal ? `public, max-age=${IMAGE_KEPT}` : 'no-cache' })) out.headers.set(k, v); return out; };
  const read = async (name, id = '') => { const r = await publicAnswer(name, id, url.origin, env); if (r.ok) return r.json(); if (r.status < 500) return null; throw new Error(`${name}: ${r.status}`); };
  let recap = null;
  if (personal) try { recap = await read('recap', route.id); if (image && !recap) return new Response('Not found', { status: 404, headers: { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } }); } catch (e) { console.error('recap', e.message); if (image) return new Response('Try again in a moment', { status: 503, headers: { 'retry-after': '30' } }); }
  const hit = await cache?.match(key); // a recap's picture only gets here while it is shared
  if (hit) return reply(hit);

  const shell = async () => (await env.ASSETS.fetch(new Request(`${url.origin}/`))).text();
  const reading = (type) => ({ 'content-type': `${type}; charset=utf-8` });
  let made;
  try {
    const market = await read('market');
    if (file) made = new Response(file[0](origin, market), { headers: reading(file[1]) });
    else if (image) {
      learnColours(market.teams);
      const team = route.page === 'team', x = recap || route.id && route.page !== 'recap' && (team ? market.teams : market.stocks).find((t) => t.id === route.id);
      if (route.id && !x) return new Response('Not found', { status: 404, headers: { 'x-robots-tag': 'noindex' } });
      const svg = route.page === 'front' ? frontImage() : route.page === 'home' ? homeImage(market) : recap ? recapImage(recap, new Map([...market.stocks, ...market.teams].map((t) => [t.id, t.name]))) : route.page === 'boards' ? boardsImage(await read('boards'))
        : assetImage({ kind: route.page, x, teamName: team ? x.name : market.teams.find((t) => t.id === x.team)?.name, phase: market.phase, points: ['live', 'ended'].includes(market.phase) ? (await read(team ? 'team' : 'stock', route.id))?.points : [] });
      made = new Response(await env.PAINTER.get(env.PAINTER.idFromName('main')).paint(svg), { headers: { 'content-type': 'image/png', 'x-robots-tag': 'noindex' } });
    } else {
      const about = describe(route, { market, boards: route.page === 'boards' ? await read('boards') : null, profile: route.page === 'profile' ? await read('profile', route.id) : null, recap });
      made = new Response(render(await shell(), route, about, origin, Date.now()), { status: about.status || 200, headers: { ...reading('text/html'), ...(about.noindex ? { 'x-robots-tag': 'noindex' } : {}) } });
    }
  } catch (e) {
    console.error('page', url.pathname, e.message);
    if (image || file) return new Response('Try again in a moment', { status: 503, headers: { 'retry-after': '30' } });
    return reply(new Response(dress(await shell()), { status: 503, headers: { ...reading('text/html'), 'retry-after': '30' } })); // the plain app says what's wrong and retries
  }
  if (cache && made.ok) { const kept = new Response(made.clone().body, made); kept.headers.set('cache-control', `public, max-age=${image ? IMAGE_KEPT : PAGE_KEPT}`); ctx.waitUntil(cache.put(key, kept)); }
  return reply(made);
}

export default {
  async fetch(req, env, ctx) {
    seen++;
    const url = new URL(req.url), market = env.MARKET.get(env.MARKET.idFromName('main'));
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) { url.protocol = 'https:'; return new Response(null, { status: 301, headers: { location: url.href } }); }
    // per address, counted by Cloudflare in each data centre; keeps a flood away from the market, though it still counts as requests
    const from = req.headers.get('cf-connecting-ip');
    if (from && env.ADDRESSES && !(await env.ADDRESSES.limit({ key: from })).success) return json({ error: 'busy', message: 'Too many requests. Try again in a moment.' }, 429, { 'retry-after': '10' });
    if (url.pathname.startsWith('/auth/')) return handleAuth(req, env, { login: (a) => market.login(a), known: (id) => market.known(id), nameTaken: (name) => market.nameTaken(name) });
    if (/^\/admin(\/|$)/.test(url.pathname) && req.method === 'GET' && isAdmin(await sessionAccount(req, env), env)) { const file = (await import('./adminpage.js')).adminFile(url.pathname, SAFE); if (file) return file; } // everyone else: no such page
    if (!url.pathname.startsWith('/api/')) return page(req, url, env, ctx);
    if (url.pathname === '/api/live') return req.headers.get('upgrade') === 'websocket' ? market.fetch(req) : json({ error: 'bad_request', message: 'WebSocket only.' }, 400);
    if (url.pathname.startsWith('/api/dev/')) {
      if (env.DEV_LOGIN !== 'on' || url.hostname !== 'localhost' || req.method !== 'POST') return json({ error: 'not_found', message: 'Not found.' }, 404);
      return json(await market.dev(await req.json()));
    }
    const answer = async (name, ...args) => { const { status, body } = await market.call(take(), name, ...args); return json(body, status); };
    if (req.method === 'GET' && url.pathname in PUBLIC) return publicAnswer(url.pathname.slice(5), url.searchParams.get('id') || '', url.origin, env);
    if (req.method === 'POST' && url.pathname === '/api/rosters/changed') return (await market.poke()) ? json({ ok: true }) : json({ error: 'busy', message: 'Just looked.' }, 429, { 'retry-after': '20' });
    const who = await sessionAccount(req, env);
    if (req.method === 'GET' && url.pathname === '/api/me') return who ? (isAdmin(who, env) ? ((r) => json(r.status === 200 ? { ...r.body, admin: true } : r.body, r.status))(await market.call(take(), 'me', who.id)) : answer('me', who.id)) : json({ error: 'login', message: 'Log in first.' }, 401);
    if (req.method === 'GET' && url.pathname === '/api/mine') return who ? answer('mine', who.id, url.searchParams.get('id') || '') : json({ error: 'login', message: 'Log in first.' }, 401);
    if (req.method === 'GET' && url.pathname === '/api/wallet') { const part = url.searchParams.get('part'); return who ? answer('wallet', who.id, /^\d{1,6}$/.test(part ?? '') ? Number(part) : null) : json({ error: 'login', message: 'Log in first.' }, 401); }
    if (req.method === 'POST' && ['/api/order', '/api/quote', '/api/pledge', '/api/share'].includes(url.pathname)) {
      if (!sameOrigin(req)) return json({ error: 'forbidden', message: 'Not from here.' }, 403);
      if (!who) return json({ error: 'login', message: 'Log in first.' }, 401);
      if (Number(req.headers.get('content-length') ?? Infinity) > 4096) return json({ error: 'bad_request', message: 'Too long.' }, 400); // no length given counts as too long
      let body; try { body = await req.json(); } catch { return json({ error: 'bad_request', message: 'Not JSON.' }, 400); }
      return answer(url.pathname.slice(5), who.id, body);
    }
    // the owner's tools (docs/admin.md); anyone else gets the same answer as for a wrong address
    if (url.pathname.startsWith('/api/admin/') && isAdmin(who, env)) {
      if (req.method === 'GET' && url.pathname === '/api/admin/backup') return answer('backup', Number(url.searchParams.get('after')) || 0);
      const sheet = req.method === 'GET' && url.pathname.match(/^\/api\/admin\/(overview|people|person|log|rosters|matches|season|names)$/)?.[1]; if (sheet) return answer('desk', sheet, Object.fromEntries(url.searchParams));
      if (req.method === 'GET' && url.pathname === '/api/admin/events') { const q = Object.fromEntries(url.searchParams); return answer('events', { type: q.type, by: q.by, about: q.about, before: Number(q.before) || null, limit: Math.min(Number(q.limit) || 200, 1000) }); }
      if (req.method === 'POST' && sameOrigin(req)) { let body; try { body = await req.json(); } catch { return json({ error: 'bad_request', message: 'Not JSON.' }, 400); } const own = url.pathname === '/api/admin/read-rosters' ? await market.readRosters() : url.pathname === '/api/admin/post' ? await market.say(body?.text, who.id) : null; if (own) return json(own.body, own.status); return url.pathname === '/api/admin/restore' ? answer('restore', body) : answer('admin', url.pathname.slice(11), body || {}, who.id); }
    }
    return json({ error: 'not_found', message: 'Not found.' }, 404);
  },
  async scheduled({ cron }, env) {
    const market = env.MARKET.get(env.MARKET.idFromName('main'));
    if (cron !== EVERY_MINUTE) return market.poll();
    const ids = server(env) ? await arrivals(env) : []; if (ids.length) await market.greet(ids); // the market itself can sleep on
  },
};
