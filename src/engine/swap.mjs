// Roster changes: what differs from the source, and moving a team index from one player to the next, a slice at a time.
import { U, price, buyQuote, sellQuote, coverCost } from './curve.mjs';
import { transact, edit, put, drop, addStock, stockLegs, OrderError } from './state.mjs';
import { reduceLong, settle, tradeStock } from './trade.mjs';
import { rebase } from './basket.mjs';

const HOUR = 36e5, FULL = 5;

/** source: [{ team, region, players: [{ id, name }] }] against the market. Teams missing from it, or empty, are ignored. */
export function diffRosters(m, source) {
  const out = { swaps: [], joins: [], teams: [] };
  for (const t of source) {
    if (!t.players?.length) continue;
    const team = m.teams.get(t.team);
    if (!team) { out.teams.push(t); continue; }
    const ids = new Set(t.players.map((p) => p.id)), left = team.members.filter((id) => !ids.has(id)), came = t.players.filter((p) => !team.members.includes(p.id));
    const pairs = Math.min(left.length, came.length);
    for (let i = 0; i < pairs; i++) out.swaps.push({ teamId: t.team, outId: left[i], inPlayer: came[i] });
    came.slice(pairs, pairs + Math.max(0, FULL - team.members.length)).forEach((player) => out.joins.push({ teamId: t.team, player }));
  }
  return out;
}
/** Which changes have lasted `hold` ms. pending: { key: first seen }; a key not seen this time is forgotten. */
export function observe(pending, keys, now, hold) {
  const next = Object.fromEntries(keys.map((k) => [k, pending[k] ?? now]));
  return { pending: next, ready: keys.filter((k) => now - next[k] >= hold) };
}

/** When a swap's slices run: random moments in the day after `now`. */
export const pickSlices = (m, now, random = Math.random) => Array.from({ length: m.params.swapSlices }, () => now + 1 + Math.floor(random() * (m.params.listingHours * HOUR - 1))).sort((a, b) => a - b);

/** how: a random function, or { id, slices } already decided (from the event log). */
export function startSwap(m, { teamId, outId, inPlayer }, now, how = Math.random) {
  return transact(m, () => {
    const P = m.params, id = how.id || `w${++m.seq}`, span = P.listingHours * HOUR;
    if (!m.stocks.has(inPlayer.id)) addStock(m, { id: inPlayer.id, name: inPlayer.name, teamId, closesAt: now + span });
    const slices = how.slices || pickSlices(m, now, how);
    put(m, 'swaps', { id, teamId, outId, inId: inPlayer.id, slices, done: 0, status: 'running', proceeds: {}, reopen: {}, ...(how.byHand ? { byHand: true } : {}) });
    return id;
  }).result;
}
export const dueSwaps = (m, now) => [...m.swaps.values()].filter((w) => w.status === 'running' && w.done < w.slices.length && w.slices[w.done] <= now).map((w) => w.id);

/** Move 1 / (slices left) of what the index holds in the leaver; after the last slice the team changes. */
export function runSlice(m, id, now) {
  return transact(m, () => {
    if (m.swaps.get(id)?.status !== 'running') throw new OrderError('gone', 'No such swap.');
    const w = edit(m, 'swaps', id), F = m.params.floor, left = w.slices.length - w.done, part = (n) => (left === 1 ? n : Math.floor(n / left)), fills = [], forced = [];
    const at = (s) => price(m.stocks.get(s).R, m.k, F), note = (stockId, side, n, coins, before, more) => n && fills.push({ accountId: `team:${w.teamId}`, stockId, teamId: w.teamId, side, n, coins, fee: 0, priceBefore: before, priceAfter: at(stockId), reason: 'swap', ...more });
    const legs = stockLegs(m, w.outId).filter((l) => l.teamId === w.teamId);

    const longs = legs.filter((l) => l.side === 'long').map((l) => [l, part(l.n)]).filter(([, n]) => n > 0), total = longs.reduce((t, [, n]) => t + n, 0);
    if (total) {
      const before = at(w.outId), q = sellQuote(m.stocks.get(w.outId).R, m.k, F, total);
      edit(m, 'stocks', w.outId).R = q.R;
      const got = share(q.coins, longs.map(([l, n]) => [l.accountId, n]), total);
      for (const [l, n] of longs) reduceLong(m, l.id, n);
      note(w.outId, 'sell', total, q.coins, before);
      if (m.stocks.get(w.inId).status === 'live') buyFor(m, w, got, q.coins, note); else for (const [a, c] of got) w.proceeds[a] = (w.proceeds[a] || 0) + c;
    }
    for (const { id: legId } of legs.filter((l) => l.side === 'short')) {
      const l = edit(m, 'legs', legId), n = part(l.n); if (!n) continue;
      const s = edit(m, 'stocks', w.outId), before = at(w.outId), cost = coverCost(s.R, m.k, F, n), locked = n === l.n ? l.locked : Math.floor((l.locked * n) / l.n), back = locked - cost;
      if (back < 0) continue; // left for the ordinary forced close
      s.R += cost; s.shorts -= n; edit(m, 'accounts', l.accountId).cash += back; w.reopen[l.accountId] = (w.reopen[l.accountId] || 0) + back;
      if (n === l.n) drop(m, 'legs', legId); else { l.cost -= Math.floor((l.cost * n) / l.n); l.n -= n; l.locked -= locked; }
      note(w.outId, 'cover', n, cost, before, { paidTo: l.accountId, back });
    }
    w.done++;
    forced.push(...settle(m, w.outId)); if (m.stocks.get(w.inId).status === 'live') forced.push(...settle(m, w.inId));
    if (w.done === w.slices.length && m.stocks.get(w.inId).status === 'live') finish(m, w, now, fills);
    return { fills, forced };
  }).result;
}
/** Split coins or shares by weight; what rounding leaves goes to the first. */
function share(amount, weights, total) {
  const out = weights.map(([a, n]) => [a, Number((BigInt(amount) * BigInt(n)) / BigInt(total))]);
  if (out.length) out[0][1] += amount - out.reduce((t, [, x]) => t + x, 0);
  return out;
}
function buyFor(m, w, got, coins, note) {
  const s = edit(m, 'stocks', w.inId), before = price(s.R, m.k, m.params.floor), q = buyQuote(s.R, m.k, m.params.floor, coins);
  s.R = q.R; s.longs += q.n;
  const shares = share(q.n, got, coins);
  got.forEach(([accountId, c], i) => {
    const n = shares[i][1], id = `${accountId}|${w.inId}|${w.teamId}`;
    if (!n) return;
    if (m.legs.has(id)) { const l = edit(m, 'legs', id); l.n += n; l.cost += c; } else put(m, 'legs', { id, accountId, stockId: w.inId, teamId: w.teamId, side: 'long', n, locked: 0, cost: c, seq: ++m.seq });
  });
  note(w.inId, 'buy', q.n, coins, before);
}
function changeTeam(m, w) {
  rebase(m, w.teamId, m.teams.get(w.teamId).members.map((x) => (x === w.outId ? w.inId : x)));
  if (m.stocks.get(w.outId).teamId === w.teamId) edit(m, 'stocks', w.outId).teamId = null;
  edit(m, 'stocks', w.inId).teamId = w.teamId;
}
function finish(m, w, now, fills = []) {
  changeTeam(m, w);
  for (const [accountId, back] of Object.entries(w.reopen)) { // where there is no room for the short, the coins stay cash
    const c = Math.min(back, m.accounts.get(accountId).cash);
    const was = m.tx && structuredClone(m.stocks.get(w.inId));
    try { if (c >= m.params.minOrder * U) fills.push(tradeStock(m, { accountId, stockId: w.inId, teamId: w.teamId, side: 'short', coins: c, system: true }, now).fill); } catch (e) { if (!(e instanceof OrderError) || JSON.stringify(was) !== JSON.stringify(m.stocks.get(w.inId))) throw e; }
  }
  drop(m, 'swaps', w.id);
}
/** Stop: slices already done stand. Coins waiting for the newcomer's IPO still go into it. */
export function cancelSwap(m, id) {
  transact(m, () => { if (!m.swaps.has(id)) throw new OrderError('gone', 'No such swap.'); if (Object.keys(m.swaps.get(id).proceeds).length) edit(m, 'swaps', id).status = 'cancelled'; else drop(m, 'swaps', id); });
}

/** Just before these players open: finish their swaps' selling and pledge the coins. Returns the swaps to complete. */
export function deliver(m, opening, now) {
  const ws = [...m.swaps.values()].filter((w) => opening.includes(w.inId)).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const { id } of ws) {
    while (m.swaps.get(id).status === 'running' && m.swaps.get(id).done < m.swaps.get(id).slices.length) runSlice(m, id, now);
    const w = edit(m, 'swaps', id);
    for (const [accountId, coins] of Object.entries(w.proceeds)) {
      const key = `${accountId}|stock|${w.inId}|${w.teamId}`, sum = coins + (m.pledges.get(key)?.coins || 0); // two swaps can bring in the same player: one stopped, one started again
      put(m, 'pledges', { id: key, accountId, target: 'stock', targetId: w.inId, teamId: w.teamId, coins: sum, split: [[w.inId, sum]] });
    }
    w.proceeds = {};
  }
  return ws.map((w) => w.id);
}
export function membersFor(m, ids, now = 0) { for (const id of ids) { const w = edit(m, 'swaps', id); if (w.status === 'running') finish(m, w, now); else drop(m, 'swaps', id); } }
