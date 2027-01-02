// Simulated crowds and cheats, through the same engine the site runs. `node sim/sim.mjs` prints a table.
import { pathToFileURL } from 'node:url';
import { newMarket, addStock, addTeam, addAccount, transact, checkInvariants, accountLegs } from '../src/engine/state.mjs';
import { U, price } from '../src/engine/curve.mjs';
import { setPledge, closeIpo, openTrading } from '../src/engine/ipo.mjs';
import { trade } from '../src/engine/trade.mjs';
import { accountValue } from '../src/engine/value.mjs';
import { season as S } from '../src/engine/params.mjs';
import { startSwap, runSlice } from '../src/engine/swap.mjs';

const DAY = 864e5;
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const attempt = (fn) => { try { return fn(); } catch (e) { if (!e.code) throw e; return null; } };

/** 48 teams of five; fame is uneven. Everyone puts most of their coins into 8 or so pledges. */
export function launch({ users, r, params = {}, extra = [] }) {
  const m = newMarket({ season: 2027, params }), ids = Array.from({ length: 240 }, (_, i) => `p${i}`), T0 = S.ipoStart + 1;
  const rankOf = ids.map((_, i) => i); for (let i = 239; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [rankOf[i], rankOf[j]] = [rankOf[j], rankOf[i]]; }
  const w = rankOf.map((x) => 1 / (1 + x) ** 0.7), cum = []; w.reduce((t, x, i) => (cum[i] = t + x), 0);
  const pick = () => { const x = r() * cum[239]; let lo = 0, hi = 239; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < x) lo = mid + 1; else hi = mid; } return ids[lo]; };
  transact(m, () => {
    ids.forEach((id, i) => addStock(m, { id, name: id, teamId: `t${Math.floor(i / 5)}` }));
    for (let t = 0; t < 48; t++) addTeam(m, { id: `t${t}`, name: `t${t}`, members: ids.slice(t * 5, t * 5 + 5) });
    for (let u = 0; u < users; u++) addAccount(m, { id: `u${u}`, name: '', createdAt: T0 });
    for (const id of extra) addAccount(m, { id, name: '', createdAt: T0 });
  });
  for (let u = 0; u < users; u++) for (let i = 0; i < 8; i++) {
    const team = r() < 0.2, s = pick();
    attempt(() => setPledge(m, { accountId: `u${u}`, target: team ? 'team' : 'stock', id: team ? m.stocks.get(s).teamId : s, coins: Math.floor(r() * 2000 * U) }, T0));
  }
  return { m, ids, pick, weakest: ids[rankOf.indexOf(239)], middle: ids[rankOf.indexOf(120)] };
}
const start = (m) => { closeIpo(m); openTrading(m); };

/** A crowd trading for days: news lifts or sinks some players, people chase it, short it, back teams, or just fiddle. */
export function simulate({ users, orders, seed, params = {} }) {
  const r = rng(seed), { m, ids, pick } = launch({ users, r, params });
  start(m); checkInvariants(m);
  const perDay = users * 3, F = m.params.floor, at = (id) => price(m.stocks.get(id).R, m.k, F);
  let now = S.open, news = [], before = ids.map(at), filled = 0, liquidated = 0, recalled = 0, worst = 0; const moves = [], tops = [];
  const opened = ids.map(at);
  for (let i = 0; i < orders; i++) {
    if (i % perDay === 0) {
      if (i) { const p = ids.map(at); p.forEach((x, j) => { const d = Math.abs(x / before[j] - 1); if (d > 0) moves.push(d); worst = Math.max(worst, d); }); tops.push(Math.max(...p.map((x, j) => Math.abs(x / before[j] - 1)))); before = p; }
      news = Array.from({ length: 12 }, () => [pick(), r() < 0.5]);
    }
    now += DAY / perDay;
    const u = `u${Math.floor(r() * users)}`, a = m.accounts.get(u), hot = r() < 0.4 ? news[Math.floor(r() * news.length)] : null;
    const id = hot ? hot[0] : pick(), up = hot ? hot[1] : r() < 0.5, team = r() < 0.15;
    const legs = accountLegs(m, u), held = legs.filter((l) => l.stockId === id);
    let o;
    if (up) o = held.some((l) => l.side === 'short') ? { side: 'cover', fraction: 1 } : { side: 'buy' };
    else o = held.some((l) => l.side === 'long') ? { side: 'sell', fraction: r() < 0.5 ? 1 : 0.5 } : r() < 0.5 ? { side: 'short' } : null;
    if (!o) { const l = legs[Math.floor(r() * legs.length)]; if (!l) continue; o = { side: l.side === 'long' ? 'sell' : 'cover', fraction: 1, id: l.stockId, leg: l }; }
    const opening = o.side === 'buy' || o.side === 'short', teamId = opening ? (team ? m.stocks.get(id).teamId : null) : (o.leg || held.find((l) => (l.side === 'long') === (o.side === 'sell'))).teamId;
    if (opening) o.coins = Math.floor(a.cash * (0.05 + 0.3 * r()));
    const res = attempt(() => trade(m, { accountId: u, target: teamId ? 'team' : 'stock', id: teamId || o.id || id, side: o.side, coins: o.coins, fraction: o.fraction }, now));
    if (!res) continue;
    filled++; for (const f of res.forced) f.reason === 'liquidated' ? liquidated++ : recalled++;
    if (i % 500 === 0) checkInvariants(m);
  }
  let invariantOk = true; try { checkInvariants(m); } catch { invariantOk = false; }
  const vals = [...m.accounts.keys()].map((id) => accountValue(m, id) / U).sort((a, b) => a - b);
  return { invariantOk, filled, minted: m.minted / U, own: m.stocks.size * m.params.ownCoins, k: m.k, opens: [median(opened), Math.max(...opened)], medianDailyMove: median(moves), topDailyMove: median(tops), worstDailyMove: worst, liquidated, recalled, reserve: m.reserve / U, values: [vals[0], median(vals), vals.at(-1)] };
}

/**
 * One person with alts and a stock nobody watches: the main pledges the most it can on it, the alts buy it for a week, the
 * main sells out. kind 'fresh': alts made after the IPO; 'founder': made before it. Nobody else trades (their best case).
 */
export function pump({ users, seed, alts, kind, params = {}, target = 'weakest' }) {
  const r = rng(seed), names = Array.from({ length: alts }, (_, i) => `alt${i}`), L = launch({ users, r, params, extra: ['main', ...(kind === 'founder' ? names : [])] }), { m } = L, id = L[target];
  setPledge(m, { accountId: 'main', target: 'stock', id, coins: 2500 * U }, S.ipoStart + 1);
  start(m);
  if (kind === 'fresh') transact(m, () => names.forEach((n) => addAccount(m, { id: n, name: '', createdAt: S.open })));
  const all = ['main', ...names], worth = (who) => who.reduce((t, a) => t + accountValue(m, a), 0) / U, was = [worth(['main']), worth(all)], p0 = price(m.stocks.get(id).R, m.k, m.params.floor);
  for (let d = 0; d < 7; d++) for (const n of names) for (const c of [2400, 1000, 490, 240, 190]) if (attempt(() => trade(m, { accountId: n, target: 'stock', id, side: 'buy', coins: c * U }, S.open + d * DAY + 1))) break;
  const p1 = price(m.stocks.get(id).R, m.k, m.params.floor), scored = accountValue(m, 'main') / U;
  for (const who of all) for (let i = 0; i < 60 && accountLegs(m, who).some((l) => l.stockId === id); i++) for (const f of [1, 0.5, 0.2, 0.05]) if (attempt(() => trade(m, { accountId: who, target: 'stock', id, side: 'sell', fraction: f }, S.open + 8 * DAY))) break;
  checkInvariants(m);
  return { open: p0, peak: p1, main: (worth(['main']) - was[0]) / 10_000, score: (scored - was[0]) / 10_000, group: worth(all) - was[1] };
}

/** Someone sees a swap coming, shorts the leaver and buys the newcomer the moment before, and closes after. Gains as shares of 10,000. */
export function frontRun({ users, seed, params = {}, backers = 0.3 }) {
  const go = (attack) => {
    const r = rng(seed), { m, ids } = launch({ users, r, params, extra: ['runner'] }); start(m);
    for (let u = 0; u < users * backers; u++) attempt(() => trade(m, { accountId: `u${u}`, target: 'team', id: 't0', side: 'buy', coins: Math.floor(m.accounts.get(`u${u}`).cash * 0.8) }, S.open + 1));
    const holders = [...new Set([...m.legs.values()].filter((l) => l.teamId === 't0').map((l) => l.accountId))], worth = () => holders.reduce((t, a) => t + accountValue(m, a), 0) / U, [out, inn] = [ids[4], ids[9]], was = worth();
    const one = (o) => [1000, 700, 400, 200].some((c) => attempt(() => trade(m, { accountId: 'runner', target: 'stock', ...o, coins: c * U }, S.open + 2)));
    if (attack) { for (let i = 0; i < 3; i++) { one({ id: out, side: 'short' }); one({ id: inn, side: 'buy' }); } }
    const w = startSwap(m, { teamId: 't0', outId: out, inPlayer: { id: inn, name: inn } }, S.open + 3); for (const t of [...m.swaps.get(w).slices]) runSlice(m, w, t);
    for (const [id, side] of [[out, 'cover'], [inn, 'sell']]) attempt(() => trade(m, { accountId: 'runner', target: 'stock', id, side, fraction: 1 }, S.open + 2 * DAY));
    checkInvariants(m); return { runner: accountValue(m, 'runner') / U, change: worth() - was, n: holders.length };
  };
  const a = go(true), b = go(false); return { runner: a.runner / 10_000 - 1, holders: (a.change - b.change) / a.n / 10_000, count: a.n };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const users = Number(process.argv[2]), params = JSON.parse(process.argv[3] || '{}'), pc = (x) => `${(100 * x).toFixed(1)}%`;
  for (const seed of [1, 2, 3]) {
    const s = simulate({ users, orders: Math.min(60_000, users * 60), seed, params });
    console.log(`${users} users seed ${seed}: ok=${s.invariantOk} minted=${s.minted} depth=${s.k.toFixed(0)} opens median ${s.opens[0].toFixed(0)} top ${s.opens[1].toFixed(0)} | day move median ${pc(s.medianDailyMove)} top ${pc(s.topDailyMove)} worst ${pc(s.worstDailyMove)} | liquidated ${s.liquidated} recalled ${s.recalled} of ${s.filled} | values ${s.values.map(Math.round)}`);
  }
  { const f = frontRun({ users, seed: 1, params }); console.log(`${users} users front-running a swap: runner ${pc(f.runner)}, each of ${f.count} team holders ${pc(f.holders)}`); }
  for (const kind of ['fresh', 'founder']) for (const alts of [5, 20]) for (const target of ['weakest', 'middle']) {
    const x = pump({ users, seed: 1, alts, kind, params, target });
    console.log(`${users} users pump ${target} with ${alts} ${kind} alts: ${x.open.toFixed(0)} to ${x.peak.toFixed(0)}, main ${pc(x.main)}, group ${x.group.toFixed(0)}`);
  }
}
