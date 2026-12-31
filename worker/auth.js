// Log in with Discord (identity only; its token is used once and never kept) and signed session cookies.
import { params } from '../src/engine/params.mjs';

const DAY = 864e5, SESSION_DAYS = 30, enc = new TextEncoder();
export const discordCreatedAt = (id) => Number((BigInt(id) >> 22n) + 1420070400000n);
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const key = (env) => crypto.subtle.importKey('raw', enc.encode(env.SESSION_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const cookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const setCookie = (name, value, seconds) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

export async function signSession(id, env, now = Date.now()) {
  const body = `${id}.${now + SESSION_DAYS * DAY}`;
  return `${body}.${b64(await crypto.subtle.sign('HMAC', await key(env), enc.encode(body)))}`;
}
/** Who is asking: { id } or null. */
export async function sessionAccount(req, env, now = Date.now()) {
  const m = cookie(req, 'session')?.match(/^(\d+)\.(\d+)\.([\w-]+)$/);
  if (!m || !env.SESSION_KEY || Number(m[2]) <= now) return null;
  try { return (await crypto.subtle.verify('HMAC', await key(env), unb64(m[3]), enc.encode(`${m[1]}.${m[2]}`))) ? { id: m[1] } : null; } catch { return null; }
}
/** Browsers name the page a POST comes from; only our own pages may act for a user. */
export const sameOrigin = (req) => req.headers.get('origin') === new URL(req.url).origin;

const page = (status, title, text) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:18px system-ui;background:#0f1923;color:#ece8e1;display:grid;place-items:center;min-height:90vh;text-align:center"><main><h1>${title}</h1><p>${text}</p><p><a style="color:#ff4655" href="/">Back to the market</a></p></main>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const redirect = (to, cookies = []) => { const h = new Headers({ location: to }); cookies.forEach((c) => h.append('set-cookie', c)); return new Response(null, { status: 302, headers: h }); };

/** /auth/*: login (id, name, avatar) stores the account. */
export async function handleAuth(req, env, { login, fetch: get = fetch, now = Date.now }) {
  const url = new URL(req.url), back = `${url.origin}/auth/callback`, local = env.DEV_LOGIN === 'on' && url.hostname === 'localhost';
  if (url.pathname === '/auth/login') {
    if (local && !env.DISCORD_CLIENT_ID) return redirect('/auth/dev?id=7&name=you'); // testing without a Discord app
    const state = b64(crypto.getRandomValues(new Uint8Array(18)));
    const to = new URL('https://discord.com/oauth2/authorize');
    to.search = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID || '', response_type: 'code', scope: 'identify', redirect_uri: back, state });
    return redirect(to.href, [setCookie('login', state, 600)]);
  }
  if (url.pathname === '/auth/callback') {
    const state = cookie(req, 'login'), code = url.searchParams.get('code');
    if (!state || !code || url.searchParams.get('state') !== state) return page(400, 'That login expired', 'Please try logging in again.');
    const res = await get('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: back }) });
    const token = res.ok && (await res.json()).access_token;
    const me = token && (await get('https://discord.com/api/users/@me', { headers: { authorization: `Bearer ${token}` } }));
    if (!me?.ok) return page(502, 'Discord did not answer', 'Please try again in a minute.');
    const u = await me.json(), opens = discordCreatedAt(u.id) + params.minDiscordAgeDays * DAY;
    if (opens > now()) return page(403, 'Your Discord account is too new', `To keep things fair, accounts must be ${params.minDiscordAgeDays} days old. You can join on ${new Date(opens).toISOString().slice(0, 10)}.`);
    await login({ id: u.id, name: (u.global_name || u.username || 'player').slice(0, 32), avatar: u.avatar || null });
    return redirect('/valorant', [setCookie('session', await signSession(u.id, env, now()), SESSION_DAYS * 86400), setCookie('login', '', 0)]);
  }
  if (url.pathname === '/auth/logout' && req.method === 'POST' && sameOrigin(req)) return redirect('/', [setCookie('session', '', 0)]);
  if (url.pathname === '/auth/dev' && local && /^\d+$/.test(url.searchParams.get('id') || '')) {
    const id = url.searchParams.get('id'); await login({ id, name: url.searchParams.get('name') || `tester ${id}`, avatar: null });
    return redirect('/valorant', [setCookie('session', await signSession(id, env, now()), 86400)]);
  }
  return new Response('Not found', { status: 404 });
}
