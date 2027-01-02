// The owner copies what one account has invested in to another. None of the limits for players apply.
import { U, lineOf, priceOf } from './curve.mjs';
import { ln1p, expm1 } from './math.mjs';
import { edit, put, accountLegs, accountPledges, OrderError } from './state.mjs';
import { settle } from './trade.mjs';

/** Make room for `n` more shares (below 0: fewer) without moving the price: the curve gets a lower floor and more depth, and the pool what it takes to pay for them all. Returns the coins that took. */
function widen(m, stockId, n) {
  const s = edit(m, 'stocks', stockId), { k, F } = lineOf(m, s), was = s.R, h = ln1p(was / U / k / F), want = Math.max(0, h + n / U / k);
  let lo = 0, hi = Math.exp(h); for (let i = 0; i < 80; i++) { const y = (lo + hi) / 2; if ((h - Math.log(y)) / y > want) lo = y; else hi = y; }
  s.scale = (s.scale ?? 1) * hi; s.R = Math.ceil(U * k * F * expm1(Math.max(0, h - Math.log(hi))));
  return s.R - was;
}

/**
 * `to` gets exactly what `from` has invested in, on top of what it has: the same shares at the same buy-in, so the same profit so far, and no
 * price moves. It pays what `from` paid; what it lacks is added as coins given (they count as put in, not as gained). Coins the pools need past
 * that are new. A short is at most as big as there are shares left to borrow. Returns { fills, forced, copied: [[target, id, coins]] for what is still in an IPO }.
 */
export function copyAccount(m, from, to) {
  const fills = [], forced = [], legs = accountLegs(m, from).map((l) => ({ ...l })).sort((a, b) => (a.side === b.side ? a.seq - b.seq : a.side === 'long' ? -1 : 1)), pledges = accountPledges(m, from).map((p) => structuredClone(p)).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!legs.length && !pledges.length) throw new OrderError('gone', 'There is nothing to copy.');
  const lacks = legs.reduce((t, l) => t + l.cost, 0) + pledges.reduce((t, p) => t + p.coins, 0) - m.accounts.get(to).cash;
  if (lacks > 0) { const a = edit(m, 'accounts', to); a.cash += lacks; a.salary = (a.salary || 0) + lacks; m.minted += lacks; }
  for (const p of pledges) {
    const key = [to, p.target, p.targetId, p.teamId || ''].join('|'), old = m.pledges.get(key), split = new Map(old?.split); for (const [s, c] of p.split) split.set(s, (split.get(s) || 0) + c);
    edit(m, 'accounts', to).cash -= p.coins; put(m, 'pledges', { ...p, id: key, accountId: to, coins: (old?.coins || 0) + p.coins, split: [...split] });
  }
  for (const l of legs) {
    const { stockId, teamId, side } = l, s0 = m.stocks.get(stockId), price = priceOf(m, s0), long = side === 'long', n = long ? l.n : Math.min(l.n, s0.longs - s0.shorts); if (n <= 0) continue;
    const part = n / l.n, cost = Math.round(l.cost * part), locked = Math.round(l.locked * part);
    m.reserve += cost - locked - widen(m, stockId, long ? n : -n); edit(m, 'accounts', to).cash -= cost; edit(m, 'stocks', stockId)[long ? 'longs' : 'shorts'] += n;
    const id = long ? `${to}|${stockId}|${teamId || ''}` : `s${m.seq + 1}`;
    if (m.legs.has(id)) { const x = edit(m, 'legs', id); x.n += n; x.cost += cost; } else put(m, 'legs', { id, accountId: to, stockId, teamId, side, n, locked, cost, seq: ++m.seq });
    fills.push({ accountId: to, stockId, teamId, side: long ? 'buy' : 'short', n, coins: cost, fee: 0, priceBefore: price, priceAfter: priceOf(m, m.stocks.get(stockId)), reason: 'copy' });
  }
  if (m.reserve < 0) { m.minted -= m.reserve; m.reserve = 0; }
  for (const id of new Set(legs.map((l) => l.stockId))) forced.push(...settle(m, id));
  return { fills, forced, copied: pledges.map((p) => [p.target, p.targetId, p.coins]) };
}
