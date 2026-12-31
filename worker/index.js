// Routes: /auth/* logs in, /api/* is answered by the market object, everything else is the static site (site/).
// The API is described in docs/api.md.
import { handleAuth, sessionAccount, sameOrigin } from './auth.js';
export { Market } from './market.js';

const json = (v, status = 200, headers = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const PUBLIC = { '/api/market': 5, '/api/stock': 10, '/api/team': 10, '/api/boards': 60, '/api/profile': 30 }; // seconds in the edge cache

export default {
  async fetch(req, env) {
    const url = new URL(req.url), market = env.MARKET.get(env.MARKET.idFromName('main'));
    if (url.pathname.startsWith('/auth/')) return handleAuth(req, env, { login: (a) => market.login(a) });
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (url.pathname === '/api/live') return req.headers.get('upgrade') === 'websocket' ? market.fetch(req) : json({ error: 'bad_request', message: 'WebSocket only.' }, 400);
    if (url.pathname.startsWith('/api/dev/')) {
      if (env.DEV_LOGIN !== 'on' || url.hostname !== 'localhost' || req.method !== 'POST') return json({ error: 'not_found', message: 'Not found.' }, 404);
      return json(await market.dev(await req.json()));
    }
    const answer = async (name, ...args) => { const { status, body } = await market.call(name, ...args); return json(body, status); };
    if (req.method === 'GET' && url.pathname in PUBLIC) {
      const id = url.searchParams.get('id') || '', name = url.pathname.slice(5);
      const keyed = new Request(`${url.origin}${url.pathname}${id && `?id=${encodeURIComponent(id)}`}`), cache = env.DEV_LOGIN === 'on' ? null : caches.default;
      const hit = await cache?.match(keyed);
      if (hit) return new Response(hit.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      const res = await answer(name, ...(id ? [id] : []));
      if (res.ok && cache) { const kept = new Response(res.clone().body, res); kept.headers.set('cache-control', `public, max-age=${PUBLIC[url.pathname]}`); await cache.put(keyed, kept); }
      return res;
    }
    const who = await sessionAccount(req, env);
    if (req.method === 'GET' && url.pathname === '/api/me') return who ? answer('me', who.id) : json({ error: 'login', message: 'Log in first.' }, 401);
    if (req.method === 'POST' && ['/api/order', '/api/quote', '/api/pledge'].includes(url.pathname)) {
      if (!sameOrigin(req)) return json({ error: 'forbidden', message: 'Not from here.' }, 403);
      if (!who) return json({ error: 'login', message: 'Log in first.' }, 401);
      if (Number(req.headers.get('content-length') || 0) > 4096) return json({ error: 'bad_request', message: 'Too long.' }, 400);
      let body; try { body = await req.json(); } catch { return json({ error: 'bad_request', message: 'Not JSON.' }, 400); }
      return answer(url.pathname.slice(5), who.id, body);
    }
    // the owner's tools (docs/admin.md); anyone else gets the same answer as for a wrong address
    if (url.pathname.startsWith('/api/admin/') && who && String(env.ADMIN_IDS || '').split(',').map((s) => s.trim()).includes(who.id)) {
      if (req.method === 'GET' && url.pathname === '/api/admin/backup') return answer('backup', Number(url.searchParams.get('after')) || 0);
      if (req.method === 'GET' && url.pathname === '/api/admin/events') { const q = Object.fromEntries(url.searchParams); return answer('events', { type: q.type, by: q.by, about: q.about, before: Number(q.before) || null, limit: Math.min(Number(q.limit) || 200, 1000) }); }
      if (req.method === 'POST' && sameOrigin(req)) { let body; try { body = await req.json(); } catch { return json({ error: 'bad_request', message: 'Not JSON.' }, 400); } return url.pathname === '/api/admin/restore' ? answer('restore', body) : answer('admin', url.pathname.slice(11), body || {}, who.id); }
    }
    return json({ error: 'not_found', message: 'Not found.' }, 404);
  },
  async scheduled(_, env) { await env.MARKET.get(env.MARKET.idFromName('main')).poll(); },
};
