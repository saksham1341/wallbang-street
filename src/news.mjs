// What the market tells the Discord server: lines for #market, worked out from its events. Never who did what.
import { dateOf } from './engine/params.mjs';

const SITE = 'https://wallbang.sxm.li/valorant', MOST = 15;
const plain = (s) => String(s).replace(/[\\*_~`|<>[\]()#@:-]/g, '\\$&'); // names come from a wiki: nothing in them may format or mention
const at = (t, how = 'F') => `<t:${Math.floor(t / 1000)}:${how}>`; // Discord shows it in everyone's own time
const num = (x) => Math.round(x).toLocaleString('en-US');
const link = (kind, x) => `[${plain(x.label || x.name)}](<${SITE}/${kind}/${encodeURIComponent(x.id).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))}>)`;
const cut = (lines) => (lines.length > MOST ? [...lines.slice(0, MOST), `and ${lines.length - MOST} more`] : lines);

/** What headlines() needs to know about the market as it was before the event. */
export function before(m, e) {
  if (e.type === 'roster-followed') return new Map(e.data.teams.map((t) => [t.team, m.teams.get(t.team)?.members ?? null]));
  if (e.type === 'listings-opened') return [...m.stocks.values()].filter((s) => s.status === 'ipo' && s.closesAt && s.closesAt <= e.at).map((s) => s.id);
  return null;
}

/** The lines an event is worth, [] for most of them. `m`: the market after it; `was`: from before(). */
export function headlines(m, e, was) {
  const player = (id) => link('player', m.stocks.get(id) ?? { id, name: id }), team = (id) => link('team', m.teams.get(id) ?? { id, name: id });
  const moves = (id, into, out) => `**${team(id)}**: ${[...into.map((p) => `${player(p)} in`), ...out.map((p) => `${player(p)} out`)].join(', ')}`;
  switch (e.type) {
    case 'match-played': {
      const { teams, score, players } = e.data, of = (r) => players.filter((p) => p.result === r && m.stocks.has(p.id)).map((p) => player(p.id)).join(', ');
      if (!players.some((p) => p.result && p.result !== 'quiet')) return [];
      return [`**${team(teams[0])} ${score ? score.join(':') : 'v'} ${team(teams[1])}**`, ...[['star', 'Popped off'], ['flop', 'Flop'], ['disaster', 'Disaster']].filter(([r]) => of(r)).map(([r, label]) => `${label}: ${of(r)}`)];
    }
    case 'roster-followed': return cut(e.data.teams.flatMap((t) => {
      const old = was.get(t.team), now = t.players.map((p) => p.id);
      if (!old) return [`New team: **${team(t.team)}**`];
      const into = now.filter((p) => !old.includes(p)), out = old.filter((p) => !now.includes(p));
      return into.length || out.length ? [moves(t.team, into, out)] : []; // only the order changed
    }));
    case 'swap-started': return [moves(e.data.teamId, e.data.inPlayer ? [e.data.inPlayer.id] : [], e.data.outId ? [e.data.outId] : [])];
    case 'team-listed': return [`New team: **${team(e.data.team.team)}**`];
    case 'listings-opened': return was.length ? cut(was.map((id) => `Now trading: **${player(id)}**`)) : [];
    case 'ipo-closed': return [`**The IPO is closed.** Trading opens ${at(dateOf(m, 'open'))}.`];
    case 'trading-opened': return [`**Trading is open.** <${SITE}>`];
    case 'salary-paid': return e.data.coins > 0 ? [`**Payday:** ${num(e.data.coins)} coins for everyone.`] : [];
    case 'season-ended': return [`**The season is over.** <${SITE}/boards>`];
    default: return [];
  }
}

/** The day in a few lines, from what the market page shows everyone; null when there is nothing to tell. */
export function daily(market) {
  const top = (list, by) => list.filter((x) => by(x) > 0).sort((a, b) => by(b) - by(a)).slice(0, 3);
  const row = (kind, list, say) => list.map((x) => `${link(kind, x)} ${say(x)}`).join(' · ');
  if (market.phase === 'ipo') {
    const invested = (x) => x.pledged, say = (x) => num(x.pledged);
    const players = top(market.stocks, invested), teams = top(market.teams, invested);
    return players.length ? [`**${num(market.money)} coins invested by ${num(market.accounts)} ${market.accounts === 1 ? 'person' : 'people'}**`, `Players: ${row('player', players, say)}`, `Teams: ${row('team', teams, say)}`, `IPO closes ${at(market.dates.ipoEnd, 'R')}`].join('\n') : null;
  }
  if (market.phase !== 'live') return null;
  const moved = (x) => Math.round((x.change24h || 0) * 1000) / 1000, pct = (x) => `${moved(x) > 0 ? '+' : ''}${(moved(x) * 100).toFixed(1)}%`;
  const live = market.stocks.filter((s) => s.status === 'live'), up = top(live, moved), down = top(live, (x) => -moved(x)), teams = top(market.teams, moved);
  return up.length || down.length ? ['**Last 24 hours**', up.length && `Up: ${row('player', up, pct)}`, down.length && `Down: ${row('player', down, pct)}`, teams.length && `Teams: ${row('team', teams, pct)}`].filter(Boolean).join('\n') : null;
}
