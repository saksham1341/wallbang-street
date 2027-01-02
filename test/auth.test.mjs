import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discordCreatedAt, signSession, sessionAccount, handleAuth, sameOrigin } from '../worker/auth.js';
const env = { SESSION_KEY: 'k'.repeat(32), DISCORD_CLIENT_ID: 'cid', DISCORD_CLIENT_SECRET: 'sec' }, NOW = Date.parse('2027-01-08');
const req = (path, o = {}) => new Request(`https://m.test${path}`, o);
const idMadeAt = (ms) => String((BigInt(ms) - 1420070400000n) << 22n);
const discord = (user) => async (url) => new Response(JSON.stringify(String(url).includes('token') ? { access_token: 't' } : user));
const start = async () => { const r = await handleAuth(req('/auth/login'), env, {}); const u = new URL(r.headers.get('location')); return { u, cookie: r.headers.get('set-cookie').split(';')[0] }; };

test('a Discord id tells when the account was made', () => assert.equal(new Date(discordCreatedAt('175928847299117063')).toISOString().slice(0, 10), '2016-04-30'));
test('login asks Discord only for identity', async () => {
  const { u } = await start(); assert.equal(u.hostname, 'discord.com'); assert.equal(u.searchParams.get('scope'), 'identify'); assert.equal(u.searchParams.get('redirect_uri'), 'https://m.test/auth/callback');
});
test('a good login makes a session', async () => {
  const { u, cookie } = await start(), seen = [], user = { id: idMadeAt(NOW - 91 * 864e5), username: 'x', global_name: 'Xx', avatar: 'av' };
  const r = await handleAuth(req(`/auth/callback?code=c&state=${u.searchParams.get('state')}`, { headers: { cookie } }), env, { fetch: discord(user), now: () => NOW, login: (a) => seen.push(a) });
  assert.equal(r.status, 302); assert.deepEqual(seen, [{ id: user.id, name: 'Xx', avatar: 'av' }]);
  const set = r.headers.getSetCookie().find((c) => c.startsWith('session=')); for (const f of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(set.includes(f));
  assert.equal((await sessionAccount(req('/', { headers: { cookie: set.split(';')[0] } }), env, NOW)).id, user.id);
});
test('an account 89 days old is told when to come back', async () => {
  const { u, cookie } = await start();
  const r = await handleAuth(req(`/auth/callback?code=c&state=${u.searchParams.get('state')}`, { headers: { cookie } }), env, { fetch: discord({ id: idMadeAt(NOW - 89 * 864e5), username: '<b>x' }), now: () => NOW, login: () => assert.fail('logged in') });
  assert.equal(r.status, 403); const t = await r.text(); assert.match(t, /90 days/); assert.match(t, /2027-01-09/); assert.ok(!t.includes('<b>x'));
});
test('a wrong or missing state is refused', async () => {
  const { cookie } = await start();
  for (const h of [{ cookie }, {}]) assert.equal((await handleAuth(req('/auth/callback?code=c&state=nope', { headers: h }), env, {})).status, 400);
});
test('changed, expired and foreign sessions are nobody', async () => {
  const s = await signSession('42', env, NOW), at = (v, t = NOW) => sessionAccount(req('/', { headers: { cookie: `session=${v}` } }), env, t);
  assert.equal((await at(s)).id, '42'); assert.equal(await at(s.replace('42', '43')), null); assert.equal(await at(s, NOW + 31 * 864e5), null); assert.equal(await at('x'), null);
});
test('posts from other sites are refused', () => {
  assert.equal(sameOrigin(req('/api/order', { method: 'POST', headers: { origin: 'https://evil.test' } })), false);
  assert.equal(sameOrigin(req('/api/order', { method: 'POST', headers: { origin: 'https://m.test' } })), true);
  assert.equal(sameOrigin(req('/api/order', { method: 'POST' })), false);
});
test('the test login exists only on localhost with DEV_LOGIN on', async () => {
  const go = (host, e) => handleAuth(new Request(`http://${host}/auth/dev?id=7&name=t`), { ...env, ...e }, { login() {} });
  assert.equal((await go('localhost:8790', { DEV_LOGIN: 'on' })).status, 302); assert.equal((await go('m.test', { DEV_LOGIN: 'on' })).status, 404); assert.equal((await go('localhost', {})).status, 404);
});
test('without a Discord app, the login button is a pretend login, and only on localhost with DEV_LOGIN on', async () => {
  const go = async (host, env) => (await handleAuth(new Request(`http://${host}/auth/login`), { SESSION_KEY: 'k'.repeat(40), ...env }, { login: () => {} })).headers.get('location');
  assert.ok((await go('localhost:8790', { DEV_LOGIN: 'on' })).startsWith('/auth/dev?'));
  for (const [host, env] of [['m.test', { DEV_LOGIN: 'on' }], ['localhost', {}], ['localhost', { DEV_LOGIN: 'on', DISCORD_CLIENT_ID: '1' }]]) assert.ok((await go(host, env)).startsWith('https://discord.com/'));
});
// ---- Google
const genv = { ...env, GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsec' }, claims = (o = {}) => ({ iss: 'https://accounts.google.com', aud: 'gid', sub: '110169484474386276334', exp: NOW / 1000 + 60, ...o });
const google = (c) => async (url) => { assert.equal(String(url), 'https://oauth2.googleapis.com/token'); return new Response(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(c)).toString('base64url')}.y` })); };
const jar = (r, name) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0];
const people = (names = {}) => { const m = new Map(Object.entries(names)); return { m, known: (id) => m.has(id), nameTaken: (n) => [...m.values()].some((x) => x.toLowerCase() === n.toLowerCase()), login: (a) => void m.set(a.id, a.name) }; };
async function viaGoogle(world, c = claims()) {
  const r = await handleAuth(req('/auth/google'), genv, world), u = new URL(r.headers.get('location'));
  return { u, back: await handleAuth(req(`/auth/google/callback?code=c&state=${u.searchParams.get('state')}`, { headers: { cookie: jar(r, 'login') } }), genv, { ...world, fetch: google(c), now: () => NOW }) };
}
const pick = (cookie, name, world, o = {}) => handleAuth(req('/auth/name', { method: 'POST', headers: { origin: 'https://m.test', cookie, 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(new URLSearchParams({ name }).toString().length), ...o }, body: new URLSearchParams({ name }) }), genv, { ...world, now: () => NOW });
test('Google is asked only who someone is; newcomers pick a name, and come back as the same account', async () => {
  const w = people(), { u, back } = await viaGoogle(w); assert.equal(u.hostname, 'accounts.google.com'); assert.equal(u.searchParams.get('scope'), 'openid'); assert.equal(u.searchParams.get('redirect_uri'), 'https://m.test/auth/google/callback');
  assert.equal(back.status, 200); assert.match(await back.text(), /<form/); assert.equal(w.m.size, 0); assert.equal(jar(back, 'session'), undefined);
  const done = await pick(jar(back, 'newcomer'), '  Eco   Frag ', w); assert.equal(done.status, 302); const [[id, name]] = [...w.m]; assert.equal(name, 'Eco Frag'); assert.match(id, /^g[0-9a-f]{20}$/); assert.ok(!id.includes('1101'));
  const who = await sessionAccount(req('/', { headers: { cookie: jar(done, 'session') } }), genv, NOW); assert.equal(who.id, id);
  const again = await viaGoogle(w); assert.equal(again.back.status, 302); assert.ok(jar(again.back, 'session').includes(id)); assert.equal(w.m.size, 1);
  await pick(jar(back, 'newcomer'), 'Other', w); assert.equal(w.m.get(id), 'Eco Frag', 'the form works once');
});
test('names that are taken, too short, too long or empty are asked for again, and shown safely', async () => {
  const w = people({ 7: 'aspas fan' }), { back } = await viaGoogle(w), c = jar(back, 'newcomer');
  for (const n of ['ASPAS fan', 'a', 'x'.repeat(21), '', '\u200b\u200b\u200b', '...', '<b>"x']) { const r = await pick(c, n, w); if (n === '<b>"x') { assert.equal(r.status, 302); continue; } assert.equal(r.status, 400, n); assert.match(await r.text(), /<form/); }
  const r = await pick(c, '<img src=x onerror=1>', people()); assert.ok(!(await r.text()).includes('<img'));
});
test('answers meant for another app, stale ones, other sites and made-up newcomers are refused', async () => {
  for (const c of [{ aud: 'other' }, { iss: 'https://evil.test' }, { exp: NOW / 1000 - 600 }, { sub: undefined }]) assert.equal((await viaGoogle(people(), claims(c))).back.status, 502);
  const w = people(), { back } = await viaGoogle(w), c = jar(back, 'newcomer');
  assert.equal((await pick(c, 'Fine', w, { origin: 'https://evil.test' })).status, 403); assert.equal((await pick('newcomer=g00000000000000000000.9999999999999.abc', 'Fine', w)).status, 400);
  assert.equal(await sessionAccount(req('/', { headers: { cookie: c.replace('newcomer=', 'session=') } }), genv, NOW), null, 'not a session'); assert.equal(w.m.size, 0);
  const s = await signSession('42', genv, NOW); assert.equal((await pick(`newcomer=${s}`, 'Fine', w)).status, 400);
  assert.equal((await handleAuth(req('/auth/google/callback?code=c&state=nope'), genv, w)).status, 400); assert.equal((await handleAuth(req('/auth/google'), env, w)).status, 404);
});
test('a login whose account was moved away gets no session', async () => {
  const { u, cookie } = await start(), r = await handleAuth(req(`/auth/callback?code=c&state=${u.searchParams.get('state')}`, { headers: { cookie } }), env, { fetch: discord({ id: idMadeAt(NOW - 900 * 864e5), username: 'x' }), now: () => NOW, login: () => false });
  assert.equal(r.status, 403); assert.equal(r.headers.get('set-cookie'), null);
});
