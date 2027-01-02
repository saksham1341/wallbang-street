// What an account is worth: what it would hold if everything were closed now, its own price impact included, fees not.
import { lineOf, sellQuote, coverCost } from './curve.mjs';
import { accountLegs, accountPledges } from './state.mjs';

/** Per stock: { stockId: { long, short, longValue, cover, locked } }, direct and team legs together. */
export function positions(m, accountId) {
  const by = {};
  for (const l of accountLegs(m, accountId)) {
    const p = (by[l.stockId] ??= { long: 0, short: 0, locked: 0 });
    p[l.side] += l.n; p.locked += l.locked;
  }
  for (const [id, p] of Object.entries(by)) {
    const s = m.stocks.get(id), { R } = s, { k, F } = lineOf(m, s);
    p.longValue = p.long ? sellQuote(R, k, F, p.long).coins : 0;
    p.cover = coverCost(R, k, F, p.short);
  }
  return by;
}

export function accountValue(m, accountId) {
  let v = m.accounts.get(accountId).cash;
  for (const p of Object.values(positions(m, accountId))) v += p.longValue + p.locked - p.cover;
  for (const p of accountPledges(m, accountId)) v += p.coins;
  for (const w of m.swaps.values()) v += w.proceeds?.[accountId] || 0;
  return v;
}

/** Every account's value now, and what it has been given since it joined. */
export const marksOf = (m) => [...m.accounts.values()].map((a) => [a.id, accountValue(m, a.id), a.salary || 0]);
/** Every account's value now. */
export const sampleValues = (m) => new Map([...m.accounts.keys()].map((id) => [id, accountValue(m, id)]));

/**
 * A leaderboard from value samples (the hourly ones of the last 72 hours; for a live board, just the current one).
 * An hour before an account existed counts as `start` coins, so joining late can't dodge the average.
 * With a baseline it ranks by gain since then; accounts that did not exist then count from `start`. `given` is what someone was simply given
 * since then: it counts as put in, not as won.
 */
export function board(samples, { baseline = null, exclude = new Set(), start = 0, given = () => 0 } = {}) {
  const sum = new Map(), from = (id) => baseline.get(id) ?? start;
  for (const s of samples) for (const [id, v] of s) { const x = sum.get(id) || [0, 0]; x[0] += v; x[1]++; sum.set(id, x); }
  const rows = [];
  for (const [accountId, [t, n]] of sum) {
    if (exclude.has(accountId) || (baseline && !from(accountId))) continue;
    const value = (t + (samples.length - n) * (baseline ? from(accountId) : start)) / samples.length;
    rows.push({ accountId, value, gain: baseline ? value / (from(accountId) + given(accountId)) - 1 : null });
  }
  const by = baseline ? 'gain' : 'value';
  rows.sort((a, b) => b[by] - a[by] || (a.accountId < b.accountId ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i && rows[i - 1][by] === r[by] ? rows[i - 1].rank : i + 1; });
  return rows;
}
