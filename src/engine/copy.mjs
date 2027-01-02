// The owner copies what one account has invested in to another. None of the limits for players apply.
import { U, lineOf, priceOf, buyQuote, sellQuote, sharesFor } from './curve.mjs';
import { edit, put, accountLegs, accountPledges, OrderError } from './state.mjs';
import { positions } from './value.mjs';
import { settle } from './trade.mjs';

/**
 * `to` invests what each of `from`'s picks is worth now, on top of what it has, with its own coins. What it lacks the game adds, as coins
 * given (they count as put in, not as gained). No fee. A short is as big as there are shares left to borrow; the rest stays in cash.
 * Returns { fills, forced, copied: [[target, id, coins]] for what is still in an IPO }.
 */
export function copyAccount(m, from, to) {
  const worth = positions(m, from), fills = [], forced = [], pledges = accountPledges(m, from).map((p) => structuredClone(p)).sort((a, b) => (a.id < b.id ? -1 : 1));
  const legs = accountLegs(m, from).map((l) => { const p = worth[l.stockId]; return { stockId: l.stockId, teamId: l.teamId, side: l.side, coins: Math.floor(l.side === 'long' ? p.longValue * (l.n / p.long) : l.locked - p.cover * (l.n / p.short)) }; }).filter((l) => l.coins > 0);
  if (!legs.length && !pledges.length) throw new OrderError('gone', 'There is nothing to copy.');
  const lacks = [...legs, ...pledges].reduce((t, x) => t + x.coins, 0) - m.accounts.get(to).cash;
  if (lacks > 0) { const a = edit(m, 'accounts', to); a.cash += lacks; a.salary = (a.salary || 0) + lacks; m.minted += lacks; }
  for (const p of pledges) {
    const key = [to, p.target, p.targetId, p.teamId || ''].join('|'), old = m.pledges.get(key), split = new Map(old?.split); for (const [s, c] of p.split) split.set(s, (split.get(s) || 0) + c);
    edit(m, 'accounts', to).cash -= p.coins; put(m, 'pledges', { ...p, id: key, accountId: to, coins: (old?.coins || 0) + p.coins, split: [...split] });
  }
  for (const { stockId, teamId, side, coins } of legs) {
    const s0 = m.stocks.get(stockId), { k, F } = lineOf(m, s0), before = priceOf(m, s0), long = side === 'long';
    const n = long ? buyQuote(s0.R, k, F, coins).n : Math.min(coins < s0.R ? sharesFor(s0.R, k, F, coins) : Infinity, s0.longs - s0.shorts); if (!(n > 0)) continue;
    const spent = long ? coins : sellQuote(s0.R, k, F, n).coins; if (spent <= 0) continue;
    const s = edit(m, 'stocks', stockId); edit(m, 'accounts', to).cash -= spent;
    if (long) {
      const id = `${to}|${stockId}|${teamId || ''}`; s.R += spent; s.longs += n;
      if (m.legs.has(id)) { const l = edit(m, 'legs', id); l.n += n; l.cost += spent; } else put(m, 'legs', { id, accountId: to, stockId, teamId, side, n, locked: 0, cost: spent, seq: ++m.seq });
    } else { s.R -= spent; s.shorts += n; const id = `s${++m.seq}`; put(m, 'legs', { id, accountId: to, stockId, teamId, side, n, locked: 2 * spent, cost: spent, seq: m.seq }); }
    fills.push({ accountId: to, stockId, teamId, side: long ? 'buy' : 'short', n, coins: spent, fee: 0, priceBefore: before, priceAfter: priceOf(m, m.stocks.get(stockId)), reason: 'copy' });
    forced.push(...settle(m, stockId));
  }
  return { fills, forced, copied: pledges.map((p) => [p.target, p.targetId, p.coins]) };
}
