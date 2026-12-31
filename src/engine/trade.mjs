// Orders on one player: buy, sell, short, cover, their limits, and the forced closing of shorts.
import { expm1 } from './math.mjs';
import { U, price, buyQuote, sellQuote, coverCost, coinsToMove, sharesFor } from './curve.mjs';
import { transact, edit, put, drop, accountLegs, stockLegs, OrderError } from './state.mjs';
import { positions, accountValue } from './value.mjs';

const DAY = 864e5;
const fail = (code, msg, extra) => { throw new OrderError(code, msg, extra); };
const at = (m, s) => price(s.R, m.k, m.params.floor);

/** Carry out an order: { fills, forced, fee, expect }. Throws OrderError, changing nothing, if any part can't happen. */
export function trade(m, order, now) {
  return transact(m, () => {
    if (m.phase !== 'live') fail('phase', 'Trading is not open.');
    const a = m.accounts.get(order.accountId);
    if (!a) fail('gone', 'No such account.');
    if (a.frozen) fail('frozen', 'This account is frozen.');
    if (order.target === 'team') return tradeTeam(m, order, now);
    const r = tradeStock(m, { ...order, stockId: order.id, teamId: null }, now);
    return { fills: [r.fill], forced: r.forced, fee: r.fill.fee, expect: [r.out] };
  }).result;
}

const UNDO = Symbol('undo');
/** What the order would do now, without doing it. */
export function quote(m, order, now) {
  let r;
  try { transact(m, () => { r = trade(m, order, now); throw UNDO; }); } catch (e) { if (e !== UNDO) throw e; }
  return r;
}

/** Split a team order into one order per player. All of them happen or none does. */
export function tradeTeam(m, order, now) {
  const team = m.teams.get(order.id) || fail('gone', 'No such team.');
  const opening = order.side === 'buy' || order.side === 'short';
  const side = order.side === 'cover' || order.side === 'short' ? 'short' : 'long';
  const ids = opening ? team.members : [...new Set(accountLegs(m, order.accountId).filter((l) => l.teamId === team.id && l.side === side).map((l) => l.stockId))];
  if (!ids.length) fail('gone', opening ? 'This team has no players listed.' : 'You have no such position in this team.');
  if (opening && !(Number.isSafeInteger(order.coins) && order.coins > 0)) fail('too_small', 'Enter an amount.');
  const out = { fills: [], forced: [], fee: 0, expect: [] };
  ids.forEach((stockId, i) => {
    const coins = opening ? Math.floor(order.coins / ids.length) + (i < order.coins % ids.length ? 1 : 0) : undefined;
    try {
      const r = tradeStock(m, { ...order, stockId, teamId: team.id, coins, expect: order.expect ? [order.expect[i]] : undefined }, now);
      out.fills.push(r.fill); out.forced.push(...r.forced); out.fee += r.fill.fee; out.expect.push(r.out);
    } catch (e) {
      if (e instanceof OrderError) { e.stockId = stockId; if (opening && e.max != null) e.max *= ids.length; }
      throw e;
    }
  });
  return out;
}

export function tradeStock(m, o, now) {
  const s = m.stocks.get(o.stockId);
  if (!s) fail('gone', 'No such player.');
  if (s.status === 'ipo') fail('phase', 'This player is still in their IPO.');
  if (s.frozen) fail('frozen', 'Trading in this player is paused.');
  if (o.system) return { ...{ short: openShort }[o.side](m, o, now), forced: settle(m, o.stockId) };
  const r = { buy: openLong, sell: closeLong, short: openShort, cover: closeShort }[o.side]?.(m, o, now) ?? fail('too_small', 'Unknown order.');
  if (o.expect && r.out < o.expect[0] * (1 - m.params.slippage)) fail('slippage', 'The price moved. Check the new one and try again.');
  r.forced = settle(m, o.stockId, now);
  return r;
}

const longId = (o) => `${o.accountId}|${o.stockId}|${o.teamId || ''}`;
const mine = (m, o, side) => accountLegs(m, o.accountId).filter((l) => l.stockId === o.stockId && l.teamId === o.teamId && l.side === side).sort((a, b) => a.seq - b.seq);
const fillOf = (m, o, before, side, n, coins, fee, reason = 'order') => ({ accountId: o.accountId, stockId: o.stockId, teamId: o.teamId, side, n, coins, fee, priceBefore: before, priceAfter: at(m, m.stocks.get(o.stockId)), reason });

function checkCoins(m, o) {
  if (!(Number.isSafeInteger(o.coins) && o.coins > 0)) fail('too_small', 'Enter an amount.');
  if (o.coins < m.params.minOrder * U && !o.system) fail('too_small', `The smallest order is ${m.params.minOrder} coin per player.`);
  if (o.coins > m.accounts.get(o.accountId).cash) fail('cash', 'Not enough coins.', { max: m.accounts.get(o.accountId).cash });
  if (mine(m, o, o.side === 'buy' ? 'short' : 'long').length) fail('opposite_side', o.side === 'buy' ? 'You are shorting this. Close your short first.' : 'You own this. Sell it first.');
}
function checkFraction(m, o, side) {
  const legs = mine(m, o, side);
  if (!legs.length) fail('gone', 'This position is already closed.');
  if (!(o.fraction > 0 && o.fraction <= 1)) fail('too_small', 'Choose how much to close.');
  return legs;
}
/** The daily allowance of accounts that joined after the IPO, in their first week. */
export function useAllowance(m, o, now) {
  const a = m.accounts.get(o.accountId), P = m.params;
  if (a.founder || now - a.createdAt >= P.newAccountDays * DAY) return;
  const day = Math.floor(now / DAY), per = a.dayUse?.day === day ? a.dayUse.per : {};
  const used = per[o.stockId] || 0, max = P.newAccountDaily * U;
  if (used + o.coins > max) fail('new_account', `New accounts can put ${P.newAccountDaily} coins a day into one player for their first week.`, { max: max - used });
  edit(m, 'accounts', o.accountId).dayUse = { day, per: { ...per, [o.stockId]: used + o.coins } };
}
function checkCaps(m, o, side) {
  const P = m.params, p = positions(m, o.accountId)[o.stockId], s = m.stocks.get(o.stockId);
  const size = side === 'long' ? p.longValue : p.locked;
  if (size <= P.alwaysAllowed * U) return;
  if (size > P.capValue * accountValue(m, o.accountId)) fail('cap_value', `One player can be at most ${P.capValue * 100}% of your account.`);
  if (side === 'long' && p.long > P.capShares * s.longs) fail('cap_shares', `One account can hold at most ${P.capShares * 100}% of a player's shares.`);
}

function openLong(m, o, now) {
  checkCoins(m, o);
  const P = m.params, s0 = m.stocks.get(o.stockId), before = at(m, s0);
  const fee = Math.ceil(o.coins * P.fee), net = o.coins - fee, room = coinsToMove(s0.R, m.k, P.floor, P.maxMove);
  if (net > room) fail('move_limit', 'Too big for one order. Split it up.', { max: Math.floor(room / (1 - P.fee)) });
  const q = buyQuote(s0.R, m.k, P.floor, net);
  if (net <= 0 || q.n <= 0) fail('too_small', 'That buys nothing.');
  useAllowance(m, o, now);
  const a = edit(m, 'accounts', o.accountId), s = edit(m, 'stocks', o.stockId);
  a.cash -= o.coins; m.reserve += fee; s.R = q.R; s.longs += q.n;
  if (m.legs.has(longId(o))) { const l = edit(m, 'legs', longId(o)); l.n += q.n; l.cost += o.coins; } else put(m, 'legs', { id: longId(o), accountId: o.accountId, stockId: o.stockId, teamId: o.teamId, side: 'long', n: q.n, locked: 0, cost: o.coins, seq: ++m.seq });
  checkCaps(m, o, 'long');
  return { fill: fillOf(m, o, before, 'buy', q.n, o.coins, fee), out: q.n };
}

function closeLong(m, o) {
  const [leg] = checkFraction(m, o, 'long');
  const P = m.params, s0 = m.stocks.get(o.stockId), before = at(m, s0), n = o.fraction === 1 ? leg.n : Math.floor(leg.n * o.fraction);
  const q = sellQuote(s0.R, m.k, P.floor, n), room = coinsToMove(s0.R, m.k, P.floor, P.maxMove);
  if (n <= 0 || (q.coins <= 0 && o.fraction < 1)) fail('too_small', 'That sells nothing.');
  if (o.fraction < 1 && q.coins < P.minOrder * U) fail('too_small', `The smallest sale is ${P.minOrder} coin per player, or all of it.`);
  if (q.coins > room) fail('move_limit', 'Too big for one order. Split it up.', { max: Math.floor((1e4 * sharesFor(s0.R, m.k, P.floor, room)) / leg.n) / 1e4 });
  const fee = Math.ceil(q.coins * P.fee), a = edit(m, 'accounts', o.accountId), s = edit(m, 'stocks', o.stockId);
  a.cash += q.coins - fee; m.reserve += fee; s.R = q.R;
  reduceLong(m, leg.id, n);
  return { fill: fillOf(m, o, before, 'sell', n, q.coins, fee), out: q.coins };
}
/** Take n shares out of a long leg (the coins are the caller's business). */
export function reduceLong(m, legId, n) {
  const l = edit(m, 'legs', legId);
  edit(m, 'stocks', l.stockId).longs -= n;
  if (l.n === n) drop(m, 'legs', legId); else { l.cost -= Math.floor((l.cost * n) / l.n); l.n -= n; }
}

/** o.coins of the user's cash cover the fee and match the sale's proceeds; both stay locked in the leg. */
function openShort(m, o, now) {
  checkCoins(m, o);
  const P = m.params, F = P.floor, s0 = m.stocks.get(o.stockId), before = at(m, s0);
  const want = Math.floor(o.coins / (1 + P.fee)), room = coinsToMove(s0.R, m.k, F, P.maxMove);
  if (want > room) fail('move_limit', 'Too big for one order. Split it up.', { max: Math.floor(room * (1 + P.fee)) });
  const n = want < s0.R ? sharesFor(s0.R, m.k, F, want) : Infinity;
  if (n <= 0) fail('too_small', 'That shorts nothing.');
  if (mine(m, o, 'short').length >= P.maxShortLegs) fail('short_limit', `You already have ${P.maxShortLegs} open shorts here. Close some first.`);
  if (s0.shorts + n > Math.min(P.shortLimit * s0.longs, P.shortDepth * m.k * U)) fail('short_limit', 'Too many people are already shorting this player.');
  if (!o.system) useAllowance(m, o, now);
  const q = sellQuote(s0.R, m.k, F, n), fee = o.system ? 0 : Math.ceil(q.coins * P.fee);
  if (q.coins <= 0) fail('too_small', 'That shorts nothing.');
  const a = edit(m, 'accounts', o.accountId), s = edit(m, 'stocks', o.stockId);
  a.cash -= q.coins + fee; m.reserve += fee; s.R = q.R; s.shorts += n;
  const id = `s${++m.seq}`;
  put(m, 'legs', { id, accountId: o.accountId, stockId: o.stockId, teamId: o.teamId, side: 'short', n, locked: 2 * q.coins, cost: q.coins + fee, seq: m.seq });
  if (!o.system) checkCaps(m, o, 'short');
  return { fill: fillOf(m, o, before, 'short', n, q.coins, fee), out: q.coins };
}

function closeShort(m, o) {
  const legs = checkFraction(m, o, 'short'), P = m.params, before = at(m, m.stocks.get(o.stockId));
  let n = 0, coins = 0, fee = 0, back = 0;
  for (const { id } of legs) {
    const l = edit(m, 'legs', id), s = edit(m, 'stocks', o.stockId), part = o.fraction === 1 ? l.n : Math.floor(l.n * o.fraction);
    if (part <= 0) continue;
    const cost = coverCost(s.R, m.k, P.floor, part), f = Math.ceil(cost * P.fee), locked = part === l.n ? l.locked : Math.floor((l.locked * part) / l.n);
    s.R += cost; s.shorts -= part; m.reserve += f;
    edit(m, 'accounts', o.accountId).cash += locked - cost - f;
    if (part === l.n) drop(m, 'legs', id); else { l.cost -= Math.floor((l.cost * part) / l.n); l.n -= part; l.locked -= locked; }
    n += part; coins += cost; fee += f; back += locked - cost - f;
  }
  if (o.fraction < 1 && coins < P.minOrder * U) fail('too_small', `The smallest amount to close is ${P.minOrder} coin per player, or all of it.`);
  if (!n) fail('too_small', 'That closes nothing.');
  const after = at(m, m.stocks.get(o.stockId));
  if (after > before * (1 + P.maxMove)) fail('move_limit', 'Too big for one order. Split it up.');
  if (m.accounts.get(o.accountId).cash < 0) fail('cash', 'Not enough coins to close this short.');
  return { fill: { ...fillOf(m, o, before, 'cover', n, coins, fee), back }, out: back };
}

/** Close one short at the system's hand: no fee; a loss past its locked coins falls on the reserve, then on new coins. */
export function forceCover(m, legId, reason) {
  const l = m.legs.get(legId), before = at(m, m.stocks.get(l.stockId)), s = edit(m, 'stocks', l.stockId);
  const cost = coverCost(s.R, m.k, m.params.floor, l.n), left = l.locked - cost;
  s.R += cost; s.shorts -= l.n;
  if (left >= 0) edit(m, 'accounts', l.accountId).cash += left;
  else { const paid = Math.min(-left, m.reserve); m.reserve -= paid; m.minted += -left - paid; }
  drop(m, 'legs', legId);
  return { ...fillOf(m, l, before, 'cover', l.n, cost, 0, reason), back: Math.max(0, left) };
}

/** After a price or share change: close shorts that ran out of collateral or whose borrowed shares are gone. */
export function settle(m, stockId) {
  const P = m.params, forced = [];
  for (;;) {
    const s = m.stocks.get(stockId);
    if (!s.shorts) return forced;
    const legs = stockLegs(m, stockId).filter((l) => l.side === 'short');
    const cover = (l) => l.locked / coverCost(s.R, m.k, P.floor, l.n);
    const worst = legs.reduce((a, b) => (cover(b) < cover(a) ? b : a));
    if (cover(worst) < P.maintenance) { forced.push(forceCover(m, worst.id, 'liquidated')); continue; }
    if (s.shorts > P.recallLimit * s.longs) { forced.push(forceCover(m, legs.reduce((a, b) => (b.seq > a.seq ? b : a)).id, 'recalled')); continue; }
    return forced;
  }
}

/** The price at which a short is closed. */
export const liquidationPrice = (m, l) => l.locked / U / (m.params.maintenance * m.k * expm1(l.n / U / m.k));
