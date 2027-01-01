// Roster changes: what differs from the source, and moving a team index to its new players, a slice at a time.
// Three kinds: a swap (outId and inId), a join (inId only) and a leave (outId only).
import { U, lineOf, priceOf, buyQuote, sellQuote, coverCost } from './curve.mjs';
import { transact, edit, put, drop, addStock, stockLegs, OrderError } from './state.mjs';
import { reduceLong, settle, tradeStock } from './trade.mjs';
import { rebase } from './basket.mjs';

const HOUR = 36e5;

/** source: [{ team, region, players: [{ id, name }] }] against the market. Teams missing from it, or empty, are ignored. waiting: someone new there can't be listed yet, so nobody leaves without a replacement. */
export function diffRosters(m, source) {
  const out = { swaps: [], joins: [], leaves: [], teams: [] };
  for (const t of source) {
    if (!t.players?.length) continue;
    const team = m.teams.get(t.team);
    if (!team) { out.teams.push(t); continue; }
    const ids = new Set(t.players.map((p) => p.id)), left = team.members.filter((id) => !ids.has(id)), came = t.players.filter((p) => !team.members.includes(p.id));
    // what is under way goes on: its pairs first, and who is joining or leaving alone already is paired last
    const going = [...m.swaps.values()].filter((w) => w.teamId === t.team && w.status === 'running'), pair = (outId, inPlayer) => out.swaps.push({ teamId: t.team, outId, inPlayer });
    for (const w of going) if (w.outId && w.inId && left.includes(w.outId) && came.some((p) => p.id === w.inId)) pair(...left.splice(left.indexOf(w.outId), 1), ...came.splice(came.findIndex((p) => p.id === w.inId), 1));
    const alone = (id) => going.some((w) => (w.outId ?? w.inId) === id && !(w.outId && w.inId));
    left.sort((a, b) => alone(a) - alone(b)); came.sort((a, b) => alone(a.id) - alone(b.id));
    while (left.length && came.length) pair(left.shift(), came.shift());
    for (const inPlayer of came) out.joins.push({ teamId: t.team, inPlayer, of: team.members.length + came.length });
    if (!t.waiting) for (const outId of left) out.leaves.push({ teamId: t.team, outId });
    // changes that were taken back halfway: what they moved goes back as a change of its own (back: true)
    const way = (m.roster.back || []).filter((b) => b.teamId === t.team), here = (id) => id && ids.has(id) && team.members.includes(id), player = (id) => ({ id, name: m.stocks.get(id).name });
    const stray = new Set([...m.legs.values()].filter((l) => l.teamId === t.team && !team.members.includes(l.stockId) && !ids.has(l.stockId) && !going.some((w) => w.inId === l.stockId)).map((l) => l.stockId));
    for (const w of going) if (w.outId && !team.members.includes(w.outId) && !ids.has(w.outId)) stray.add(w.outId);
    for (const outId of stray) {
      const inId = (going.find((w) => w.outId === outId) || way.find((b) => b.outId === outId))?.inId;
      if (here(inId)) out.swaps.push({ teamId: t.team, outId, inPlayer: player(inId), back: true }); else out.leaves.push({ teamId: t.team, outId, back: true });
    }
    for (const w of [...going, ...way]) if (!w.outId && here(w.inId)) out.joins.push({ teamId: t.team, inPlayer: player(w.inId), of: w.of, back: true });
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

/** of: a newcomer without a leaver gets 1 / of what the index holds. how: a random function, or { id, slices } already decided (from the event log). */
export function startSwap(m, { teamId, outId = null, inPlayer = null, of = 1 }, now, how = Math.random) {
  return transact(m, () => {
    const mine = [outId, inPlayer?.id], old = m.roster.back || [], back = old.filter((b) => b.teamId !== teamId || !mine.some((x) => x && (x === b.outId || x === b.inId)));
    if (back.length < old.length) m.roster = { ...m.roster, back };
    const P = m.params, id = how.id || `w${++m.seq}`, span = P.listingHours * HOUR;
    if (inPlayer && !m.stocks.has(inPlayer.id)) addStock(m, { id: inPlayer.id, name: inPlayer.name, teamId, closesAt: now + span });
    const slices = how.slices || pickSlices(m, now, how);
    put(m, 'swaps', { id, teamId, outId, inId: inPlayer?.id ?? null, ...(of > 1 ? { of } : {}), slices, done: 0, status: 'running', proceeds: {}, reopen: {}, ...(how.byHand ? { byHand: true } : {}) });
    return id;
  }).result;
}
export const dueSwaps = (m, now) => [...m.swaps.values()].filter((w) => w.status === 'running' && w.done < w.slices.length && w.slices[w.done] <= now).map((w) => w.id);

/** One slice. Sells its part of what the index holds in the leaver, or for a newcomer alone its part of every player; buys the newcomer, or for a leaver alone the players who stay. After the last slice the team changes. */
export function runSlice(m, id, now) {
  return transact(m, () => {
    if (m.swaps.get(id)?.status !== 'running') throw new OrderError('gone', 'No such swap.');
    const w = edit(m, 'swaps', id), all = w.slices.length, left = Math.max(1, all - w.done), fills = [], forced = [], got = new Map(), touched = new Set();
    // with `of`, n / of is to be gone after the last slice; n is what the slices before have left
    const part = (n) => (w.of ? Math.floor(n / (w.of * all - w.done)) : left === 1 ? n : Math.floor(n / left));
    const at = (s) => priceOf(m, m.stocks.get(s)), note = (stockId, side, n, coins, before, more) => n && fills.push({ accountId: `team:${w.teamId}`, stockId, teamId: w.teamId, side, n, coins, fee: 0, priceBefore: before, priceAfter: at(stockId), reason: 'swap', ...more });
    const on = (s) => { const { k, F } = lineOf(m, m.stocks.get(s)); return [k, F]; };
    const live = (s) => m.stocks.get(s).status === 'live';

    for (const outId of w.outId ? [w.outId] : m.teams.get(w.teamId).members.filter((s) => s !== w.inId)) {
      const legs = stockLegs(m, outId).filter((l) => l.teamId === w.teamId), longs = legs.filter((l) => l.side === 'long').map((l) => [l, part(l.n)]).filter(([, n]) => n > 0), total = longs.reduce((t, [, n]) => t + n, 0);
      if (total) {
        const before = at(outId), q = sellQuote(m.stocks.get(outId).R, ...on(outId), total);
        edit(m, 'stocks', outId).R = q.R;
        for (const [a, c] of share(q.coins, longs.map(([l, n]) => [l.accountId, n]), total)) got.set(a, (got.get(a) || 0) + c);
        for (const [l, n] of longs) reduceLong(m, l.id, n);
        note(outId, 'sell', total, q.coins, before);
      }
      for (const { id: legId } of legs.filter((l) => l.side === 'short')) {
        const l = edit(m, 'legs', legId), n = part(l.n); if (!n) continue;
        const s = edit(m, 'stocks', outId), before = at(outId), cost = coverCost(s.R, ...on(outId), n), locked = n === l.n ? l.locked : Math.floor((l.locked * n) / l.n), back = locked - cost;
        if (back < 0) continue; // left for the ordinary forced close
        s.R += cost; s.shorts -= n; edit(m, 'accounts', l.accountId).cash += back; w.reopen[l.accountId] = (w.reopen[l.accountId] || 0) + back;
        if (n === l.n) drop(m, 'legs', legId); else { l.cost -= Math.floor((l.cost * n) / l.n); l.n -= n; l.locked -= locked; }
        note(outId, 'cover', n, cost, before, { paidTo: l.accountId, back });
      }
      touched.add(outId);
    }
    if (w.inId && !live(w.inId)) for (const [a, c] of got) w.proceeds[a] = (w.proceeds[a] || 0) + c;
    else {
      const to = w.inId ? [w.inId] : staying(m, w), parts = evenly(to.length || 1);
      to.forEach((s, i) => { buyFor(m, w, s, [...got].map(([a, c]) => [a, parts(c, i)]).filter(([, c]) => c > 0), note); touched.add(s); });
      if (!to.length) for (const [a, c] of got) edit(m, 'accounts', a).cash += c; // nobody left to buy
    }
    w.done++;
    for (const s of touched) forced.push(...settle(m, s));
    if (w.done >= all && (!w.inId || live(w.inId))) finish(m, w, now, fills);
    return { fills, forced };
  }).result;
}
/** The i-th of n equal parts, in whole millionths. */
const evenly = (n) => (coins, i) => Math.floor(coins / n) + (i < coins % n ? 1 : 0);
/** Who gets a leaver's coins: the team's other players, without those being sold themselves if there are any more. */
function staying(m, w) {
  const going = new Set([...m.swaps.values()].filter((x) => x.teamId === w.teamId && x.status === 'running' && x.outId).map((x) => x.outId)), rest = m.teams.get(w.teamId).members.filter((s) => s !== w.outId && m.stocks.get(s).status === 'live'), stay = rest.filter((s) => !going.has(s));
  return stay.length ? stay : rest;
}
/** Split coins or shares by weight; what rounding leaves goes to the first. */
function share(amount, weights, total) {
  const out = weights.map(([a, n]) => [a, Number((BigInt(amount) * BigInt(n)) / BigInt(total))]);
  if (out.length) out[0][1] += amount - out.reduce((t, [, x]) => t + x, 0);
  return out;
}
function buyFor(m, w, stockId, got, note) {
  const coins = got.reduce((t, [, c]) => t + c, 0);
  if (!coins) return;
  const s = edit(m, 'stocks', stockId), { k, F } = lineOf(m, s), before = priceOf(m, s), q = buyQuote(s.R, k, F, coins);
  s.R = q.R; s.longs += q.n;
  const shares = share(q.n, got, coins);
  got.forEach(([accountId, c], i) => {
    const n = shares[i][1], id = `${accountId}|${stockId}|${w.teamId}`;
    if (!n) return;
    if (m.legs.has(id)) { const l = edit(m, 'legs', id); l.n += n; l.cost += c; } else put(m, 'legs', { id, accountId, stockId, teamId: w.teamId, side: 'long', n, locked: 0, cost: c, seq: ++m.seq });
  });
  note(stockId, 'buy', q.n, coins, before);
}
function changeTeam(m, w) {
  const was = m.teams.get(w.teamId).members, now = w.outId && w.inId ? was.map((x) => (x === w.outId ? w.inId : x)) : [...was.filter((x) => x !== w.outId), ...(w.inId ? [w.inId] : [])];
  rebase(m, w.teamId, [...new Set(now)]);
  if (w.outId && m.stocks.get(w.outId).teamId === w.teamId) edit(m, 'stocks', w.outId).teamId = null;
  if (w.inId) edit(m, 'stocks', w.inId).teamId = w.teamId;
}
function finish(m, w, now, fills = []) {
  changeTeam(m, w);
  const to = w.inId ? [w.inId] : staying(m, w), part = evenly(to.length || 1);
  for (const [accountId, back] of Object.entries(w.reopen)) to.forEach((stockId, i) => { // where there is no room for the short, the coins stay cash
    const c = Math.min(part(back, i), m.accounts.get(accountId).cash), was = m.tx && structuredClone(m.stocks.get(stockId));
    try { if (c >= m.params.minOrder * U) fills.push(tradeStock(m, { accountId, stockId, teamId: w.teamId, side: 'short', coins: c, system: true }, now).fill); } catch (e) { if (!(e instanceof OrderError) || JSON.stringify(was) !== JSON.stringify(m.stocks.get(stockId))) throw e; }
  });
  drop(m, 'swaps', w.id);
}
/** Stop: slices already done stand, and the way back is noted for diffRosters. Coins waiting for the newcomer's IPO still go into it. */
export function cancelSwap(m, id) {
  transact(m, () => {
    const w = m.swaps.get(id); if (!w) throw new OrderError('gone', 'No such swap.');
    // a swap goes back as the opposite swap; a leaver takes back from each of the others what they got of theirs; a newcomer alone simply leaves
    const others = m.teams.get(w.teamId).members.length - 1;
    if (w.done && w.outId && (w.inId || others)) m.roster = { ...m.roster, back: [...(m.roster.back || []), { teamId: w.teamId, outId: w.inId, inId: w.outId, ...(w.inId ? {} : { of: (others * w.slices.length) / w.done + 1 }) }] };
    if (Object.keys(m.swaps.get(id).proceeds).length) edit(m, 'swaps', id).status = 'cancelled'; else drop(m, 'swaps', id);
  });
}

/** Just before these players open: finish their swaps' selling and pledge the coins. Returns the swaps to complete. */
export function deliver(m, opening, now) {
  const ws = [...m.swaps.values()].filter((w) => opening.includes(w.inId)).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const { id } of ws) {
    while (m.swaps.get(id).status === 'running' && m.swaps.get(id).done < m.swaps.get(id).slices.length) runSlice(m, id, now);
    const s = m.swaps.get(id);
    if (s.status === 'running' && s.outId && stockLegs(m, s.outId).some((l) => l.teamId === s.teamId)) runSlice(m, id, now); // bought since the last slice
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
