// Players as companies: what a match does to them. Results bring coins from outside the market, paid out to holders and spent on
// buying back shares, or make the company sell new ones. Nobody's number of shares changes: the player's own curve does (`scale`).
import { U, price, lineOf, buyQuote, sellQuote } from './curve.mjs';
import { edit, stockLegs } from './state.mjs';
import { settle } from './trade.mjs';

const HOUR = 36e5;
/** What a match means for one player, in parts of the price: their own game, and the team's win on top. A normal game only counts in a win. `pays` goes to holders; `moves` is the price. */
export const outcome = (P, { result, won }) => { const pays = (won === true ? P.earnWin : 0) + ({ star: P.earnStar, quiet: won === true ? P.earnNormal : 0 }[result] || 0), moves = pays - ({ flop: P.dropFlop, disaster: P.dropDisaster }[result] || 0); return { pays, moves: Math.abs(moves) < 1e-9 ? 0 : moves }; };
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
/** The company sells new shares until its price is down by `part`. The coins leave the market. */
function sellNew(m, stockId, part) {
  const s = edit(m, 'stocks', stockId), { k, F } = lineOf(m, s), before = price(s.R, k, F), was = s.scale ?? 1, net = s.longs - s.shorts, least = Math.min(was, m.params.lowest / m.params.floor), want = before * (1 - part);
  if (net <= 0) { s.scale = Math.max(was * (1 - part), least); return null; }
  const after = (d) => { const n = Math.floor(net * d), q = n ? sellQuote(s.R, k, F, n) : { R: s.R, coins: 0 }; return { q, n, price: (1 - d) * price(q.R, k, F) }; };
  let lo = 0, hi = Math.min(part, 1 - least / was); // selling this part alone takes at least as much off the price
  for (let i = 0; i < 50 && after(hi).price < want; i++) { const mid = (lo + hi) / 2; if (after(mid).price > want) lo = mid; else hi = mid; }
  const { q, n } = after(hi); s.scale = was * (1 - hi);
  if (!n) return null;
  s.R = q.R; m.minted -= q.coins;
  return { side: 'sell', n, coins: q.coins, before };
}

/** A match is over. results: { stockId: { result: 'star' | 'quiet' | 'flop' | 'disaster' | null (no numbers), won: true | false | null } }. Returns { fills, forced, income: [[account, stock, team, coins]] }. */
export function playMatch(m, results) {
  const fills = [], forced = [], income = [];
  for (const stockId of Object.keys(results).sort()) {
    const s = m.stocks.get(stockId), { pays, moves } = outcome(m.params, results[stockId]);
    if (s?.status !== 'live' || !(pays || moves)) continue;
    const { k, F } = lineOf(m, s), was = price(s.R, k, F);
    if (pays) for (const l of stockLegs(m, stockId)) if (l.side === 'long') {
      const c = Math.floor(l.n * was * pays); if (!c) continue;
      const a = edit(m, 'accounts', l.accountId); a.cash += c; a.earned = (a.earned || 0) + c; m.minted += c;
      income.push([l.accountId, stockId, l.teamId, c]);
    }
    const did = moves > 0 ? buyBack(m, stockId, was * moves) : moves < 0 ? sellNew(m, stockId, -moves) : null;
    if (did) { const { before, ...rest } = did, now = lineOf(m, s); fills.push({ accountId: `company:${stockId}`, stockId, teamId: null, ...rest, fee: 0, priceBefore: before, priceAfter: price(s.R, now.k, now.F), reason: moves > 0 ? 'buyback' : 'new-shares' }); }
    forced.push(...settle(m, stockId));
  }
  return { fills, forced, income };
}
