// What a match does: the players in it win and lose price to each other, and whoever was right about them is paid. Nobody's number of shares
// changes: the player's own curve does (`scale`).
import { U, lineOf, priceOf } from './curve.mjs';
import { ln1p, expm1 } from './math.mjs';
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

/**
 * Move a player's whole price by `times` without touching anyone's shares: the curve they sit on is stretched (`scale`), and the pool gets
 * what it takes to still pay for every share, or gives back what is too much. Returns the coins that took (below 0: gave back).
 */
function move(m, s, times) {
  const { k, F } = lineOf(m, s), was = s.R, h = ln1p(was / U / k / F), want = h + Math.log(times); // h: shares the pool could pay for, in depths
  let lo = Math.min(1, times) / 2, hi = Math.max(1, times); for (let i = 0; i < 64; i++) { const y = (lo + hi) / 2; if (y * h + Math.log(y) > want) hi = y; else lo = y; }
  const y = Math.max((lo + hi) / 2, Math.min(1, m.params.lowest / F));
  s.scale = (s.scale ?? 1) * y; if (was) s.R = Math.ceil(U * k * F * expm1(h * y)); // depth shrinks as the floor grows, so k x F stays
  return s.R - was;
}

/**
 * A match is over. results: { stockId: { result: 'star' | 'quiet' | 'flop' | 'disaster' | null (no numbers), won: true | false | null } }.
 * First the winnings, new coins for the wallets of whoever was right. Then the pot, which moves prices: each player takes from everyone who
 * got a smaller share than they did and pays everyone who got a bigger one, always out of the payer's own price. With ten equal prices that is
 * exactly the pot split by shares(); with different ones a cheap team wins big, and nobody loses more than `pot` of their price. The prices
 * add up to what they were. The coins behind them need not: what a match frees goes to the reserve, and what it lacks comes from there.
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
  const part = shares(P, ids.map((id) => results[id])), at = ids.map((id) => priceOf(m, m.stocks.get(id)));
  const net = ids.map((_, i) => ids.reduce((t, __, j) => { const more = part[i] - part[j]; return t + P.pot * more * (more > 0 ? at[j] : at[i]); }, 0));
  ids.forEach((id, i) => {
    if (Math.abs(net[i]) < 1e-9 * at[i]) return;
    const s = edit(m, 'stocks', id), coins = move(m, s, 1 + net[i] / at[i]); m.reserve -= coins;
    fills.push({ accountId: `company:${id}`, stockId: id, teamId: null, side: net[i] > 0 ? 'buy' : 'sell', n: 0, coins: Math.abs(coins), fee: 0, priceBefore: at[i], priceAfter: priceOf(m, s), reason: 'match' });
  });
  if (m.reserve < 0) { m.minted -= m.reserve; m.reserve = 0; }
  for (const id of ids) forced.push(...settle(m, id));
  return { fills, forced, income };
}
