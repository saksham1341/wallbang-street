// The market is what its events make of it: state = every event applied in order. Each kind of event has one handler here,
// which must depend on nothing but the market and the event (its time is e.at; anything random is decided before and
// stored in it), so the same log always gives the same market. Nothing else may change a market.
import { transact, edit, addStock, addTeam, addAccount, OrderError, newMarket } from './state.mjs';
import { U } from './curve.mjs';
import { trade } from './trade.mjs';
import { setPledge, followTeams, closeIpo, openTrading, closeListings } from './ipo.mjs';
import { startSwap, runSlice, cancelSwap } from './swap.mjs';
import { rebase } from './basket.mjs';
import { playMatch } from './company.mjs';
import { OWNER, release } from './owner.mjs';

const HOUR = 36e5;
const need = (m, t, id) => m[t].get(id) || (() => { throw new OrderError('gone', `No such ${t.slice(0, -1)}.`); })();
const listing = (m, e, p, teamId) => ({ id: p.id, name: p.name, teamId, closesAt: e.at + m.params.listingHours * HOUR });
/** A roster change is over with. One that took effect counts towards the day's limit, unless the owner let it through. */
const settled = (m, key, at) => {
  const { [key]: _, ...pending } = m.roster.pending, R = m.roster, counts = at && !R.allow.includes(key);
  m.roster = { ...R, pending, allow: R.allow.filter((k) => k !== key), started: Object.fromEntries([...Object.entries(R.started).filter(([, t]) => !at || t > at - 24 * HOUR), ...(counts ? [[key.split('|')[1], at]] : [])]) };
};

export const HANDLERS = {
  'season-started': (m, e) => { m.season = e.data.season; m.params = { ...m.params, ...e.data.params }; },
  'players-listed': (m, e) => { for (const t of e.data.teams) { for (const p of t.players) addStock(m, { id: p.id, name: p.name, teamId: t.team }); addTeam(m, { id: t.team, name: t.team, region: t.region, tier: t.tier || 'vct', colours: t.colours ?? null, ...(t.tag && { tag: t.tag }), members: t.players.map((p) => p.id) }); } },
  /** A player's page has another address now: the source's `now` is our `id`. */
  'player-moved': (m, e) => { need(m, 'stocks', e.data.id); m.roster = { ...m.roster, same: { ...m.roster.same, [e.data.now]: e.data.id } }; },
  /** Something about a team itself is different now: { id, tier?, region?, colours?, tag? }. */
  'team-changed': (m, e) => { const { id, ...now } = e.data; need(m, 'teams', id); Object.assign(edit(m, 'teams', id), now); },
  /** During the IPO the teams simply become what the source says. */
  'roster-followed': (m, e) => {
    for (const key of e.data.keys) settled(m, key, e.data.counts ? e.at : 0); // before the IPO nothing is at stake, so it doesn't count
    for (const t of e.data.teams) for (const id of m.teams.get(t.team)?.members || []) if (!t.players.some((p) => p.id === id)) edit(m, 'stocks', id).teamId = null;
    for (const t of e.data.teams) {
      for (const p of t.players) if (m.stocks.has(p.id)) edit(m, 'stocks', p.id).teamId = t.team; else addStock(m, { id: p.id, name: p.name, teamId: t.team });
      const members = t.players.map((p) => p.id);
      if (m.teams.has(t.team)) edit(m, 'teams', t.team).members = members; else addTeam(m, { id: t.team, name: t.team, region: t.region, tier: t.tier || 'vct', colours: t.colours ?? null, ...(t.tag && { tag: t.tag }), members });
    }
  },
  /** During the IPO: what people put in these teams moves to the teams' players of now. */
  'team-pledges-followed': (m, e) => { transact(m, () => followTeams(m, e.data.teams)); },
  'player-renamed': (m, e) => { need(m, 'stocks', e.data.id); edit(m, 'stocks', e.data.id).name = e.data.name; },
  joined: (m, e) => { addAccount(m, { id: e.by, name: e.data.name, avatar: e.data.avatar, createdAt: e.at }); },
  'profile-changed': (m, e) => { need(m, 'accounts', e.by); Object.assign(edit(m, 'accounts', e.by), e.data); },

  pledged: (m, e) => { const had = m.accounts.get(e.by)?.cash; setPledge(m, { accountId: e.by, ...e.data }, e.at); return { paid: had - m.accounts.get(e.by).cash }; },
  'recap-shared': (m, e) => { need(m, 'accounts', e.by); const a = edit(m, 'accounts', e.by), { checkpoint, on } = e.data; a.shared = [...(a.shared || []).filter((x) => x !== checkpoint), ...(on ? [checkpoint] : [])]; },
  'ipo-closed': (m) => { closeIpo(m); },
  'trading-opened': (m) => { openTrading(m); },
  order: (m, e, live) => {
    const { clientId, ...o } = e.data, r = trade(m, { accountId: e.by, ...o, expect: live?.expect }, e.at), a = edit(m, 'accounts', e.by);
    a.recent = [...(a.recent || []), { c: clientId, seq: e.seq }].slice(-5);
    return r;
  },
  'listings-opened': (m, e) => { closeListings(m, e.at); },
  /** What is scheduled: { id: { at, teams } }. Trading in these teams stops when their match starts. */
  'matches-set': (m, e) => { m.matches = e.data.matches; },
  /** A match is over: people are paid, coins move between its players, and trading goes on. */
  'match-played': (m, e) => { const { [e.data.id]: _, ...rest } = m.matches; m.matches = rest; release(m, e.data.id); return playMatch(m, Object.fromEntries(e.data.players.map((p) => [p.id, p]))); },
  /** Everyone's coins for the week: { week, coins }. Kept apart in `salary`, since it counts as coins given, not won. */
  'salary-paid': (m, e) => {
    m.weeks = e.data.week; const c = Math.round(e.data.coins * U); if (!c) return;
    for (const id of m.accounts.keys()) { const a = edit(m, 'accounts', id); a.cash += c; a.salary = (a.salary || 0) + c; m.minted += c; }
  },
  'season-ended': (m) => { m.phase = 'ended'; },
  // these only move the charts and boards on (src/service.mjs)
  'hour-passed': () => {}, 'checkpoint-closed': () => {}, corrected: () => {}, 'player-relabelled': () => {},

  'roster-change-seen': (m, e) => { m.roster = { ...m.roster, pending: { ...m.roster.pending, [e.data.key]: e.at } }; },
  'roster-change-gone': (m, e) => { settled(m, e.data.key); },
  'swaps-paused': (m) => { m.roster = { ...m.roster, paused: true, allow: [] }; },
  'swaps-resumed': (m, e) => { m.roster = { ...m.roster, paused: false, allow: e.data.allow }; },
  'swap-started': (m, e) => {
    const { key, slices, ...s } = e.data, t = need(m, 'teams', s.teamId);
    if ((s.outId && t.members.includes(s.outId) === Boolean(s.back)) || (s.inPlayer && t.members.includes(s.inPlayer.id) !== Boolean(s.back))) throw new OrderError('gone', 'This team has changed since.');
    startSwap(m, s, e.at, { id: `w${e.seq}`, slices, byHand: s.byHand });
    if (key) settled(m, key, e.at);
  },
  'swap-sliced': (m, e) => runSlice(m, e.data.id, e.at),
  'swap-cancelled': (m, e) => { cancelSwap(m, e.data.id); },
  'team-listed': (m, e) => {
    const { team: t, key } = e.data;
    for (const p of t.players) if (!m.stocks.has(p.id)) addStock(m, listing(m, e, p, t.team)); else edit(m, 'stocks', p.id).teamId = t.team;
    addTeam(m, { id: t.team, name: t.team, region: t.region, tier: t.tier || 'vct', colours: t.colours ?? null, ...(t.tag && { tag: t.tag }), members: t.players.map((p) => p.id) });
    if (t.players.every((p) => m.stocks.get(p.id).status === 'live')) rebase(m, t.team, m.teams.get(t.team).members);
    settled(m, key, e.at);
  },

  'account-frozen': (m, e) => { need(m, 'accounts', e.data.id); edit(m, 'accounts', e.data.id).frozen = e.data.on; },
  'account-excluded': (m, e) => { need(m, 'accounts', e.data.id); edit(m, 'accounts', e.data.id).excluded = e.data.on; },
  'stock-frozen': (m, e) => { need(m, 'stocks', e.data.id); edit(m, 'stocks', e.data.id).frozen = e.data.on; },
  'rule-changed': (m, e) => { m.params = { ...m.params, [e.data.key]: e.data.value }; },
  ...OWNER,
  'checkpoint-moved': (m, e) => { m.closes = { ...m.closes, [e.data.id]: e.data.closesAt }; },
};

/** Apply one event: { fills, forced, fee, paid, copied, expect, changes }. Throws OrderError, changing nothing, if it can't happen. `live`: checks for the moment itself, not kept. */
export function apply(m, e, live) {
  const handler = HANDLERS[e.type];
  if (!handler) throw new Error(`unknown event ${e.type}`);
  const { result, changes } = transact(m, () => handler(m, e, live));
  return { fills: result?.fills || [], forced: result?.forced || [], fee: result?.fee || 0, paid: result?.paid || 0, copied: result?.copied || null, income: result?.income || [], expect: result?.expect || null, changes };
}

/**
 * The market these events make, leaving out the voided ones. Events that only made sense because of a voided one (an order in
 * a player who now never came) can no longer happen: they are left out too and returned as `dropped`.
 */
export function replay(events, { voids = new Set(), each = () => {} } = {}) {
  const m = newMarket(), dropped = []; let seq = 0;
  for (const e of events) {
    seq = e.seq;
    if (voids.has(e.seq)) continue;
    let r;
    try { r = apply(m, e); } catch (err) { if (!(err instanceof OrderError) || !voids.size) throw err; dropped.push(e.seq); continue; }
    each(m, e, r);
  }
  return { m, dropped, seq };
}
