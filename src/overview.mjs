// What the owner's page shows (worker/admin/). Read-only, and full of names, ids and balances: it is answered only behind the
// admin check in worker/index.js. Worked out from the market in memory; what needs the log is counted once and then kept.
import { U, priceOf } from './engine/curve.mjs';
import { accountLegs, accountPledges } from './engine/state.mjs';
import { sampleValues, positions } from './engine/value.mjs';
import { params as defaults } from './engine/params.mjs';
import { locks } from './engine/company.mjs';
import { RULES } from './service.mjs';
import { FIXED, datesOf, limitsOf } from './owner.mjs';

const HOUR = 36e5, DAY = 24 * HOUR, SLOT = 15 * 6e4, DAYS = 15, PART = 500, READ = 2000, MOST = 40_000, SPAN = 5000, FRESH = 5000, LATE = 5 * HOUR;
const coins = (x) => Math.round(x / 1e4) / 100;
const who = (m, id) => { const a = m.accounts.get(id); return { id, name: a?.name ?? 'someone', avatar: a?.avatar ?? null }; };
const text = (q, k) => (typeof q[k] === 'string' ? q[k].trim() : '');
const whole = (v, least, most, or) => { const n = Number(v); return Number.isInteger(n) ? Math.min(most, Math.max(least, n)) : or; };

// ---- counted from the log
/**
 * { upto, slots: { start: [orders, investments] }, by: { account: [orders, investments, last seen, { player: [buys, coins] }] } }, where slots are
 * quarters of an hour, so that any time zone can add up its own days. Kept in the store and only ever continued: each event is read once.
 * A rebuild forgets it, and with it what was voided.
 */
export function activity(s) {
  const now = s.now(), had = s.counted;
  if (had && had.voids === s.voids && now >= had.at && now - had.at < FRESH) return had.data;
  const kept = s.store.get('activity'), d = { upto: kept?.upto ?? 0, slots: kept?.slots ?? {}, by: {} }, was = d.upto;
  for (let i = 0; i < (kept?.parts ?? 0); i++) Object.assign(d.by, s.store.get(`activity:${i}`));
  const one = (id) => (Object.hasOwn(d.by, id) ? d.by[id] : (d.by[id] = [0, 0, 0, {}])), from = now - DAYS * DAY;
  for (let read = 0; read < MOST && d.upto < s.lastSeq;) {
    const rows = s.sql.exec("SELECT seq, at, type, by, CASE WHEN type IN ('order', 'pledged') THEN data END AS data, CASE WHEN type IN ('order', 'pledged') THEN out END AS out FROM events WHERE seq > ? ORDER BY seq LIMIT ?", d.upto, READ);
    if (!rows.length) break;
    read += rows.length; d.upto = rows.at(-1).seq;
    for (const e of rows) {
      if (s.voids.has(e.seq) || !e.by || !['joined', 'profile-changed', 'pledged', 'order', 'recap-shared'].includes(e.type)) continue; // the owner's own doings aren't the account's
      const a = one(e.by), kind = e.type === 'order' ? 0 : e.type === 'pledged' ? 1 : -1; a[2] = e.at;
      if (kind < 0 || !e.out) continue;
      a[kind]++;
      if (e.at > from) { const t = Math.floor(e.at / SLOT) * SLOT; (d.slots[t] ??= [0, 0])[kind]++; }
      const out = JSON.parse(e.out), bought = (stock, c) => { const b = Object.hasOwn(a[3], stock) ? a[3][stock] : (a[3][stock] = [0, 0]); b[0]++; b[1] = Math.round((b[1] + c / U) * 100) / 100; };
      if (kind) { const t = JSON.parse(e.data); if (t.target === 'stock' && out.paid > 0) bought(t.id, out.paid); } else for (const f of out.fills || []) if (f.side === 'buy' && !f.teamId) bought(f.stockId, f.coins);
    }
  }
  if (d.upto > was) {
    for (const t of Object.keys(d.slots)) if (t < from) delete d.slots[t];
    const all = Object.entries(d.by), parts = Math.ceil(all.length / PART);
    s.sql.transaction(() => { for (let i = 0; i < parts; i++) s.store.set(`activity:${i}`, Object.fromEntries(all.slice(i * PART, (i + 1) * PART))); s.store.set('activity', { upto: d.upto, slots: d.slots, parts }); });
  }
  s.counted = { at: now, voids: s.voids, data: d };
  return d;
}

/** Who holds most of each player: { player: account }. */
function largest(m) {
  const sum = new Map(), add = (stock, id, n) => { if (!sum.has(stock)) sum.set(stock, new Map()); const x = sum.get(stock); x.set(id, (x.get(id) || 0) + n); };
  for (const l of m.legs.values()) if (l.side === 'long') add(l.stockId, l.accountId, l.n);
  for (const p of m.pledges.values()) for (const [stock, c] of p.split) add(stock, p.accountId, c);
  return new Map([...sum].map(([stock, by]) => [stock, [...by].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] < a[0]) ? b : a))[0]]));
}
/** For each account, the other account that is now the largest holder of most of what it bought by name: { to, buys, of, coins, ofCoins, players }. A fact, not a verdict. */
function feeding(m, act) {
  const top = largest(m), out = new Map();
  for (const [id, [, , , buys]] of Object.entries(act.by)) {
    const to = new Map(); let of = 0, ofCoins = 0;
    for (const [stock, [n, c]] of Object.entries(buys)) {
      of += n; ofCoins += c; const t = top.get(stock); if (!t || t === id) continue;
      const x = to.get(t) || { to: t, buys: 0, coins: 0, players: [] }; x.buys += n; x.coins += c; x.players.push(stock); to.set(t, x);
    }
    const most = [...to.values()].sort((a, b) => b.buys - a.buys || b.coins - a.coins)[0];
    if (most && most.buys >= 3) out.set(id, { ...most, of, coins: Math.round(most.coins), ofCoins: Math.round(ofCoins) });
  }
  return out;
}
/** Enough of it to be worth a look. */
const striking = (f) => Boolean(f && f.buys >= 5 && f.buys / f.of >= 0.6 && f.coins >= 200);

/** An account's picks by worth: [{ target, id, side, value }]. */
function picks(m, id) {
  const by = new Map(), all = positions(m, id), add = (target, x, side, v) => { const k = `${target}:${x}:${side}`, p = by.get(k) || { target, id: x, side, value: 0 }; p.value += v; by.set(k, p); };
  for (const l of accountLegs(m, id)) { const p = all[l.stockId]; add(l.teamId ? 'team' : 'stock', l.teamId || l.stockId, l.side, l.side === 'short' ? l.locked - p.cover * (l.n / p.short) : p.longValue * (l.n / p.long)); }
  for (const p of accountPledges(m, id)) add(p.target, p.targetId, 'long', p.coins);
  return [...by.values()].map((p) => ({ ...p, value: coins(p.value) })).sort((a, b) => b.value - a.value);
}

// ---- what is waiting
/** A waiting change in parts; the key says what it is (swapKey and keyOf in service.mjs). */
function change(key) {
  const [kind, team, ...ids] = key.split('|');
  return { key, kind, team, out: kind === 'swap' || kind === 'leave' ? ids[0] : null, in: kind === 'swap' ? ids[1] : kind === 'join' ? ids[0] : null, players: ['follow', 'team'].includes(kind) ? ids : null };
}
function rosters(s) {
  const { m } = s, R = m.roster, hold = m.params.swapHoldHours * HOUR;
  return {
    paused: R.paused, readAt: s.readAt ?? null, unusable: s.warned || null, notListed: s.others || null,
    pending: Object.entries(R.pending).map(([key, at]) => ({ ...change(key), seen: at || null, starts: m.phase === 'live' && at ? at + hold : null, approved: R.allow.includes(key) })),
    swaps: [...m.swaps.values()].map((w) => ({ id: w.id, team: w.teamId, out: w.outId, in: w.inId, status: w.status, done: w.done, of: w.slices.length, ends: m.stocks.get(w.inId)?.closesAt ?? w.slices.at(-1), byHand: Boolean(w.byHand) })),
    listings: [...m.stocks.values()].filter((x) => x.status === 'ipo' && x.closesAt).map((x) => ({ id: x.id, closesAt: x.closesAt })),
  };
}
function schedule(s) {
  const { m } = s, now = s.now(), on = new Map(locks(m).map((x) => [x.id, x])), all = [...on.values(), ...Object.entries(m.matches).filter(([id]) => !on.has(id)).map(([id, x]) => ({ id, ...x, until: null }))];
  return all.map((x) => ({ ...x, planned: Object.hasOwn(m.matches, x.id), state: !on.has(x.id) ? 'off' : m.held?.[x.id] ? 'hand' : 'schedule', locked: on.has(x.id) && now >= x.at && now < x.until, started: m.matches[x.id]?.at ?? x.at })).sort((a, b) => a.started - b.started || (a.id < b.id ? -1 : 1));
}
function attention(s, feeders) {
  const { m } = s, now = s.now(), out = [], R = m.roster, waiting = Object.keys(R.pending).length, due = datesOf(s).find((d) => !d.past && d.at < now - 6e4);
  if (due) out.push({ kind: 'clock', name: due.name, at: due.at });
  for (const what of ['trading', 'investing']) if (m.halt?.[what]) out.push({ kind: 'halt', what });
  if (R.paused) out.push({ kind: 'paused', n: waiting }); else if (waiting && m.phase === 'live') out.push({ kind: 'waiting', n: waiting });
  if (s.warned) out.push({ kind: 'unusable', text: s.warned });
  if (s.others) out.push({ kind: 'not-listed', text: s.others });
  for (const x of schedule(s)) if (x.locked && x.planned && now > x.started + LATE) out.push({ kind: 'no-result', id: x.id, teams: x.teams, at: x.started });
  if (feeders) out.push({ kind: 'feeding', n: feeders });
  return out;
}

// ---- the log
const big = { 'players-listed': (d) => ({ count: d.teams.length }), 'matches-set': (d) => ({ count: Object.keys(d.matches).length }), 'roster-followed': (d) => ({ count: d.teams.length, teams: d.teams.slice(0, 8).map((t) => ({ team: t.team, players: t.players.map((p) => p.id) })) }), 'season-started': () => ({}), 'swap-started': ({ slices, ...d }) => d };
function row(s, e) {
  const { m } = s, o = e.out, ids = new Set([e.by]); if (/^account-/.test(e.type)) { ids.add(e.data.id); if (e.data.to) ids.add(e.data.to); }
  const fill = (f) => { const id = f.paidTo || f.accountId; if (m.accounts.has(id)) ids.add(id); return { who: m.accounts.has(id) ? id : null, stock: f.stockId, team: f.teamId, side: f.side, coins: coins(f.coins), reason: f.reason }; };
  const out = o && { paid: o.paid ? coins(o.paid) : undefined, fee: o.fee ? coins(o.fee) : undefined, fills: o.fills?.slice(0, 12).map(fill), coins: o.fills?.length ? coins(o.fills.reduce((t, f) => t + f.coins, 0)) : undefined, forced: o.forced?.slice(0, 12).map(fill), income: o.income?.length ? { people: new Set(o.income.map(([a]) => a)).size, coins: coins(o.income.reduce((t, x) => t + x[3], 0)) } : undefined };
  const data = (big[e.type] ?? ((d) => d))(e.data); ids.delete(null);
  return { seq: e.seq, at: e.at, type: e.type, by: e.by, data, out, voided: s.voids.has(e.seq), fixed: FIXED.has(e.type), people: Object.fromEntries([...ids].map((id) => [id, m.accounts.get(id)?.name ?? null])) };
}
/**
 * Newest first: { events, older }. `older` goes back in as `before`. type: one kind, or several with commas; person: an account, in whatever happened to it;
 * about: a player's or team's id. Those two can't be looked up, only searched for, so one page looks through at most SPAN events; it may be empty with more to come.
 */
function log(s, q) {
  const limit = whole(q.limit, 1, 200, 50), before = whole(q.before, 1, Number.MAX_SAFE_INTEGER, s.lastSeq + 1), types = text(q, 'type').split(',').filter(Boolean), where = ['seq < ?'], p = [before], person = text(q, 'person'), about = text(q, 'about'), looks = person || about || !types.length, from = looks ? Math.max(0, before - SPAN) : 0;
  if (looks) { where.push('seq >= ?'); p.push(from); }
  if (types.length) { where.push(`type IN (${types.map(() => '?').join()})`); p.push(...types); } else where.push("type NOT IN ('hour-passed', 'matches-set')");
  if (person) { const x = JSON.stringify(person); where.push('(by = ? OR instr(data, ?) > 0 OR instr(out, ?) > 0)'); p.push(person, x, x); }
  if (about) { const x = JSON.stringify(about); where.push("(instr(data, ?) > 0 OR instr(out, ?) > 0 OR (type LIKE 'roster-change%' AND instr(data, ?) > 0)) AND type NOT IN ('joined', 'profile-changed')"); p.push(x, x, x.slice(1, -1)); } // those two hold people's names, and someone may be called like a player
  const rows = s.sql.exec(`SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`, ...p, limit), older = rows.length === limit ? rows.at(-1).seq : from > 1 ? from : null;
  return { events: rows.map((r) => row(s, { ...r, data: JSON.parse(r.data), out: r.out ? JSON.parse(r.out) : null })), older };
}

// ---- pages
const PAGES = {
  overview(s) {
    const { m } = s, act = activity(s), all = [...m.accounts.values()], slots = {}, from = s.now() - DAYS * DAY, feeders = [...feeding(m, act).values()].filter(striking).length;
    for (const [t, [o, p]] of Object.entries(act.slots)) slots[t] = [0, o, p];
    for (const a of all) if (a.createdAt > from) { const t = Math.floor(a.createdAt / SLOT) * SLOT; (slots[t] ??= [0, 0, 0])[0]++; }
    const market = s.market();
    return { now: s.now(), phase: s.phase, people: all.length, invested: market.money, frozen: all.filter((a) => a.frozen).length, excluded: all.filter((a) => a.excluded).length, halt: m.halt ?? {}, next: datesOf(s).find((d) => !d.past) ?? null,
      slots, counting: s.lastSeq - act.upto > READ, events: s.lastSeq, readAt: s.readAt ?? null, rosters: { paused: m.roster.paused, waiting: Object.keys(m.roster.pending).length, running: [...m.swaps.values()].filter((w) => w.status === 'running').length }, attention: attention(s, feeders) };
  },
  /** q: q (name or id), show (frozen, excluded, feeding), sort, dir, offset, limit. */
  people(s, q) {
    const { m } = s, act = activity(s), feed = feeding(m, act), values = sampleValues(m), flat = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), want = flat(text(q, 'q'));
    const rows = [...m.accounts.values()].map((a) => { const x = act.by[a.id], f = feed.get(a.id); return { id: a.id, name: a.name, avatar: a.avatar ?? null, moved: Boolean(a.movedTo), joined: a.createdAt, last: x?.[2] || a.createdAt, value: coins(values.get(a.id)), cash: coins(a.cash), orders: x?.[0] ?? 0, investments: x?.[1] ?? 0, frozen: a.frozen, excluded: a.excluded, feeding: f ? { ...f, striking: striking(f) } : null }; });
    const show = { frozen: (r) => r.frozen, excluded: (r) => r.excluded, feeding: (r) => Boolean(r.feeding?.striking) }, found = rows.filter((r) => (!want || flat(r.name).includes(want) || r.id === want) && (show[q.show]?.(r) ?? true));
    const key = { name: (r) => flat(r.name), joined: (r) => r.joined, last: (r) => r.last, value: (r) => r.value, cash: (r) => r.cash, orders: (r) => r.orders + r.investments, feeding: (r) => (r.feeding ? r.feeding.buys / r.feeding.of : 0) }[q.sort] ?? ((r) => r.value), sign = q.dir === 'up' ? 1 : -1;
    found.sort((a, b) => { const [x, y] = [key(a), key(b)]; return (x < y ? -sign : x > y ? sign : 0) || (a.id < b.id ? -1 : 1); });
    const offset = whole(q.offset, 0, 1e9, 0), limit = whole(q.limit, 1, 100, 50);
    return { total: rows.length, found: found.length, offset, counts: Object.fromEntries(Object.entries(show).map(([k, f]) => [k, rows.filter(f).length])), people: found.slice(offset, offset + limit).map((r) => ({ ...r, feeding: r.feeding && { ...r.feeding, to: who(m, r.feeding.to) }, picks: picks(m, r.id).slice(0, 3) })) };
  },
  person(s, q) {
    const { m } = s, id = text(q, 'id'), me = s.me(id), a = m.accounts.get(id), act = activity(s), x = act.by[id], feed = feeding(m, act), f = feed.get(id);
    return { ...who(m, id), value: me.value, cash: me.cash, earned: me.earned, rank: me.rank, movedTo: a.movedTo ? who(m, a.movedTo) : null, login: a.login ?? null, frozen: a.frozen, excluded: a.excluded, joined: a.createdAt, last: x?.[2] || a.createdAt, orders: x?.[0] ?? 0, investments: x?.[1] ?? 0, positions: me.positions.map(({ players, ...p }) => p), pledges: me.pledges,
      feeding: f ? { ...f, to: who(m, f.to), striking: striking(f) } : null, fedBy: [...feed].filter(([, y]) => y.to === id).sort((p, r) => r[1].buys - p[1].buys).slice(0, 10).map(([from, y]) => ({ from: who(m, from), ...y, to: undefined, striking: striking(y) })) };
  },
  log, rosters,
  matches(s) {
    const played = s.store.events({ type: 'match-played', limit: 20 }).reverse();
    return { lockHours: s.m.params.lockHours, matches: schedule(s), played: played.map((e) => { const r = row(s, e); return { seq: r.seq, paidAt: r.at, voided: r.voided, ...r.data, income: r.out?.income ?? null }; }) };
  },
  season(s) { const P = s.m.params; return { now: s.now(), phase: s.phase, halt: s.m.halt ?? {}, dates: datesOf(s), rules: RULES.map((key) => { const [least, most, whole] = limitsOf(key); return { key, value: P[key], usual: defaults[key], least, most, whole: Boolean(whole) }; }) }; },
  /** Every player and team, with what the owner decided about them. */
  names(s) {
    const { m } = s, market = s.market(), held = new Map(market.stocks.map((x) => [x.id, x])), teams = new Map(market.teams.map((t) => [t.id, t])), gone = (x) => x ?? undefined;
    return { phase: s.phase, startCash: m.params.startCash,
      players: [...m.stocks.values()].map((x) => { const pub = held.get(x.id); return { id: x.id, name: pub.name, team: x.teamId, status: x.status, frozen: x.frozen, named: gone(x.named), price: x.status === 'live' ? Math.round(priceOf(m, x) * 100) / 100 : null, invested: x.status === 'live' ? coins(x.R) : pub.pledged, holders: pub.holders, closesAt: gone(x.closesAt) }; }),
      teams: [...m.teams.values()].map((t) => { const pub = teams.get(t.id); return { id: t.id, name: t.name, tag: t.tag ?? null, region: t.region, tier: t.tier, colours: t.colours, players: t.members, held: Boolean(t.held), own: t.own ?? [], level: pub.level, invested: coins(t.members.reduce((x, id) => x + (m.stocks.get(id).status === 'live' ? m.stocks.get(id).R : 0), 0)) + pub.pledged, holders: pub.holders }; }) };
  },
};
export const DESK = Object.keys(PAGES);
export const desk = (s, what, q = {}) => PAGES[what](s, q);
