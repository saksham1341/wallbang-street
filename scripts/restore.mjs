// Look into a backup:             node scripts/restore.mjs backups/today.json [word to look for]
// Put it into a new, unused site: MARKET_COOKIE='session=...' node scripts/restore.mjs backups/today.json https://site
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Service } from '../src/service.mjs';
import { nodeSql, restore } from '../src/store.mjs';
import { checkInvariants } from '../src/engine/state.mjs';
const [file, what] = process.argv.slice(2), data = JSON.parse(fs.readFileSync(file, 'utf8'));
if (/^https?:/.test(what || '')) {
  new Service({ sql: (() => { const sql = nodeSql(new DatabaseSync(':memory:')); restore(sql, data); return sql; })() }); // stops here if the log can't be replayed
  const SIZE = 1000, pages = Math.ceil(data.events.length / SIZE);
  for (let i = 0; i < pages; i++) {
    const body = { first: i === 0, events: data.events.slice(i * SIZE, (i + 1) * SIZE), meta: data.meta, next: i < pages - 1 ? i + 1 : null };
    const r = await fetch(`${what}/api/admin/restore`, { method: 'POST', headers: { cookie: process.env.MARKET_COOKIE || '', origin: new URL(what).origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }), text = await r.text();
    if (!r.ok || i === pages - 1) { console.log(r.status, text); break; }
  }
} else {
  const sql = nodeSql(new DatabaseSync(':memory:')); restore(sql, data);
  const s = new Service({ sql }); checkInvariants(s.m);
  console.log(`${data.events.length} events replayed, books balanced: ${s.m.accounts.size} people, ${s.m.stocks.size} players, phase ${s.m.phase}`);
  if (what) for (const e of s.events({ about: what }).events) console.log(e.seq, new Date(e.at).toISOString(), e.type, e.by || '', JSON.stringify(e.data), e.voided ? 'VOIDED' : '');
}
