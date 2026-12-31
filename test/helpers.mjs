import { newMarket, addStock, addTeam, addAccount, checkInvariants, transact, put } from '../src/engine/state.mjs';
import { price, U } from '../src/engine/curve.mjs';
export { U };
export const NOW = Date.parse('2027-01-20T12:00:00Z');
export const near = (a, b, e = 0.001) => { if (!(Math.abs(a - b) < e)) throw new Error(`${a} is not near ${b}`); };
export const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** A live market with k = 1000. Every stock's pool was paid in by account 'whale', who holds all its shares at the current price. */
export function liveMarket({ stocks = ['a'], pool = 90_000, accounts = ['u'], teams = {} } = {}) {
  const m = newMarket({ season: 2027 });
  m.phase = 'live'; m.k = 1000;
  transact(m, () => {
    for (const s of stocks) addStock(m, { id: s, name: s, status: 'live' });
    for (const [id, members] of Object.entries(teams)) addTeam(m, { id, name: id, region: 'EMEA', members });
    for (const a of ['whale', ...accounts]) addAccount(m, { id: a, name: a, createdAt: NOW - 30 * 864e5, founder: true });
    const whale = m.accounts.get('whale');
    const spent = pool * U * stocks.length;
    m.minted += spent; // the whale's extra coins, so the books balance
    for (const s of stocks) {
      const st = m.stocks.get(s);
      st.R = pool * U;
      const n = Math.floor(st.R / price(st.R, m.k, m.params.floor));
      put(m, 'legs', { id: `whale|${s}|`, accountId: 'whale', stockId: s, teamId: null, side: 'long', n, locked: 0, cost: st.R, seq: 0 });
      st.longs = n; st.openPrice = price(st.R, m.k, m.params.floor);
    }
  });
  checkInvariants(m);
  return m;
}
export const code = (c) => (e) => { if (e.code !== c) throw new Error(`expected ${c}, got ${e.code}: ${e.message}`); return true; };
