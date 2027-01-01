// Local testing: a season in any phase, with made-up people who pledged and traded for a few days.
import { season as S } from '../src/engine/params.mjs';
const HOUR = 36e5, DAY = 24 * HOUR;
const NAMES = ['jett diff', 'eco frag', 'sage main btw', 'one tap andy', 'whiffmaster', 'spike rusher', 'lurk or feed', 'no comms', 'ace dreamer', 'silver forever', 'op crutch', 'util dump'];

// The tester (/auth/dev?id=7) was there for the IPO too, and shorts someone once trading opens.
const TESTER = { id: '7', name: 'you' }, IPO_PICKS = [['stock', 'f0rsakeN', 1500], ['team', 'Paper Rex', 2000], ['stock', 'aspas', 1200]];

export function fillWithCrowd(service, { phase, teams, crowd, clock, dates }) {
  service.seed(teams);
  if (phase === 'soon') return;
  const at = (t) => clock(t), pick = (a) => a[Math.floor(Math.random() * a.length)], calm = (fn) => { try { fn(); } catch (e) { if (!e.code) throw e; } };
  const players = teams.flatMap((t) => t.players.map((p) => p.id)), fame = teams.flatMap((t) => t.players.map(() => (Math.random() ** 4 + 0.02) * (t.tier === 'qualifier' ? 0.15 : 1))), total = fame.reduce((a, b) => a + b);
  const famous = () => { let x = Math.random() * total; return players[Math.max(0, fame.findIndex((f) => (x -= f) <= 0))]; };
  const loved = players.map((id, i) => [id, fame[i]]).sort((a, b) => b[1] - a[1]).map(([id]) => id); // the crowd's favourites
  const ids = Array.from({ length: crowd }, (_, i) => String(1000 + i));
  at(dates.ipoStart + HOUR);
  ids.forEach((id, i) => service.login({ id, name: `${NAMES[i % NAMES.length]}${i >= NAMES.length ? ` ${Math.ceil(i / NAMES.length)}` : ''}` }));
  for (const id of ids) for (let i = 0; i < 9; i++) { const team = Math.random() < 0.3; calm(() => service.pledge(id, { target: team ? 'team' : 'stock', id: team ? pick(teams).team : famous(), coins: Math.round(200 + Math.random() * 1300) })); }
  if (crowd) { service.login(TESTER); for (const [target, id, coins] of [...IPO_PICKS, ...loved.slice(1, 4).map((x) => ['stock', x, 1300])]) calm(() => service.pledge(TESTER.id, { target, id, coins })); }
  if (phase === 'ipo') return;
  at(dates.ipoEnd); service.tick();
  if (phase === 'closed') return;
  at(dates.open); service.tick();
  if (crowd) calm(() => service.order(TESTER.id, { target: 'stock', id: loved[0], side: 'short', coins: 600, clientId: 'tester' }));
  const end = Math.min(Date.now(), S.checkpoints.at(-1).closesAt); let n = 0;
  const played = [], main = teams.filter((t) => t.tier !== 'qualifier'), two = () => { const a = pick(main), b = pick(main.filter((t) => t !== a)); return [a, b]; };
  const match = (start, over, [a, b] = two()) => ({ id: `dev_${played.length}${start}`, at: start, teams: [a.team, b.team], over, ...(over && { score: ['2', pick(['0', '1'])], players: [a, b].flatMap((t, i) => t.players.map((p) => ({ ...p, kills: Math.round(22 + Math.random() * 26 - i * 6), deaths: Math.round(24 + Math.random() * 14 + i * 6), acs: Math.round(140 + Math.random() * 150 - i * 20), agents: [], won: i === 0 }))) }) });
  for (let t = dates.open + HOUR; t <= end; t += HOUR) {
    at(t); service.tick();
    if (crowd && Math.round((t - dates.open) / HOUR) % 4 === 0) { played.push(match(t - 3 * HOUR, true, played.length % 5 ? two() : [main.find((x) => x.team === 'Paper Rex') ?? main[0], pick(main.slice(1))])); service.setMatches(played.slice(-3)); }
    const hot = famous(), mood = Math.random() < 0.5;
    for (let i = 0; i < crowd / 6; i++) {
      const id = pick(ids), on = Math.random() < 0.4 ? hot : famous(), side = on === hot ? (mood ? 'buy' : pick(['sell', 'short'])) : pick(['buy', 'buy', 'sell', 'short', 'cover']), team = Math.random() < 0.15;
      calm(() => service.order(id, { target: team ? 'team' : 'stock', id: team ? pick(teams).team : on, side, clientId: `d${n++}`, ...(side === 'buy' || side === 'short' ? { coins: Math.round(20 + Math.random() * 400) } : { fraction: pick([0.5, 1]) }) }));
    }
  }
  at(Date.now()); service.tick();
  if (crowd && phase === 'live') service.setMatches([...played.slice(-3), match(Date.now() - 30 * 6e4, false, [main[1], main[2]]), match(Date.now() + 5 * HOUR, false, [main.find((x) => x.team === 'Paper Rex') ?? main[0], main[3]]), match(Date.now() + 26 * HOUR, false, [main[4], main[5]])]);
}
/** Season dates that put `now` in the wanted phase. */
fillWithCrowd.dates = (phase, now) => {
  const start = { soon: now + 2 * DAY, ipo: now - 1.5 * DAY, closed: now - 3.2 * DAY, live: now - 9 * DAY, ended: now - 40 * DAY }[phase], ends = phase === 'ended' ? 5 : 21, open = start + 3.5 * DAY;
  return { ipoStart: start, ipoEnd: start + 3 * DAY, open, checkpoints: S.checkpoints.map((c, i) => ({ id: c.id, name: c.name, closesAt: Math.ceil((open + (i === 0 && phase === 'live' ? 3 : ends * (i + 1)) * DAY) / HOUR) * HOUR })) };
};
