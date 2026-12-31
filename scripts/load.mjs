// Load test for a local `wrangler dev` with ADMIN_IDS=1: node scripts/load.mjs [port] [people] [orders a second] [seconds]
const [port = '8791', people = '200', rate = '50', secs = '20'] = process.argv.slice(2), B = `http://localhost:${port}`;
const login = async (id) => (await fetch(`${B}/auth/dev?id=${id}&name=load${id}`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
const post = async (cookie, p, b) => { const r = await fetch(B + p, { method: 'POST', headers: { cookie, origin: B }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
const boss = await login(1), cookies = []; for (let i = 0; i < +people; i++) cookies.push(await login(1000 + i));
const { stocks, teams } = await (await fetch(`${B}/api/market`)).json(); let messages = 0;
const sockets = await Promise.all(cookies.map(() => new Promise((ok, no) => { const w = new WebSocket(`ws://localhost:${port}/api/live`); w.onopen = () => ok(w); w.onerror = no; w.onmessage = () => { messages++; }; })));
const before = (await post(boss, '/api/admin/usage', {}))[1], times = [], codes = {}, pick = (a) => a[Math.floor(Math.random() * a.length)], jobs = [];
for (let n = 0; n < rate * secs; n++) {
  const team = Math.random() < 0.15, side = pick(['buy', 'buy', 'sell', 'short', 'cover']);
  jobs.push((async () => { const t = performance.now(); const [s, b] = await post(pick(cookies), '/api/order', { target: team ? 'team' : 'stock', id: pick(team ? teams : stocks).id, side, coins: 20 + Math.random() * 100, fraction: 1, clientId: `l${Date.now()}${n}` }); times.push(performance.now() - t); const k = s === 200 ? 'done' : `${s} ${b.error}`; codes[k] = (codes[k] || 0) + 1; })());
  await new Promise((r) => setTimeout(r, 1000 / rate));
}
await Promise.all(jobs); const after = (await post(boss, '/api/admin/usage', {}))[1]; times.sort((a, b) => a - b);
console.log({ sockets: after.sockets, orders: times.length, codes, ms: { half: times[times.length >> 1].toFixed(1), p99: times[Math.floor(times.length * 0.99)].toFixed(1) }, messagesPerSocketPerSecond: (messages / people / secs).toFixed(2), rowsPerDoneOrder: ((after.rows - before.rows) / codes.done).toFixed(1), books: (await post(boss, '/api/admin/verify', {}))[1] });
sockets.forEach((w) => w.close());
