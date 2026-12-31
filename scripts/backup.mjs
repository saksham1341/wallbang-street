// Save the whole market to a file: MARKET_COOKIE='session=...' node scripts/backup.mjs https://site backups/today.json
// The cookie is the owner's own login (browser: developer tools, Application, Cookies). The file holds people's Discord names and ids: keep it private.
import fs from 'node:fs';
const [site, file] = process.argv.slice(2), all = { events: [], meta: [] };
for (let after = 0; after != null;) {
  const r = await fetch(`${site}/api/admin/backup?after=${after}`, { headers: { cookie: process.env.MARKET_COOKIE || '' } });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  const page = await r.json(); all.events.push(...page.events); all.meta = page.meta; after = page.next;
}
fs.writeFileSync(file, JSON.stringify(all), { mode: 0o600 });
console.log(`${all.events.length} events saved to ${file}`);
