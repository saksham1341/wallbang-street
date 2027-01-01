// What the page knows: the market, the user, and whether prices are live. Pages listen with on().
import { get, Live } from './api.js';
import { api, learnColours, revalue } from './lib.js';

const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const tell = (what, detail) => { for (const fn of [...listeners]) fn(what, detail); };

export const state = { market: null, me: null, meKnown: false, stocks: new Map(), teams: new Map(), loadedAt: 0, skew: 0, link: 'ok' };
export const now = () => Date.now() + state.skew;
export const thing = (target, id) => (target === 'team' ? state.teams : state.stocks).get(id);
export const playersOf = (teamId) => state.teams.get(teamId)?.players || [];
export const nameOf = (target, id) => thing(target, id)?.name ?? id;

/** The match a team is in, or else its next one: { at, teams, until, on } or null. */
export function matchFor(teamId) {
  const t = now(), x = (state.market.matches || []).find((m) => m.teams.includes(teamId) && t < m.until);
  return x ? { ...x, on: t >= x.at, other: x.teams.find((n) => n !== teamId) } : null;
}

let loading = null;
export function loadMarket() {
  return (loading ??= get(api('market')).then((m) => {
    const old = state.market?.phase;
    // where each price stood a day ago, so live prices can update the change too
    for (const x of m.stocks) x.was = x.price && x.change24h != null ? x.price / (1 + x.change24h) : null;
    for (const x of m.teams) x.was = x.level && x.change24h != null ? x.level / (1 + x.change24h) : null;
    learnColours(m.teams);
    Object.assign(state, { market: m, stocks: new Map(m.stocks.map((s) => [s.id, s])), teams: new Map(m.teams.map((t) => [t.id, t])), loadedAt: Date.now(), skew: m.now - Date.now() });
    if (m.phase === 'live') live.start(); else live.stop();
    watchClock();
    tell(old && old !== m.phase ? 'phase' : 'market');
    return m;
  }).finally(() => { loading = null; }));
}
export const refreshIfOld = (ms = 45_000) => (state.market && Date.now() - state.loadedAt > ms ? loadMarket().catch(() => {}) : null);

export async function loadMe() {
  asked = Date.now();
  try { state.me = await get(api('me')); } catch (e) {
    if (e.network || e.status >= 500) { tell('me'); throw e; }
    state.me = null;
  }
  state.meKnown = true; tell('me');
  return state.me;
}
export function setMe(part) { if (state.me) { Object.assign(state.me, part); tell('me'); } }

const live = new Live({
  onPrices({ prices, teams, money, matches }) {
    if (matches) { myResults(state.market.matches || [], matches); state.market.matches = matches; watchClock(); tell('market'); return; }
    if (money != null) state.market.money = money;
    const changed = { stock: new Map(), team: new Map(), mine: myPrices(prices) };
    for (const [map, news, key, out] of [[state.stocks, prices, 'price', changed.stock], [state.teams, teams, 'level', changed.team]]) {
      for (const [id, v] of Object.entries(news || {})) { const x = map.get(id); if (!x || x.status === 'ipo') continue; out.set(id, Math.sign(v - x[key])); x[key] = v; if (x.was) x.change24h = v / x.was - 1; }
    }
    tell('prices', changed);
  },
  onState(s, again) {
    if (s === 'open') { clearTimeout(live.grace); live.grace = null; if (state.link !== 'ok') { state.link = 'ok'; tell('link'); } if (again) { loadMarket().catch(() => {}); if (state.me?.positions.length) askSoon(spread(500, 5000)); } }
    else live.grace ??= setTimeout(() => { state.link = 'lost'; tell('link'); }, 2500); // short blips stay silent
  },
});

/** When the next date passes (IPO opens, trading starts, ...), load the new phase; spread out so everyone doesn't ask at once. */
let alarm;
function watchClock() {
  clearTimeout(alarm);
  const m = state.market, next = [...Object.values(m.dates), ...m.checkpoints.map((c) => c.closesAt), ...m.stocks.map((s) => s.closesAt), ...(m.matches || []).flatMap((x) => [x.at, x.until])].filter((t) => t && t > now()).sort((a, b) => a - b)[0];
  const again = () => loadMarket().catch(() => { alarm = setTimeout(again, 15_000); });
  if (next && next - now() < 20 * 864e5) alarm = setTimeout(again, next - now() + 1500 + Math.random() * 4000);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) return; refreshIfOld(60_000); if (state.me?.positions.length && Date.now() - asked > CHECK) askSoon(0); });

/* Your totals follow the live prices here in the page. The server is asked again only when something else may have changed. */
const CHECK = 5 * 60_000;
let asked = 0, asking = null;
/** Ask for your totals in `ms`, unless that is already about to happen; a hidden page asks when it is looked at again. */
function askSoon(ms) { asking ??= setTimeout(() => { asking = null; if (state.me && !document.hidden) loadMe().catch(() => {}); }, ms); }
const spread = (from, to) => from + Math.random() * (to - from); // so that everyone watching doesn't ask at once
/** New prices for what you own: the totals, and a check with the server now and then, or when a short has just closed by itself. */
function myPrices(prices) {
  if (!state.me || !prices || !revalue(state.me, prices)) return false;
  const closed = state.me.positions.some((p) => p.players.some((q) => q.closesAtPrice && q.price >= q.closesAtPrice));
  if (closed && Date.now() - asked > 20_000) askSoon(1500); else if (Date.now() - asked > CHECK) askSoon(spread(0, 20_000));
  return true;
}
/** A match you have a stake in is over: it paid you, or changed your players' prices. */
function myResults(before, after) {
  const over = before.filter((x) => x.at <= now() && !after.some((y) => y.id === x.id)).flatMap((x) => x.teams);
  if (over.length && state.me?.positions.some((p) => p.players.some((q) => over.includes(state.stocks.get(q.id)?.team)))) askSoon(spread(1000, 10_000));
}
