// Players as companies: what a match does to them. Results bring coins from outside the market, paid out to holders and spent on
// buying back shares, or make the company sell new ones. Nobody's number of shares changes: the player's own curve does (`scale`).
import { U, price, lineOf, buyQuote, sellQuote } from './curve.mjs';
import { edit, stockLegs } from './state.mjs';
import { settle } from './trade.mjs';

const HOUR = 36e5;
/** What a match means for one player, from the market's rules: the team's win and their own game, each on its own. */
export const outcome = (P, { result, won }) => ({ earns: (won === true ? P.earnWin : 0) + (result === 'star' ? P.earnStar : 0), sells: won === true ? 0 : { flop: P.sellFlop, disaster: P.sellDisaster }[result] || 0 });
export const RESULTS = ['star', 'quiet', 'flop', 'disaster'];

/** Every match that stops trading, or will: the schedule's, and the owner's own locks (owner.mjs), which win. [{ id, at, teams, until }] */
export function locks(m) {
  const out = Object.entries(m.matches).filter(([id]) => !m.held?.[id]).map(([id, x]) => ({ id, ...x, until: x.at + m.params.lockHours * HOUR }));
  for (const [id, { on, ...x }] of Object.entries(m.held || {})) if (on) out.push({ id, ...x });
  return out;
}
/** The match a player is in right now, if any: from its scheduled start until its result is in, or `lockHours` at most. */
export function matchOf(m, stockId, now) {
  const team = m.stocks.get(stockId)?.teamId;
  if (team) for (const x of locks(m)) if (now >= x.at && now < x.until && x.teams.includes(team)) return x;
  return null;
}

/** The company buys from the pool until its price is up by `rise`. New coins; everyone's shares stay covered. */
function buyBack(m, stockId, rise) {
  const s = edit(m, 'stocks', stockId), { k, F } = lineOf(m, s), before = price(s.R, k, F), net = s.longs - s.shorts, want = before + rise;
  if (net <= 0) { s.scale = (s.scale ?? 1) * (want / before); return null; } // nobody holds any: nothing to buy, the price just follows
  const after = (c) => { const q = buyQuote(s.R, k, F, c), up = 1 + q.n / net; return { q, up, price: up * q.price }; };
  let hi = 1; while (after(hi).price < want) hi *= 2;
  let lo = 0; while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (after(mid).price < want) lo = mid; else hi = mid; }
  const { q, up } = after(hi);
  s.R = q.R; s.scale = (s.scale ?? 1) * up; m.minted += hi;
  return { side: 'buy', n: q.n, coins: hi, before };
}
/** The company sells `part` of all shares again, as new ones. The coins leave the market. */
function sellNew(m, stockId, part) {
  const s = edit(m, 'stocks', stockId), { k, F } = lineOf(m, s), before = price(s.R, k, F), was = s.scale ?? 1;
  const scale = Math.max(was * (1 - part), Math.min(was, m.params.lowest / m.params.floor)), n = Math.max(0, Math.floor((s.longs - s.shorts) * (1 - scale / was)));
  s.scale = scale;
  if (!n) return null;
  const q = sellQuote(s.R, k, F, n);
  s.R = q.R; m.minted -= q.coins;
  return { side: 'sell', n, coins: q.coins, before };
}

/** A match is over. results: { stockId: { result: 'star' | 'quiet' | 'flop' | 'disaster', won: true | false | null } }. Returns { fills, forced, income: [[account, stock, team, coins]] }. */
export function playMatch(m, results) {
  const fills = [], forced = [], income = [];
  for (const stockId of Object.keys(results).sort()) {
    const s = m.stocks.get(stockId), { earns, sells } = outcome(m.params, results[stockId]);
    if (s?.status !== 'live' || !(earns || sells)) continue;
    if (earns) for (const l of stockLegs(m, stockId)) if (l.side === 'long') {
      const c = Math.floor((l.n * earns) / 2); if (!c) continue;
      const a = edit(m, 'accounts', l.accountId); a.cash += c; a.earned = (a.earned || 0) + c; m.minted += c;
      income.push([l.accountId, stockId, l.teamId, c]);
    }
    const did = earns ? buyBack(m, stockId, earns / 2) : sellNew(m, stockId, sells);
    if (did) { const { before, ...rest } = did, now = lineOf(m, s); fills.push({ accountId: `company:${stockId}`, stockId, teamId: null, ...rest, fee: 0, priceBefore: before, priceAfter: price(s.R, now.k, now.F), reason: earns ? 'buyback' : 'new-shares' }); }
    forced.push(...settle(m, stockId));
  }
  return { fills, forced, income };
}
