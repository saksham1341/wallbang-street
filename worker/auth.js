// Log in with Discord or Google (identity only; their tokens are used once and never kept) and signed session cookies.
// Discord gives a name and a picture. Google is asked for neither, since it would give real names: newcomers pick a name.
import { params } from '../src/engine/params.mjs';

const DAY = 864e5, SESSION_DAYS = 30, enc = new TextEncoder();
export const discordCreatedAt = (id) => Number((BigInt(id) >> 22n) + 1420070400000n);
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const key = (env) => crypto.subtle.importKey('raw', enc.encode(env.SESSION_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const cookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const setCookie = (name, value, seconds) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

export async function signSession(id, env, now = Date.now()) {
  return signed('', id, now + SESSION_DAYS * DAY, env);
}
// `kind` is part of what is signed, so that one kind of cookie is never good for another
const signed = async (kind, id, until, env) => `${id}.${until}.${b64(await crypto.subtle.sign('HMAC', await key(env), enc.encode(`${kind}${id}.${until}`)))}`;
async function checked(kind, value, env, now) {
  const m = value?.match(/^(\d+|g[0-9a-f]{20})\.(\d+)\.([\w-]+)$/);
  if (!m || !env.SESSION_KEY || Number(m[2]) <= now) return null;
  try { return (await crypto.subtle.verify('HMAC', await key(env), unb64(m[3]), enc.encode(`${kind}${m[1]}.${m[2]}`))) ? { id: m[1] } : null; } catch { return null; }
}
/** Who is asking: { id } or null. */
export async function sessionAccount(req, env, now = Date.now()) {
  return checked('', cookie(req, 'session'), env, now);
}
/** Browsers name the page a POST comes from; only our own pages may act for a user. */
export const sameOrigin = (req) => req.headers.get('origin') === new URL(req.url).origin;

const page = (status, title, text) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:18px system-ui;background:#0f1923;color:#ece8e1;display:grid;place-items:center;min-height:90vh;text-align:center"><main><h1>${title}</h1><p>${text}</p><p><a style="color:#ff4655" href="/">Back to the market</a></p></main>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const redirect = (to, cookies = []) => { const h = new Headers({ location: to }); cookies.forEach((c) => h.append('set-cookie', c)); return new Response(null, { status: 302, headers: h }); };

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const askName = (status, was = '', problem = '') => page(status, 'Pick a name', `${problem ? `<b role="alert">${problem}</b><br>` : ''}Everyone sees it on the leaderboard.</p><form method="post" action="/auth/name"><input name="name" aria-label="Name" value="${escape(was)}" required minlength="2" maxlength="20" autocomplete="nickname" autofocus style="font:inherit;padding:12px;width:240px;max-width:60vw"> <button style="font:inherit;font-weight:700;padding:12px 22px;border:0;background:#ff4655;color:#0f1923;cursor:pointer">Play</button></form><p>Already playing? <a style='color:#ff4655' href='/auth/login'>Log in with Discord</a></p><p>`);
const tidy = (s) => String(s ?? '').normalize('NFC').replace(/[\p{C}\u034F\u115F\u1160\u3164]/gu, '').replace(/\s+/g, ' ').trim();
/** Google's own number for someone never leaves this function: ids are public. */
const googleId = async (sub) => `g${[...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`google:${sub}`)))].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('')}`;

async function handleGoogle(req, url, env, { login, known, nameTaken, fetch: get, now }) {
  const back = `${url.origin}/auth/google/callback`;
  const enter = async (id) => redirect('/valorant', [setCookie('session', await signSession(id, env, now()), SESSION_DAYS * 86400), setCookie('login', '', 0), setCookie('newcomer', '', 0)]);
  if (url.pathname === '/auth/google') {
    const state = b64(crypto.getRandomValues(new Uint8Array(18))), to = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    to.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, response_type: 'code', scope: 'openid', redirect_uri: back, state, prompt: 'select_account' });
    return redirect(to.href, [setCookie('login', state, 600)]);
  }
  if (url.pathname === '/auth/google/callback') {
    const state = cookie(req, 'login'), code = url.searchParams.get('code');
    if (!state || !code || url.searchParams.get('state') !== state) return page(400, 'That login expired', 'Please try logging in again.');
    const res = await get('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: back }) });
    let c = null; try { c = res.ok && JSON.parse(new TextDecoder().decode(unb64((await res.json()).id_token.split('.')[1]))); } catch { /* not an answer we know */ } // straight from Google over https, so its signature needs no check
    if (!c?.sub || c.aud !== env.GOOGLE_CLIENT_ID || !['https://accounts.google.com', 'accounts.google.com'].includes(c.iss) || c.exp * 1000 < now() - 60_000) return page(502, 'Google did not answer', 'Please try again in a minute.');
    const id = await googleId(c.sub); if (await known(id)) return enter(id);
    const ask = askName(200); ask.headers.append('set-cookie', setCookie('newcomer', await signed('new.', id, now() + 1800_000, env), 1800)); ask.headers.append('set-cookie', setCookie('login', '', 0)); return ask;
  }
  if (!sameOrigin(req)) return page(403, 'Not from here', 'Please try logging in again.');
  const who = await checked('new.', cookie(req, 'newcomer'), env, now()); if (!who) return page(400, 'That login expired', 'Please try logging in again.');
  if (await known(who.id)) return enter(who.id);
  if (!(Number(req.headers.get('content-length') ?? Infinity) <= 2000)) return askName(400, '', 'That name is too long.');
  const name = tidy(new URLSearchParams(await req.text()).get('name')), size = [...name].length;
  if (size < 2 || size > 20 || !/[\p{L}\p{N}]/u.test(name)) return askName(400, name.slice(0, 40), 'Use 2 to 20 letters or numbers.');
  if (await nameTaken(name)) return askName(400, name, 'That name is taken.');
  await login({ id: who.id, name, avatar: null });
  return enter(who.id);
}

/** /auth/*: login (id, name, avatar) stores the account; known (id) and nameTaken (name) look one up. */
export async function handleAuth(req, env, { login, known, nameTaken, fetch: get = fetch, now = Date.now }) {
  const url = new URL(req.url), back = `${url.origin}/auth/callback`, local = env.DEV_LOGIN === 'on' && url.hostname === 'localhost';
  if (url.pathname === '/auth/login') {
    if (local && !env.DISCORD_CLIENT_ID) return redirect('/auth/dev?id=7&name=you'); // testing without a Discord app
    const state = b64(crypto.getRandomValues(new Uint8Array(18)));
    const to = new URL('https://discord.com/oauth2/authorize');
    to.search = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID || '', response_type: 'code', scope: 'identify', redirect_uri: back, state });
    return redirect(to.href, [setCookie('login', state, 600)]);
  }
  if (env.GOOGLE_CLIENT_ID && (['/auth/google', '/auth/google/callback'].includes(url.pathname) && req.method === 'GET' || url.pathname === '/auth/name' && req.method === 'POST')) return handleGoogle(req, url, env, { login, known, nameTaken, fetch: get, now });
  if (url.pathname === '/auth/callback') {
    const state = cookie(req, 'login'), code = url.searchParams.get('code');
    if (!state || !code || url.searchParams.get('state') !== state) return page(400, 'That login expired', 'Please try logging in again.');
    const res = await get('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: back }) });
    const token = res.ok && (await res.json()).access_token;
    const me = token && (await get('https://discord.com/api/users/@me', { headers: { authorization: `Bearer ${token}` } }));
    if (!me?.ok) return page(502, 'Discord did not answer', 'Please try again in a minute.');
    const u = await me.json(), opens = discordCreatedAt(u.id) + params.minDiscordAgeDays * DAY;
    if (opens > now()) return page(403, 'Your Discord account is too new', `To keep things fair, accounts must be ${params.minDiscordAgeDays} days old. You can join on ${new Date(opens).toISOString().slice(0, 10)}.`);
    if ((await login({ id: u.id, name: (u.global_name || u.username || 'player').slice(0, 32), avatar: u.avatar || null })) === false) return page(403, 'This account has moved', 'It opens with another Discord account now.');
    return redirect('/valorant', [setCookie('session', await signSession(u.id, env, now()), SESSION_DAYS * 86400), setCookie('login', '', 0)]);
  }
  if (url.pathname === '/auth/logout' && req.method === 'POST' && sameOrigin(req)) return redirect('/', [setCookie('session', '', 0)]);
  if (url.pathname === '/auth/dev' && local && /^\d+$/.test(url.searchParams.get('id') || '')) {
    const id = url.searchParams.get('id'); await login({ id, name: url.searchParams.get('name') || `tester ${id}`, avatar: null });
    return redirect('/valorant', [setCookie('session', await signSession(id, env, now()), 86400)]);
  }
  return new Response('Not found', { status: 404 });
}
