// Fill a local `npm run dev` market: node scripts/dev-setup.mjs [soon|ipo|closed|live|ended] [people] [port]
import fs from 'node:fs';
const [phase = 'live', crowd = '60', port = '8790'] = process.argv.slice(2);
const { teams } = JSON.parse(fs.readFileSync(new URL('../test/fixtures/rosters-2027-with-qualifiers.json', import.meta.url)));
const r = await fetch(`http://localhost:${port}/api/dev/setup`, { method: 'POST', body: JSON.stringify({ phase, crowd: Number(crowd), teams }) });
console.log(r.status, await r.text(), `\nlog in as a tester: http://localhost:${port}/auth/dev?id=7&name=you`);
