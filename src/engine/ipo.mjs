// The IPO: people pledge coins, and at the end everyone who picked a player pays the same price. Later listings too.
import { U, price } from './curve.mjs';
import { transact, edit, put, drop, addStock, OrderError, accountPledges } from './state.mjs';
import { accountValue } from './value.mjs';
import { rebase } from './basket.mjs';
import { season as S } from './params.mjs';
import { deliver, membersFor } from './swap.mjs';

const HOUR = 36e5;
const fail = (code, msg, extra) => { throw new OrderError(code, msg, extra); };
export const pledgeId = (p) => `${p.accountId}|${p.target}|${p.targetId}|${p.teamId || ''}`;

/** Coins split evenly over players: [[stockId, coins]]. Kept in the pledge; until the IPO closes, a team's follow its lineup (followTeams). */
const split = (ids, coins) => ids.map((id, i) => [id, Math.floor(coins / ids.length) + (i < coins % ids.length ? 1 : 0)]);

/** Set (not add to) an account's pledge for a player or team. 0 removes it. */
export function setPledge(m, { accountId, target, id, coins }, now) {
  return transact(m, () => {
    const P = m.params, a = m.accounts.get(accountId) || fail('gone', 'No such account.');
    if (a.frozen) fail('frozen', 'This account is frozen.');
    if (target !== 'team' && target !== 'stock') fail('gone', 'No such player or team.');
    if (!Number.isSafeInteger(coins) || coins < 0) fail('too_small', 'Enter an amount.');
    const team = target === 'team' && (m.teams.get(id) || fail('gone', 'No such team.'));
    const ids = team ? team.members : [id];
    const stocks = ids.map((s) => m.stocks.get(s) || fail('gone', 'No such player.'));
    if (!stocks.length) fail('gone', 'This team has no players listed yet.');
    if (stocks.some((s) => s.status !== 'ipo')) fail('phase', 'The IPO is over.');
    if (coins && coins < P.minOrder * U * ids.length) fail('too_small', `The smallest investment is ${P.minOrder} coin per player.`);
    if (coins && stocks.some((s) => s.frozen)) fail('frozen', 'This player is paused.');
    if (stocks.some((s) => s.closesAt !== stocks[0].closesAt)) fail('phase', 'These players open at different times. Invest in them one by one.');
    const main = m.phase === 'ipo', ends = main ? S.ipoEnd : Math.min(...stocks.map((s) => s.closesAt));
    if (now >= ends || (main && now < S.ipoStart)) fail('phase', now >= ends ? 'The IPO is over.' : 'The IPO has not started.');
    const key = pledgeId({ accountId, target, targetId: id }), old = m.pledges.get(key), was = old?.coins || 0;
    // judged player by player: the team's five may have changed since the pledge was made
    const next = split(ids, coins), had = new Map(old?.split), rise = next.map(([s, c]) => [s, c - (had.get(s) || 0)]).filter(([, d]) => d > 0);
    const falls = [...had].some(([s, c]) => c > (new Map(next).get(s) || 0));
    if (falls && now > ends - (main ? P.ipoLockHours : P.listingLockHours) * HOUR) fail('phase', 'You can only add coins this close to the end.');
    if (coins - was > a.cash) fail('cash', 'Not enough coins.', { max: was + a.cash });
    edit(m, 'accounts', accountId).cash -= coins - was;
    if (coins) put(m, 'pledges', { id: key, accountId, target, targetId: id, teamId: team ? id : null, coins, split: next }); else drop(m, 'pledges', key);
    const cap = P.capValue * (main ? P.startCash * U : accountValue(m, accountId)), on = new Map();
    for (const p of accountPledges(m, accountId)) for (const [s, c] of p.split) on.set(s, (on.get(s) || 0) + c);
    for (const [s] of rise) if (on.get(s) > cap) fail('cap_value', `You can put at most ${P.capValue * 100}% of your coins on one player.`, { stockId: s });
  });
}

/** Team pledges that are not on exactly the team's players of now. */
export const astray = (m) => [...m.pledges.values()].filter((p) => p.target === 'team' && m.teams.get(p.targetId)?.members.length && p.split.map(([s]) => s).join('|') !== m.teams.get(p.targetId).members.join('|'));
/** Put them there: the same coins, over other players. */
export function followTeams(m, teams) {
  for (const p of astray(m)) if (teams.includes(p.targetId)) put(m, 'pledges', { ...p, split: split(m.teams.get(p.targetId).members, p.coins) });
}

/** Turn the pledges on these players into shares at each player's opening price. */
function openStocks(m, ids) {
  const set = new Set(ids), parts = [];
  for (const p of [...m.pledges.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const due = p.split.filter(([s]) => set.has(s));
    if (!due.length) continue;
    for (const [stockId, coins] of due) if (coins) parts.push({ accountId: p.accountId, stockId, teamId: p.teamId, coins });
    const rest = p.split.filter(([s]) => !set.has(s));
    if (rest.length) put(m, 'pledges', { ...p, split: rest, coins: rest.reduce((t, [, c]) => t + c, 0) }); else drop(m, 'pledges', p.id);
  }
  for (const x of parts) edit(m, 'stocks', x.stockId).R += x.coins;
  if (m.phase === 'ipo') {
    const total = parts.reduce((t, x) => t + x.coins, 0) / U;
    const main = ids.filter((id) => m.teams.get(m.stocks.get(id).teamId)?.tier !== 'qualifier').length || ids.length; // most coins go to them; counting the qualifiers' hundreds would leave everyone's price jumpy
    m.k = Math.max(total / ((m.params.targetOpen - m.params.floor) * main), m.params.minDepth);
  }
  for (const id of ids) { const s = edit(m, 'stocks', id); s.status = 'live'; s.closesAt = null; s.openPrice = price(s.R, m.k, m.params.floor); }
  parts.sort((a, b) => (a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0));
  for (const x of parts) {
    const s = edit(m, 'stocks', x.stockId), n = Math.floor(x.coins / s.openPrice), id = `${x.accountId}|${x.stockId}|${x.teamId || ''}`;
    if (!n) continue;
    if (m.legs.has(id)) { const l = edit(m, 'legs', id); l.n += n; l.cost += x.coins; } else put(m, 'legs', { id, accountId: x.accountId, stockId: x.stockId, teamId: x.teamId, side: 'long', n, locked: 0, cost: x.coins, seq: ++m.seq });
    s.longs += n;
  }
}

export function closeIpo(m) {
  return transact(m, () => {
    if (m.phase !== 'ipo') fail('phase', 'The IPO is already closed.');
    openStocks(m, [...m.stocks.keys()]);
    for (const t of m.teams.values()) rebase(m, t.id, t.members);
    m.phase = 'closed';
  });
}
export function openTrading(m) { return transact(m, () => { if (m.phase !== 'closed') fail('phase', 'Not ready to open.'); m.phase = 'live'; }); }

/** Put new players up for their own IPO, ending at closesAt. */
export function listStocks(m, stocks, closesAt) {
  return transact(m, () => { for (const s of stocks) addStock(m, { ...s, status: 'ipo', closesAt }); });
}
/** Open every later listing that is due; returns their ids. */
export function closeListings(m, now) {
  const due = [...m.stocks.values()].filter((s) => s.status === 'ipo' && s.closesAt && s.closesAt <= now).map((s) => s.id);
  if (m.phase !== 'live' || !due.length) return [];
  transact(m, () => {
    const moved = deliver(m, due, now); // team holders' coins from roster swaps join in at the same price
    openStocks(m, due);
    membersFor(m, moved);
    for (const id of due) { const t = m.teams.get(m.stocks.get(id).teamId); if (t?.basePrices && !t.members.includes(id) && t.members.length < 5) rebase(m, t.id, [...t.members, id]); } // fills an empty place
    for (const t of m.teams.values()) if (t.members.length && !t.basePrices && t.members.every((id) => m.stocks.get(id).status !== 'ipo')) rebase(m, t.id, t.members);
  });
  return due;
}
