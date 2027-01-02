// The market's state, and changes to it that happen completely or not at all. Pure data, no I/O.
import { params as defaults } from './params.mjs';
import { U } from './curve.mjs';

export const TABLES = ['stocks', 'teams', 'accounts', 'legs', 'pledges', 'swaps'];
const SCALARS = ['season', 'phase', 'k', 'reserve', 'minted', 'seq', 'params', 'closes', 'roster', 'matches', 'weeks', 'halt', 'held']; // the last two only while in use (owner.mjs)

export class OrderError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

export function newMarket({ season, params = {} } = {}) {
  const m = { season, phase: 'ipo', k: 0, reserve: 0, minted: 0, seq: 0, params: { ...defaults, ...params }, closes: {}, matches: {}, weeks: 0, halt: undefined, held: undefined, roster: { pending: {}, started: {}, allow: [], paused: false, same: {} }, tx: null };
  for (const t of TABLES) m[t] = new Map();
  m.legsOf = new Map(); // account id -> Set of leg ids
  m.legsIn = new Map(); // stock id -> Set of leg ids
  m.pledgesOf = new Map(); // account id -> Set of pledge ids
  return m;
}
export const scalars = (m) => Object.fromEntries(SCALARS.map((k) => [k, m[k]]));

const link = (m, leg) => { for (const [idx, key] of [[m.legsOf, leg.accountId], [m.legsIn, leg.stockId]]) { if (!idx.has(key)) idx.set(key, new Set()); idx.get(key).add(leg.id); } };
const unlink = (m, leg) => { for (const [idx, key] of [[m.legsOf, leg.accountId], [m.legsIn, leg.stockId]]) { const s = idx.get(key); s?.delete(leg.id); if (s && !s.size) idx.delete(key); } };
const linkPledge = (m, p) => { if (!m.pledgesOf.has(p.accountId)) m.pledgesOf.set(p.accountId, new Set()); m.pledgesOf.get(p.accountId).add(p.id); };
const unlinkPledge = (m, p) => { const s = m.pledgesOf.get(p.accountId); s?.delete(p.id); if (s && !s.size) m.pledgesOf.delete(p.accountId); };

/** Run fn; if it throws, everything it changed is put back. Inside another transact it joins that one. */
export function transact(m, fn) {
  if (m.tx) return { result: fn(), changes: null };
  const tx = (m.tx = { was: Object.fromEntries(TABLES.map((t) => [t, new Map()])), scalars: scalars(m) });
  try {
    const result = fn();
    const changes = Object.fromEntries(TABLES.map((t) => [t, new Map([...tx.was[t].keys()].map((id) => [id, m[t].get(id) ?? null]))]));
    changes.held = new Set(['legs', 'pledges'].flatMap((t) => [...tx.was[t]].map(([id, was]) => (was ?? m[t].get(id))?.accountId))); // whose positions changed
    changes.held.delete(undefined);
    return { result, changes };
  } catch (e) {
    for (const id of tx.was.legs.keys()) { const now = m.legs.get(id); if (now) unlink(m, now); }
    for (const [id, was] of tx.was.pledges) { const now = m.pledges.get(id); if (now && !was) unlinkPledge(m, now); else if (was && !now) linkPledge(m, was); }
    for (const t of TABLES) for (const [id, was] of tx.was[t]) { if (was === undefined) m[t].delete(id); else m[t].set(id, was); }
    for (const was of tx.was.legs.values()) if (was) link(m, was);
    Object.assign(m, tx.scalars);
    throw e;
  } finally { m.tx = null; }
}
function note(m, table, id) {
  if (!m.tx) throw new Error('change outside transact');
  const was = m.tx.was[table];
  if (!was.has(id)) { const cur = m[table].get(id); was.set(id, cur === undefined ? undefined : structuredClone(cur)); }
}
/** The record, ready to be changed in place. */
export function edit(m, table, id) { note(m, table, id); return m[table].get(id); }
export function put(m, table, rec) {
  note(m, table, rec.id);
  if (table === 'legs' && !m.legs.has(rec.id)) link(m, rec);
  if (table === 'pledges') linkPledge(m, rec);
  m[table].set(rec.id, rec);
  return rec;
}
export function drop(m, table, id) {
  note(m, table, id);
  if (table === 'legs' && m.legs.has(id)) unlink(m, m.legs.get(id));
  if (table === 'pledges' && m.pledges.has(id)) unlinkPledge(m, m.pledges.get(id));
  m[table].delete(id);
}
/** Rebuild the indexes (after loading from storage). */
export function reindex(m) { m.legsOf.clear(); m.legsIn.clear(); m.pledgesOf.clear(); for (const l of m.legs.values()) link(m, l); for (const p of m.pledges.values()) linkPledge(m, p); return m; }

export const addStock = (m, s) => put(m, 'stocks', { teamId: null, label: null, status: 'ipo', frozen: false, R: 0, longs: 0, shorts: 0, openPrice: 0, closesAt: null, ...s });
export const addTeam = (m, t) => put(m, 'teams', { region: null, tier: 'vct', colours: null, level: 100, basePrices: null, ...t });
/** The account a login opens: its own, the one it was moved to, or null once its account was moved to another login. A login nobody has seen opens itself. */
export function accountOf(m, login) {
  const own = m.accounts.get(login); if (!own) return login;
  const id = own.movedTo ?? login; return (m.accounts.get(id).login ?? id) === login ? id : null;
}
export const addAccount = (m, a) => put(m, 'accounts', { cash: m.params.startCash * U, frozen: false, excluded: false, ...a });

// always oldest first, whatever order storage returned them in: rounding depends on it, and a replay must agree
const bySeq = (a, b) => a.seq - b.seq;
export const accountLegs = (m, id) => [...(m.legsOf.get(id) || [])].map((l) => m.legs.get(l)).sort(bySeq);
export const stockLegs = (m, id) => [...(m.legsIn.get(id) || [])].map((l) => m.legs.get(l)).sort(bySeq);
export const accountPledges = (m, id) => [...(m.pledgesOf.get(id) || [])].map((p) => m.pledges.get(p));

export function totalCoins(m) {
  let t = m.reserve;
  for (const a of m.accounts.values()) t += a.cash;
  for (const s of m.stocks.values()) t += s.R;
  for (const l of m.legs.values()) t += l.locked;
  for (const p of m.pledges.values()) t += p.coins;
  for (const w of m.swaps.values()) for (const c of Object.values(w.proceeds || {})) t += c;
  return t;
}

/** Throws unless every coin and share is accounted for. */
export function checkInvariants(m) {
  const want = m.accounts.size * m.params.startCash * U + m.minted, have = totalCoins(m);
  if (want !== have) throw new Error(`coins: have ${have}, should be ${want}`);
  const sum = { long: new Map(), short: new Map() };
  for (const l of m.legs.values()) {
    if (!(Number.isSafeInteger(l.n) && l.n > 0 && Number.isSafeInteger(l.locked) && l.locked >= 0)) throw new Error(`leg ${l.id}: ${l.n} shares, ${l.locked} locked`);
    sum[l.side].set(l.stockId, (sum[l.side].get(l.stockId) || 0) + l.n);
  }
  for (const s of m.stocks.values()) {
    if (!(Number.isSafeInteger(s.R) && s.R >= 0)) throw new Error(`pool of ${s.id}: ${s.R}`);
    if ((sum.long.get(s.id) || 0) !== s.longs) throw new Error(`longs of ${s.id}`);
    if ((sum.short.get(s.id) || 0) !== s.shorts) throw new Error(`shorts of ${s.id}`);
  }
  for (const a of m.accounts.values()) if (!(Number.isSafeInteger(a.cash) && a.cash >= 0)) throw new Error(`cash of ${a.id}: ${a.cash}`);
}
