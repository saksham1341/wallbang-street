// What only the owner can do to the market (src/owner.mjs decides whether they may). Handlers like those in events.mjs: they
// depend on nothing but the market and the event. What they add to a market is absent until it is used and again once it is
// taken back, so a log without them gives the same market as before they existed.
import { U } from './curve.mjs';
import { edit, addStock, accountPledges, OrderError } from './state.mjs';
import { followTeams, setPledge } from './ipo.mjs';

const HOUR = 36e5;
const need = (m, t, id) => m[t].get(id) || (() => { throw new OrderError('gone', `No such ${t.slice(0, -1)}.`); })();
/** The object without what is undefined; undefined when nothing is left. */
const tidy = (o) => { const kept = Object.entries(o).filter(([, v]) => v !== undefined); return kept.length ? Object.fromEntries(kept) : undefined; };

/** During the IPO a player simply changes teams; the coins people put in those teams follow. */
function place(m, id, to) {
  const from = m.stocks.get(id).teamId;
  if (from && m.teams.get(from)?.members.includes(id)) { const t = edit(m, 'teams', from); t.members = t.members.filter((x) => x !== id); t.held = true; }
  if (to) { const t = edit(m, 'teams', to); t.members = [...t.members.filter((x) => x !== id), id]; t.held = true; }
  edit(m, 'stocks', id).teamId = to;
  followTeams(m, [from, to]);
}

export const OWNER = {
  /** All trading or all investing stops: { what: 'trading' | 'investing', on }. The clock, matches and roster changes go on. */
  'halt-set': (m, e) => { m.halt = tidy({ ...m.halt, [e.data.what]: e.data.on || undefined }); },
  /** Coins from nowhere, or back to there: { id, coins } in millionths, less than 0 to take. */
  'account-coins': (m, e) => {
    const a = need(m, 'accounts', e.data.id), c = e.data.coins;
    if (a.cash + c < 0) throw new OrderError('cash', `They have only ${Math.floor(a.cash / U)} coins in cash.`);
    edit(m, 'accounts', a.id).cash += c; m.minted += c;
  },
  /** An account opens with another login from now on: { id, to }. Everything in it stays where it is; `to`'s own account, which must be unused, is left aside. */
  'account-moved': (m, e) => {
    const { id, to } = e.data; need(m, 'accounts', id); const spare = need(m, 'accounts', to);
    if (id === to || m.accounts.get(id).movedTo || spare.movedTo || spare.login) throw new OrderError('gone', 'That login is taken.');
    if (m.legsOf.get(to)?.size || m.pledgesOf.get(to)?.size) throw new OrderError('gone', 'That account holds something.');
    Object.assign(edit(m, 'accounts', id), { login: to, name: spare.name, avatar: spare.avatar && `${to}/${spare.avatar}` });
    Object.assign(edit(m, 'accounts', to), { movedTo: id, excluded: true });
  },
  /** During the IPO, the same investments for another account, paid with its own coins: { id, to }. */
  'account-copied': (m, e) => {
    const { id, to } = e.data; need(m, 'accounts', id); need(m, 'accounts', to); if (m.pledgesOf.get(to)?.size) throw new OrderError('gone', 'That account holds something.');
    const copied = accountPledges(m, id).map((p) => [p.target, p.targetId, p.coins]).sort((a, b) => (a.join() < b.join() ? -1 : 1));
    for (const [target, of, coins] of copied) setPledge(m, { accountId: to, target, id: of, coins }, e.at);
    return { copied };
  },
  /** A lock by hand: { id, on: true, teams, at, until }. on: false keeps the schedule's lock off; null goes back to the schedule. */
  'match-held': (m, e) => {
    const { id, on, teams, at, until } = e.data;
    const kept = Object.fromEntries(Object.entries(m.held || {}).filter(([, x]) => x.until > e.at));
    m.held = tidy({ ...kept, [id]: on === true ? { on, teams, at, until } : on === false ? { on, until } : undefined });
  },
  /** A player of the owner's own: { id, name, team }. Once trading is open they get their own IPO, like every newcomer. */
  'player-added': (m, e) => {
    const { id, name, team } = e.data;
    if (m.stocks.has(id)) throw new OrderError('gone', 'This player is already here.');
    if (team) { need(m, 'teams', team); if (m.phase !== 'ipo') throw new OrderError('phase', 'The IPO is over.'); }
    addStock(m, { id, name, ...(m.phase === 'ipo' ? {} : { closesAt: e.at + m.params.listingHours * HOUR }) });
    if (team) place(m, id, team);
  },
  /** During the IPO: { id, team }, team null for none. */
  'player-placed': (m, e) => { if (m.phase !== 'ipo') throw new OrderError('phase', 'The IPO is over.'); need(m, 'stocks', e.data.id); if (e.data.team) need(m, 'teams', e.data.team); place(m, e.data.id, e.data.team); },
  /** A name the source can't change: { id, name }; name null gives that back to the source. */
  'player-named': (m, e) => { need(m, 'stocks', e.data.id); const s = edit(m, 'stocks', e.data.id); if (e.data.name == null) delete s.named; else { s.name = e.data.name; s.named = true; } },
  /** { id, set: { name, tag, region, colours, tier } }: from now on the source can't change these. */
  'team-changed-by-hand': (m, e) => { const own = need(m, 'teams', e.data.id).own || [], t = edit(m, 'teams', e.data.id); Object.assign(t, e.data.set); t.own = [...new Set([...own, ...Object.keys(e.data.set)])].sort(); },
  /** These teams keep the line-up they have here, whatever the source says: { teams, on }. */
  'team-roster-held': (m, e) => { for (const id of e.data.teams) { need(m, 'teams', id); const t = edit(m, 'teams', id); if (e.data.on) t.held = true; else delete t.held; } },
  /** One waiting roster change needs to wait no longer: { key }. It starts when the rosters are read next. */
  'roster-change-approved': (m, e) => { const R = m.roster, { key } = e.data; if (!Object.hasOwn(R.pending, key)) throw new OrderError('gone', 'This change is not waiting any more.'); m.roster = { ...R, pending: { ...R.pending, [key]: 0 }, allow: [...R.allow.filter((k) => k !== key), key] }; },
  /** The IPO's end or the start of trading, moved: { id: 'ipoEnd' | 'open', at }. */
  'season-moved': (m, e) => { m.closes = { ...m.closes, [e.data.id]: e.data.at }; },
  /** Said in the Discord server's #market: { text }. */
  posted: () => {},
};
/** A match that is over needs no lock by hand. */
export const release = (m, id) => { if (m.held) m.held = tidy({ ...m.held, [id]: undefined }); };

/** What the source says, except where the owner decided otherwise: held teams keep their players, and nobody else gets those. */
export function keepHeld(m, teams) {
  const held = new Map([...m.teams.values()].filter((t) => t.held).map((t) => [t.id, t.members]));
  if (!held.size) return teams;
  const theirs = new Set([...held.values()].flat());
  for (const w of m.swaps.values()) if (w.byHand && w.inId && held.has(w.teamId)) theirs.add(w.inId); // on their way there
  return teams.map((t) => ({ ...t, players: held.has(t.team) ? held.get(t.team).map((id) => ({ id, name: t.players.find((p) => p.id === id)?.name ?? m.stocks.get(id).name })) : t.players.filter((p) => !theirs.has(p.id)) }));
}
/** What the source says is different about a team, without what the owner has set. */
export const without = (own, now) => (own ? Object.fromEntries(Object.entries(now).filter(([k]) => !own.includes(k))) : now);
