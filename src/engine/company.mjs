// What a match does: coins move between the pools of the players in it, and whoever was right about them is paid. Nobody's number of shares
// changes: the player's own curve does (`scale`).
import { U, lineOf, priceOf, buyQuote, sellQuote, sharesFor } from './curve.mjs';
import { ln1p } from './math.mjs';
import { edit, stockLegs } from './state.mjs';
import { settle } from './trade.mjs';

const HOUR = 36e5;
export const RESULTS = ['star', 'quiet', 'flop', 'disaster'];
const WORD = { star: 'Star', quiet: 'Quiet', flop: 'Flop', disaster: 'Disaster' };
/** The rules of a match by result: { star: { weight, won, lost }, ... }. */
export const levels = (P) => Object.fromEntries(RESULTS.map((k) => [k, { weight: P[`weight${WORD[k]}`], won: P[`pay${WORD[k]}Won`], lost: P[`pay${WORD[k]}Lost`] }]));
/** What someone gets per coin they put in: above 0 for holders, below 0 for shorts. Without numbers it was a normal game; without a winner nobody is paid. */
export const winnings = (P, { result, won }) => (typeof won === 'boolean' ? levels(P)[result ?? 'quiet'][won ? 'won' : 'lost'] : 0);
/** What each of a match's players gets out of the pot, in parts of it. They add up to 1. */
export function shares(P, players) {
  const by = levels(P), weight = players.map((p) => by[p.result ?? 'quiet'].weight), all = weight.reduce((a, b) => a + b, 0), winners = players.filter((p) => p.won === true).length, win = winners && winners < players.length ? P.potWin : 0;
  return players.map((p, i) => (1 - win) * (all ? weight[i] / all : 1 / players.length) + (win && p.won === true ? win / winners : 0));
}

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

/** Shares a pool could pay for from the floor up. A match moves the player's whole curve so that this stays as it is, and so everyone can still get out. */
const backed = (s, k, F) => U * k * ln1p(s.R / U / k / F);
/** Coins won go into the player's pool, and the price goes up. */
function gain(s, k, F, coins) {
  const held = backed(s, k, F), q = buyQuote(s.R, k, F, coins); s.R = q.R;
  if (held >= 1) s.scale = (s.scale ?? 1) * (1 + q.n / held); // an empty pool has no shares to lift: the coins alone move the price
  return q.n;
}
/** Up to `coins` are taken out, and the price goes down. */
function lose(s, k, F, coins, lowest) {
  const held = backed(s, k, F), was = s.scale ?? 1, least = Math.min(was, lowest / (F / was)), n = Math.min(sharesFor(s.R, k, F, coins), Math.floor(held * (1 - least / was)));
  if (n <= 0) return { n: 0, coins: 0 };
  const q = sellQuote(s.R, k, F, n); s.R = q.R; s.scale = was * (1 - n / held);
  return { n, coins: q.coins };
}

/**
 * A match is over. results: { stockId: { result: 'star' | 'quiet' | 'flop' | 'disaster' | null (no numbers), won: true | false | null } }.
 * First the winnings, new coins for the wallets of whoever was right. Then the pot, which only moves coins between the players: each takes
 * from everyone who got a smaller share than they did and pays everyone who got a bigger one, always out of the payer's own coins. With the
 * same coins behind everyone that is exactly the pot split by shares(); with different ones a small team wins big, and nobody loses more than `pot`.
 * Returns { fills, forced, income: [[account, stock, team, coins, 'short' for shorts]] }.
 */
export function playMatch(m, results) {
  const fills = [], forced = [], income = [], P = m.params, ids = Object.keys(results).sort().filter((id) => m.stocks.get(id)?.status === 'live');
  for (const id of ids) {
    const pays = winnings(P, results[id]); if (!pays) continue;
    for (const l of stockLegs(m, id)) if ((l.side === 'long') === pays > 0) {
      const c = Math.floor(l.cost * Math.abs(pays)); if (!c) continue;
      const a = edit(m, 'accounts', l.accountId); a.cash += c; a.earned = (a.earned || 0) + c; m.minted += c;
      income.push([l.accountId, id, l.teamId, c, ...(l.side === 'short' ? ['short'] : [])]);
    }
  }
  const part = shares(P, ids.map((id) => results[id])), pool = ids.map((id) => m.stocks.get(id).R), moved = (id, side, n, coins, before) => { if (coins) fills.push({ accountId: `company:${id}`, stockId: id, teamId: null, side, n, coins, fee: 0, priceBefore: before, priceAfter: priceOf(m, m.stocks.get(id)), reason: 'match' }); };
  const net = ids.map((_, i) => Math.trunc(ids.reduce((t, __, j) => { const more = part[i] - part[j]; return t + P.pot * more * (more > 0 ? pool[j] : pool[i]); }, 0)));
  let paid = 0; const won = net.reduce((t, c) => t + Math.max(0, c), 0);
  ids.forEach((id, i) => { if (net[i] < 0) { const s = edit(m, 'stocks', id), { k, F } = lineOf(m, s), before = priceOf(m, s), x = lose(s, k, F, -net[i], P.lowest); paid += x.coins; moved(id, 'sell', x.n, x.coins, before); } });
  let left = paid;
  ids.forEach((id, i) => { if (net[i] > 0) { const c = Math.min(left, Math.floor(paid * (net[i] / won))); if (!c) return; const s = edit(m, 'stocks', id), { k, F } = lineOf(m, s), before = priceOf(m, s); left -= c; moved(id, 'buy', gain(s, k, F, c), c, before); } });
  m.reserve += left; // what rounding left over
  for (const id of ids) forced.push(...settle(m, id));
  return { fills, forced, income };
}
