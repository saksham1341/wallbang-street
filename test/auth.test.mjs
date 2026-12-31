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
