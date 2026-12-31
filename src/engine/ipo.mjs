// The IPO: people pledge coins, and at the end everyone who picked a player pays the same price. Later listings too.
import { U, price } from './curve.mjs';
import { transact, edit, put, drop, addStock, OrderError } from './state.mjs';
import { accountValue } from './value.mjs';
import { rebase } from './basket.mjs';
import { season as S } from './params.mjs';

const HOUR = 36e5;
const fail = (code, msg, extra) => { throw new OrderError(code, msg, extra); };
const pledgeId = (p) => `${p.accountId}|${p.target}|${p.targetId}|${p.teamId || ''}`;

/** The coins a pledge puts on each player: [[stockId, coins]]. */
export function shares(m, p) {
  const ids = p.target === 'team' ? m.teams.get(p.targetId).members : [p.targetId];
  return ids.map((id, i) => [id, Math.floor(p.coins / ids.length) + (i < p.coins % ids.length ? 1 : 0)]);
}

/** Set (not add to) an account's pledge for a player or team. 0 removes it. */
export function setPledge(m, { accountId, target, id, coins }, now) {
  return transact(m, () => {
    const P = m.params, a = m.accounts.get(accountId) || fail('gone', 'No such account.');
    if (a.frozen) fail('frozen', 'This account is frozen.');
    if (!Number.isSafeInteger(coins) || coins < 0) fail('too_small', 'Enter an amount.');
    const team = target === 'team' && (m.teams.get(id) || fail('gone', 'No such team.'));
    const ids = team ? team.members : [id];
    const stocks = ids.map((s) => m.stocks.get(s) || fail('gone', 'No such player.'));
    if (!stocks.length) fail('gone', 'This team has no players listed yet.');
    if (stocks.some((s) => s.status !== 'ipo')) fail('phase', 'The IPO is over.');
    const main = m.phase === 'ipo', ends = main ? S.ipoEnd : Math.min(...stocks.map((s) => s.closesAt));
    if (now >= ends || (main && now < S.ipoStart)) fail('phase', now >= ends ? 'The IPO is over.' : 'The IPO has not started.');
    const key = pledgeId({ accountId, target, targetId: id }), was = m.pledges.get(key)?.coins || 0;
    if (coins < was && now > ends - (main ? P.ipoLockHours : P.listingLockHours) * HOUR) fail('phase', 'Pledges can only go up this close to the end.');
    if (coins - was > a.cash) fail('cash', 'Not enough coins.', { max: was + a.cash });
    edit(m, 'accounts', accountId).cash -= coins - was;
    if (coins) put(m, 'pledges', { id: key, accountId, target, targetId: id, teamId: team ? id : null, coins }); else drop(m, 'pledges', key);
    if (coins <= was) return;
    const cap = P.capValue * (main ? P.startCash * U : accountValue(m, accountId)), on = new Map();
    for (const p of m.pledges.values()) if (p.accountId === accountId) for (const [s, c] of shares(m, p)) on.set(s, (on.get(s) || 0) + c);
    for (const s of ids) if (on.get(s) > cap) fail('cap_value', `You can put at most ${P.capValue * 100}% of your coins on one player.`, { stockId: s });
  });
}

/** Turn the pledges on these players into shares at each player's opening price. */
function openStocks(m, ids) {
  const set = new Set(ids), parts = [];
  for (const p of [...m.pledges.values()]) {
    const split = shares(m, p);
    if (!split.some(([s]) => set.has(s))) continue;
    for (const [stockId, coins] of split) if (coins) parts.push({ accountId: p.accountId, stockId, teamId: p.teamId, coins });
    drop(m, 'pledges', p.id);
  }
  for (const x of parts) edit(m, 'stocks', x.stockId).R += x.coins;
  if (m.phase === 'ipo') {
    const total = parts.reduce((t, x) => t + x.coins, 0) / U;
    m.k = Math.max(total / ((m.params.targetOpen - m.params.floor) * ids.length), m.params.minDepth);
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
    for (const id of m.accounts.keys()) edit(m, 'accounts', id).founder = true;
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
    openStocks(m, due);
    for (const t of m.teams.values()) if (t.members.length && !t.basePrices && t.members.every((id) => m.stocks.get(id).status !== 'ipo')) rebase(m, t.id, t.members);
  });
  return due;
}
