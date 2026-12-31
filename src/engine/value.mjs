// What an account is worth: what it would hold if everything were closed now, its own price impact included, fees not.
import { sellQuote, coverCost } from './curve.mjs';
import { accountLegs } from './state.mjs';

/** Per stock: { stockId: { long, short, longValue, cover, locked } }, direct and team legs together. */
export function positions(m, accountId) {
  const by = {}, F = m.params.floor;
  for (const l of accountLegs(m, accountId)) {
    const p = (by[l.stockId] ??= { long: 0, short: 0, locked: 0 });
    p[l.side] += l.n; p.locked += l.locked;
  }
  for (const [id, p] of Object.entries(by)) {
    const { R } = m.stocks.get(id);
    p.longValue = p.long ? sellQuote(R, m.k, F, p.long).coins : 0;
    p.cover = coverCost(R, m.k, F, p.short);
  }
  return by;
}

export function accountValue(m, accountId) {
  let v = m.accounts.get(accountId).cash;
  for (const p of Object.values(positions(m, accountId))) v += p.longValue + p.locked - p.cover;
  for (const p of m.pledges.values()) if (p.accountId === accountId) v += p.coins;
  for (const w of m.swaps.values()) v += w.proceeds?.[accountId] || 0;
  return v;
}
