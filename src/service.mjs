// The running market: event log + engine + clock. Every change is an event (src/engine/events.mjs); everything the API answers
// is worked out from them and given in whole coins and plain shares.
import { walletLines } from './wallet.mjs';
import { soldFor } from '../site/lib.js';
import { U, lineOf, priceOf, sellQuote, coverCost } from './engine/curve.mjs';
import { accountLegs, accountPledges, stockLegs, scalars, accountOf, TABLES, OrderError } from './engine/state.mjs';
import { quote, liquidationPrice, shortCloses } from './engine/trade.mjs';
import { pledgeId, astray } from './engine/ipo.mjs';
import { indexLevel } from './engine/basket.mjs';
import { apply, replay } from './engine/events.mjs';
import { accountValue, sampleValues, marksOf, board, positions as valuePositions } from './engine/value.mjs';
import { season as S, params as defaults, dateOf } from './engine/params.mjs';
import { Store, dump } from './store.mjs';
import { diffRosters, observe, pickSlices, dueSwaps } from './engine/swap.mjs';
import { before, headlines } from './news.mjs';
import { marks, resultOf, fillTeams } from './form.mjs';
import { act, noteOf, FIXED, checkDate, checkRule } from './owner.mjs';
import { keepHeld, without } from './engine/owner.mjs';
import { locks, levels } from './engine/company.mjs';
import { desk } from './overview.mjs';
import { validateLaunch, oddities, okId, withoutOddQualifiers, okColours, okTag } from './rosters.mjs';

const HOUR = 36e5, DAY = 864e5, WEEK = 7 * DAY, KEEP_TRADES = 1000, KEEP_SAMPLES = 120 * HOUR, FORMAT = 11, TOP = 100;
const coins = (x) => Math.round(x / 1e4) / 100; // millionths to coins with cents
const bad = (msg) => { throw new OrderError('bad_request', msg); };
/** The whole state as text, for comparing two markets. */
/** An object's fields in one order: a setting that was dropped or added since comes back in another place from the log, and means the same. */
const ordered = (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
const picture = (m) => JSON.stringify([scalars(m), ...TABLES.map((t) => [...m[t]].sort((a, b) => (a[0] < b[0] ? -1 : 1)))], ordered);
/** What an event's outcome keeps in the log. */
const PART = 25; // lines in one stored piece of a wallet's history
const outOf = (r) => (r.copied ? { copied: r.copied, fills: r.fills, ...(r.forced.length ? { forced: r.forced } : {}) } : r.paid ? { paid: r.paid } : r.fills.length || r.forced.length ? { fills: r.fills, ...(r.forced.length ? { forced: r.forced } : {}), ...(r.fee ? { fee: r.fee } : {}), ...(r.expect ? { expect: r.expect } : {}), ...(r.income?.length ? { income: r.income } : {}) } : null);
export const RULES = ['fee', 'maxMove', 'slippage', 'maintenance', 'shortLimit', 'shortDepth', 'maxShortLegs', 'minOrder', 'recallLimit', 'capShares', 'alwaysAllowed', 'listingHours', 'listingLockHours', 'swapHoldHours', 'swapMaxTeams', 'swapMaxQualifiers', 'pot', 'potWin', 'weightStar', 'weightQuiet', 'weightFlop', 'weightDisaster', 'payStarWon', 'payStarLost', 'payQuietWon', 'payQuietLost', 'payFlopWon', 'payFlopLost', 'payDisasterWon', 'payDisasterLost', 'salary', 'lockHours', 'leastDepth', 'coinsPerDepth'];

/** A change to a whole team, named with its exact players: another line-up is another change, to be waited for and approved anew. */
const swapKey = (team, out, into) => (out && into ? ['swap', team, out, into] : out ? ['leave', team, out] : ['join', team, into]).join('|');
const keyOf = (kind, t) => [kind, t.team, ...t.players.map((p) => p.id).sort()].join('|');

/** A score, for everyone to see: gain as a fraction, to 0.1%. */
const score = (value, from) => Math.round((value / from - 1) * 1000) / 1000 || 0;
const NEW_RANKS = new Set(['hour-passed', 'checkpoint-closed', 'checkpoint-moved', 'account-excluded', 'ipo-closed', 'trading-opened', 'season-ended', 'salary-paid']); // nothing else moves the scores and ranks
/** Different spellings of one name: capitals, spaces, or what the wiki adds in brackets to tell two people apart. */
const plain = (s) => String(s).toLowerCase().replace(/\s*\([^)]*\)$/, '').replace(/[\s_.-]+/g, '');
const alike = (a, b) => [a.id, a.name].map(plain).some((x) => x && [b.id, b.name].map(plain).includes(x));
export class Service {
  constructor({ sql, now = Date.now, send = () => {}, alert = () => {}, news = () => {} }) {
    Object.assign(this, { now, send, alert, news, sql, store: new Store(sql), dirty: new Set() });
    this.reload();
  }
  reload() {
    this.m = this.store.load(); this.lastSeq = this.store.seq;
    this.flows = null; // read from the log when needed
    this.cash = new Map([...this.m.accounts].map(([id, a]) => [id, a.cash]));
    this.voids = new Set(this.store.get('voids') || []); this.aliases = this.store.get('aliases') || {};
    this.#derived();
    if (this.lastSeq ? this.store.get('format') !== FORMAT : this.store.events({ limit: 1 }).length) this.#rebuild(); // written by older code, or a restored log
    else if (this.lastSeq) for (const e of this.store.allEvents(this.lastSeq)) { const r = apply(this.m, e); this.store.touch(r.changes); this.#wallets(this.m, e, r.changes); this.#traded(e); this.lastSeq = e.seq; } // what happened since the last batch
    if (!this.lastSeq) this.store.set('format', FORMAT);
  }
  #derived() {
    this.trades = this.store.get('trades') ?? null; this.history = null; // read when first needed
    this.closed = this.store.get('closed') || []; // finished checkpoints: [{ id, name, rows }]
    this.lastHour = this.store.get('lastHour') || 0;
    this.memo = new Map();
  }
  /** The latest trades, oldest first. */
  get log() { return (this.trades ??= this.store.events({ limit: KEEP_TRADES }).flatMap((e) => this.#tradesOf(e))); }
  #memo(key, ms, make) { const t = this.now(), hit = this.memo.get(key); if (hit && t - hit.t < ms && t >= hit.t) return hit.v; const v = make(); this.memo.set(key, { t, v }); return v; }
  #tradesOf(e) { return this.voids.has(e.seq) ? [] : [...(e.out?.fills || []), ...(e.out?.forced || [])].map((f) => ({ at: e.at, ...f })); }

  /** Make something happen: apply the event and store it with its effects. If storing fails, it did not happen. */
  #emit(type, data = {}, by = null, live = undefined) {
    if (!this.lastSeq && type !== 'season-started') this.#emit('season-started', { season: S.id, params: defaults });
    const e = { seq: this.lastSeq + 1, at: this.now(), type, by, data }, was = before(this.m, e), r = apply(this.m, e, live);
    e.out = outOf(r);
    try { this.store.save(this.m, r.changes, e, () => { this.#project(this.m, e); this.#wallets(this.m, e, r.changes); this.#traded(e); }, () => this.store.set('trades', this.log)); } catch (err) { this.reload(); throw err; }
    this.lastSeq = e.seq;
    if (this.phase !== 'soon') { const lines = headlines(this.m, e, was); if (lines.length) this.news(lines); }
    for (const id of r.changes.stocks.keys()) this.dirty.add(id);
    if (type.startsWith('match')) this.moved = true;
    const ranks = !NEW_RANKS.has(type) && this.memo.get('live'); this.memo.clear(); if (ranks) this.memo.set('live', ranks);
    return e;
  }
  #traded(e) { if (!this.trades) return; this.trades.push(...this.#tradesOf(e)); if (this.trades.length > KEEP_TRADES * 1.5) this.trades = this.trades.slice(-KEEP_TRADES); }
  /** The charts and boards that follow from an event. */
  #project(m, e) {
    if (this.flows) this.#flow(this.flows, e);
    if (e.type === 'trading-opened') { this.store.set(`baseline:${S.checkpoints[0].id}`, marksOf(m)); this.#mark(m, e); }
    if (e.type === 'hour-passed') {
      const { at } = e.data;
      this.store.addHour(at, { prices: Object.fromEntries([...m.stocks.values()].filter((s) => s.status === 'live').map((s) => [s.id, priceOf(m, s)])), teams: Object.fromEntries([...m.teams.keys()].map((t) => [t, indexLevel(m, t)])) });
      if (!this.sampled || this.sampled(at)) this.store.addSample(at, sampleValues(m));
      this.store.dropSamples(at - KEEP_SAMPLES);
      if (!this.sampled) this.store.set('lastHour', at);
      this.lastHour = at; this.history = null;
    }
    if (e.type === 'checkpoint-closed') {
      const P = m.params, i = S.checkpoints.findIndex((c) => c.id === e.data.id), next = S.checkpoints[i + 1], inWindow = this.store.samples(e.data.closesAt - P.scoreHours * HOUR, e.data.closesAt), samples = inWindow.length ? inWindow : [sampleValues(m)];
      const exclude = this.#excluded(m), since = this.#since(m, this.store.get(`baseline:${e.data.id}`)), ranks = board(samples, { exclude, ...since }), done = { id: e.data.id, name: S.checkpoints[i].name, closedAt: e.data.closesAt, rows: this.#rows(ranks, m) };
      done.results = this.#recaps(m, e.data.id, since, ranks);
      if (!next) done.season = this.#rows(board(samples, { exclude, ...this.#since(m) }), m);
      this.closed = [...this.closed, done]; this.store.set('closed', this.closed);
      if (next) this.store.set(`baseline:${next.id}`, marksOf(m));
      this.#mark(m, e);
    }
  }
  /** What gains are counted from, for board(): what everyone had then (or started with), and the salary since. */
  #since(m, base = []) { const was = new Map((base || []).map(([id, , salary]) => [id, salary || 0])); return { baseline: new Map(base || []), start: m.params.startCash * U, given: (id) => (m.accounts.get(id)?.salary || 0) - (was.get(id) || 0) }; }
  /** Write down what an event did to people's coins. */
  #wallets(m, e, changes) {
    for (const id of changes.accounts.keys()) {
      const left = m.accounts.get(id)?.cash ?? 0, c = left - (this.cash.get(id) ?? 0); if (!c) continue;
      this.cash.set(id, left);
      let w = this.store.wallet(id);
      for (const line of walletLines(e, id, c, left)) {
        if (!w || w.lines.length >= PART) { if (w) this.store.sealWallet(id, w); w = { part: w ? w.part + 1 : 0, lines: [] }; }
        w.lines.push(line);
      }
      if (w) this.store.setWallet(id, w);
    }
  }
  /** A checkpoint begins: remember what everyone's positions are worth, and every price. */
  #mark(m, e) {
    const held = new Map(); for (const id of m.accounts.keys()) { const h = this.#held(m, id); if (Object.keys(h).length) held.set(id, h); }
    this.store.setStarts(held);
    this.store.set('since', { seq: e.seq, prices: Object.fromEntries([...m.stocks.values()].filter((s) => s.status === 'live').map((s) => [s.id, priceOf(m, s)])) });
    this.flows = new Map();
  }
  /** Coins each account got out of (or put into) each pick, and its number of orders, added up event by event. */
  #flow(flows, e) {
    if (!e.out) return;
    const add = (id, key, c) => { if (!flows.has(id)) flows.set(id, { orders: 0, by: {} }); const f = flows.get(id); if (key) f.by[key] = (f.by[key] || 0) + c; return f; };
    if (e.type === 'order') add(e.by).orders++;
    if (e.out.paid) add(e.by, `${e.data.target}:${e.data.id}:long`, -e.out.paid);
    for (const [target, id, c] of e.out.copied || []) add(e.data.to, `${target}:${id}:long`, -c);
    for (const f of [...(e.out.fills || []), ...(e.out.forced || [])]) {
      const id = f.paidTo || f.accountId; if (/^(team|company):/.test(id)) continue; // coins that stay inside the team, or are a company's own
      add(id, `${f.teamId ? `team:${f.teamId}` : `stock:${f.stockId}`}:${f.side === 'buy' || f.side === 'sell' ? 'long' : 'short'}`, { buy: -f.coins, sell: f.coins - f.fee, short: -f.coins - f.fee, cover: f.back }[f.side]);
    }
    for (const [id, stock, team, c, side = 'long'] of e.out.income || []) add(id, `${team ? `team:${team}` : `stock:${stock}`}:${side}`, c);
  }
  /** What each of an account's picks is worth: { 'stock:x:long': millionths }. Someone in a player both directly and through a team would sell or cover it all together, so that value is split by shares; the picks then add up to accountValue. */
  #held(m, id) {
    const by = {}, add = (key, v) => { by[key] = (by[key] || 0) + v; };
    const all = valuePositions(m, id);
    for (const l of accountLegs(m, id)) { const p = all[l.stockId]; add(`${l.teamId ? `team:${l.teamId}` : `stock:${l.stockId}`}:${l.side}`, l.side === 'short' ? l.locked - p.cover * (l.n / p.short) : p.longValue * (l.n / p.long)); }
    for (const p of accountPledges(m, id)) add(`${p.teamId ? `team:${p.teamId}` : `stock:${p.targetId}`}:long`, p.coins);
    for (const w of m.swaps.values()) if (w.proceeds?.[id]) add(`team:${w.teamId}:long`, w.proceeds[id]);
    return by;
  }
  /** A checkpoint ends: write everyone's own recap (private until they share it) and return the crowd's numbers for all to see. */
  #recaps(m, checkpoint, { baseline, start: first, given }, ranks) {
    const since = this.store.get('since'), starts = this.store.starts(), rank = new Map(ranks.map((r) => [r.accountId, r])); let flows = this.flows, trades = 0;
    if (!flows) { flows = new Map(); for (const e of this.store.allEvents(since.seq)) if (!this.voids.has(e.seq)) this.#flow(flows, e); }
    for (const id of m.accounts.keys()) {
      const was = starts.get(id) || {}, is = this.#held(m, id), f = flows.get(id) || { orders: 0, by: {} }, keys = [...new Set([...Object.keys(was), ...Object.keys(f.by), ...Object.keys(is)])].sort(); trades += f.orders;
      if (!keys.length) continue;
      const start = (baseline.get(id) ?? first) + given(id), value = accountValue(m, id), r = rank.get(id);
      const picks = keys.map((k) => { const [, target, x, side] = /^(stock|team):([^]*):(long|short)$/.exec(k); return { target, id: x, side, profit: coins((is[k] || 0) - (was[k] || 0) + (f.by[k] || 0)) }; }).sort((a, b) => b.profit - a.profit);
      this.store.setRecap(id, checkpoint, { rank: r?.rank ?? null, of: ranks.length, gain: r?.gain ?? value / start - 1, start: coins(start), value: coins(value), trades: f.orders, picks });
    }
    const live = [...m.stocks.values()].filter((s) => s.status === 'live').sort((a, b) => (a.id < b.id ? -1 : 1)).map((s) => ({ id: s.id, change: priceOf(m, s) / (since.prices[s.id] ?? s.openPrice) - 1, shorted: s.longs ? s.shorts / s.longs : 0, holders: new Set(stockLegs(m, s.id).filter((l) => l.side === 'long').map((l) => l.accountId)).size }));
    const steady = live.filter((s) => s.holders >= 10), from = steady.length ? steady : live; // a price a few fans can push around is no highlight
    const top = (k, sign = 1) => { const s = from.reduce((a, b) => (sign * b[k] > sign * (a?.[k] ?? 0) ? b : a), null); return s && { id: s.id, [k]: s[k] }; };
    return { fans: ranks.length, trades, climb: top('change'), drop: top('change', -1), held: top('holders'), shorted: top('shorted') };
  }
  /** Work everything out again from the log. Returns the events that can no longer happen. */
  #rebuild() {
    const events = this.store.allEvents(); let dropped = [];
    // valuing everyone is most of the work: only for the hours a board is still made from
    const ends = [...this.store.events({ type: 'checkpoint-closed' }), ...this.store.events({ type: 'hour-passed', limit: 1 })].map((e) => e.data.closesAt ?? e.data.at);
    this.sampled = (at) => ends.some((end) => at <= end && at >= end - KEEP_SAMPLES);
    this.closed = []; this.lastHour = 0; this.flows = new Map(); this.cash = new Map();
    try { this.store.rework(() => {
      const r = replay(events, { voids: this.voids, each: (m, e, x) => { const out = outOf(x); if (JSON.stringify(out) !== JSON.stringify(e.out)) this.store.setOut(e.seq, out); this.#project(m, { ...e, out }); this.#wallets(m, { ...e, out }, x.changes); } });
      dropped = r.dropped; for (const seq of dropped) this.store.setOut(seq, null); this.m = r.m; this.lastSeq = r.seq; this.store.set('format', FORMAT); if (this.lastHour) this.store.set('lastHour', this.lastHour);
      return { m: r.m, seq: this.lastSeq };
    }); } catch (e) { if (this.store.get('format') === FORMAT) this.reload(); throw e; } finally { this.sampled = null; } // if it failed nothing was stored: go on with the market as it was
    this.#derived(); this.store.set('trades', this.log); for (const id of this.m.stocks.keys()) this.dirty.add(id);
    return dropped;
  }

  // ---- who and what
  /** The launch list: teams with their players. */
  seed(teams) { this.#emit('players-listed', { teams: teams.map(({ team, region, tier, players, colours, tag }) => ({ team, ...(okTag(tag) && { tag }), region: region ?? null, tier: tier || 'vct', colours: okColours(colours), players: players.map(({ id, name }) => ({ id, name })) })) }); }
  /** False when this login's account was moved to another one. */
  login({ id: login, name, avatar: picture = null }) {
    const id = accountOf(this.m, login), a = this.m.accounts.get(id), avatar = picture && id !== login ? `${login}/${picture}` : picture; if (id === null) return false;
    if (!a) this.#emit('joined', { name, avatar }, id); else if (a.name !== name || a.avatar !== avatar) this.#emit('profile-changed', { name, avatar }, id);
    return true;
  }
  /** The source's current rosters (when they change, and every 15 minutes). First time: the launch list. During the IPO they apply at once, later as swaps. */
  setRosters(source, again = false) {
    if (!Array.isArray(source) || !source.length || !source.every((t) => t && typeof t.team === 'string' && Array.isArray(t.players))) return;
    const m = this.m, now = this.now(), P = m.params, given = source, page = (id) => id.charAt(0).toUpperCase() + id.slice(1), spelt = new Map([...m.stocks.keys()].map((id) => [page(id), id]));
    // the wiki doesn't tell 'bang' from 'Bang': whoever is listed here keeps the id they have
    source = source.map((t) => ({ ...t, players: t.players.map((p) => (typeof p?.id === 'string' && !m.stocks.has(p.id) && spelt.has(page(p.id)) ? { ...p, id: spelt.get(page(p.id)) } : p)) }));
    const renamed = (id) => Object.hasOwn(m.roster.same, id), taken = new Set(source.flatMap((t) => t.players.filter((p) => renamed(p?.id)).map((p) => m.roster.same[p.id]))), others = [], waiting = new Set();
    // someone else now goes by the old name of a renamed player: they can't have that player's stock, so they wait for the owner
    source = source.map((t) => ({ ...t, players: t.players.filter((p) => { const other = taken.has(p?.id) && !renamed(p.id); if (other) { others.push(`${p.id} of ${t.team}`); waiting.add(t.team); } return !other; }) }));
    const teams = keepHeld(m, withoutOddQualifiers(source.map((t) => ({ ...(waiting.has(t.team) && { waiting: true }), team: t.team, ...(okTag(t.tag) && { tag: t.tag }), region: t.region ?? null, tier: t.tier === 'qualifier' ? 'qualifier' : 'vct', colours: okColours(t.colours), players: t.players.map((p) => (Object.hasOwn(this.aliases, p?.id) ? { id: this.aliases[p.id], name: this.aliases[p.id] } : renamed(p?.id) ? { id: m.roster.same[p.id], name: p.name } : { id: p?.id, name: p?.name })) }))));
    this.readAt = now;
    if (!m.stocks.size) {
      const { problems } = validateLaunch(teams);
      if (problems.length) this.#warn(`The player list can't be used yet: ${problems.slice(0, 5).join(' ')}`); else this.seed(teams);
      return;
    }
    const players = teams.flatMap((t) => t.players);
    const wrong = oddities(teams);
    if (wrong.length) { this.#warn(`A roster update can't be used and is ignored until it is fixed: ${wrong.slice(0, 5).join(' ')}`); return; }
    this.warned = null;
    if (others.join() !== this.others) { this.others = others.join(); if (others.length) this.alert(`Not listed, because a player here had that name before: ${others.join(', ')}. To bring them in, use add-swap with an id of your own.`); }
    if (m.phase !== 'ended' && !again) { // someone new who is called the same as someone who left the same team is that person, on a renamed page
      const moved = teams.flatMap((t) => { const gone = (m.teams.get(t.team)?.members || []).filter((id) => !t.players.some((p) => p.id === id)).map((id) => m.stocks.get(id)); return t.players.filter((p) => !m.stocks.has(p.id)).flatMap((p) => { const i = gone.findIndex((s) => alike(s, p)); return i < 0 ? [] : [{ id: gone.splice(i, 1)[0].id, now: p.id }]; }); });
      for (const x of moved) this.#emit('player-moved', x);
      if (moved.length) return this.setRosters(given, true);
    }
    for (const p of players) if (m.stocks.has(p.id) && m.stocks.get(p.id).name !== p.name && !m.stocks.get(p.id).named) this.#emit('player-renamed', { id: p.id, name: p.name });
    if (m.phase !== 'ended') for (const t of teams) { // what is known about a team; never back to qualifier, never back to nothing
      const old = m.teams.get(t.team); if (!old) continue;
      const now = without(old.own, { ...(t.tier === 'vct' && old.tier !== 'vct' && { tier: 'vct' }), ...(t.region && t.region !== old.region && { region: t.region }), ...(t.colours && t.colours.join() !== old.colours?.join() && { colours: t.colours }), ...(t.tag && t.tag !== old.tag && { tag: t.tag }) });
      if (Object.keys(now).length) this.#emit('team-changed', { id: t.team, ...now });
    }
    if (m.phase === 'ipo') {
      const changed = teams.filter((t) => t.players.length && t.players.map((p) => p.id).join('|') !== m.teams.get(t.team)?.members.join('|')), keys = changed.map((t) => keyOf('follow', t));
      if (this.phase === 'ipo') { // people have pledged by now, so a wiki gone wild needs a look
        for (const key of Object.keys(m.roster.pending)) if (!keys.includes(key)) this.#emit('roster-change-gone', { key });
        this.#seen(keys);
        if (this.#tooMany(keys, now)) return;
      }
      const go = changed.filter((t) => !m.roster.paused || m.roster.allow.includes(keyOf('follow', t)));
      if (go.length) this.#emit('roster-followed', { teams: go, keys: go.map((t) => keyOf('follow', t)), counts: this.phase === 'ipo' });
      const late = [...new Set(astray(m).map((p) => p.targetId))];
      if (this.phase === 'ipo' && late.length) this.#emit('team-pledges-followed', { teams: late });
      return;
    }
    if (m.phase !== 'live') return;

    const d = diffRosters(m, teams), all = new Map();
    for (const s of [...d.swaps, ...d.joins, ...d.leaves]) all.set(swapKey(s.teamId, s.outId, s.inPlayer?.id), ['swap-started', () => ({ ...s, slices: pickSlices(m, now) })]);
    for (const t of d.teams) all.set(keyOf('team', t), ['team-listed', () => ({ team: t })]);
    for (const w of [...m.swaps.values()]) if (w.status === 'running') { const k = swapKey(w.teamId, w.outId, w.inId); if (!all.delete(k) && !w.byHand) this.#emit('swap-cancelled', { id: w.id, why: 'the source changed back' }); }
    for (const key of Object.keys(m.roster.pending)) if (!all.has(key)) this.#emit('roster-change-gone', { key });
    this.#seen([...all.keys()]);
    const { ready } = observe(m.roster.pending, [...all.keys()], now, P.swapHoldHours * HOUR);
    this.#tooMany(ready, now);
    for (const key of ready) if (!m.roster.paused || m.roster.allow.includes(key)) { const [type, data] = all.get(key); this.#emit(type, { ...data(), key }); }
  }
  /** Note the changes not seen before, and tell the owner while there is still time to step in. */
  #seen(keys) {
    const fresh = keys.filter((key) => !Object.hasOwn(this.m.roster.pending, key)), words = (key) => { const [kind, team, a, b] = key.split('|'); return kind === 'swap' ? `${team}: ${a} out, ${b} in` : kind === 'join' ? `${team}: ${a} joins` : kind === 'leave' ? `${team}: ${a} leaves` : kind === 'team' ? `${team} is new` : `${team} changed`; };
    for (const key of fresh) this.#emit('roster-change-seen', { key });
    // during the IPO they happen at once and are in #market; the owner hears of those that still wait for something
    if (fresh.length && (this.m.phase === 'live' || this.m.roster.paused)) this.alert(`Roster changes on the wiki: ${fresh.slice(0, 15).map(words).join('; ')}${fresh.length > 15 ? ` and ${fresh.length - 15} more` : ''}.${this.m.phase === 'live' ? ` They start in ${this.m.params.swapHoldHours} hours. Someone only changed their name? Use same-player.` : ''}`);
  }
  /** More teams changing within a day than is normal: pause and tell the owner. Changes the owner has let through don't count. */
  #tooMany(keys, now) {
    const m = this.m, R = m.roster, fresh = keys.filter((k) => !R.allow.includes(k)).map((k) => k.split('|')[1]);
    const teams = new Set([...fresh, ...Object.entries(R.started).filter(([, at]) => at > now - DAY).map(([t]) => t)]);
    const small = [...teams].filter((t) => (m.teams.get(t)?.tier ?? 'qualifier') === 'qualifier').length;
    if (!R.paused && fresh.length && (teams.size - small > m.params.swapMaxTeams || small > m.params.swapMaxQualifiers)) {
      this.#emit('swaps-paused', { why: `${teams.size} teams changed within a day` });
      this.alert(`Roster changes are paused: ${teams.size} teams changed within a day (${[...teams].slice(0, 10).join(', ')}). Check the wiki, then resume.`);
    }
    return m.roster.paused;
  }
  /** Tell the owner, once until it changes. */
  #warn(text) { if (this.warned !== text) { this.warned = text; this.alert(text); } }

  // ---- matches
  /**
   * The source's matches: [{ id, at, teams: [a, b], over, players?: [{ id, name, team, kills, deaths, acs, agents, won }] }]. What is coming up
   * is kept for the lock; a finished one pays out once, as soon as its stats are there.
   */
  setMatches(source) {
    const m = this.m, now = this.now();
    if (!Array.isArray(source) || !['closed', 'live'].includes(m.phase)) return;
    const good = source.filter((x) => x && typeof x.id === 'string' && /^[\w-]{1,80}$/.test(x.id) && Number.isSafeInteger(x.at) && Array.isArray(x.teams) && x.teams.length === 2 && x.teams.some((t) => m.teams.has(t)));
    const done = new Set(this.#played().map((e) => e.data.id)), lock = m.params.lockHours * HOUR, next = {};
    for (const x of good.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))) if (!done.has(x.id) && x.at > now - lock && x.at < now + 7 * DAY) next[x.id] = { at: x.at, teams: x.teams };
    if (JSON.stringify(next) !== JSON.stringify(m.matches)) this.#emit('matches-set', { matches: next });
    if (m.phase !== 'live') return;
    for (const x of good) {
      if (!x.over || done.has(x.id) || x.at < dateOf(m, 'open') || x.at < now - 7 * DAY || (!x.players?.length && !x.none && now < x.at + lock)) continue; // without numbers it says so, or the lock has run out: then only the win counts
      const seen = new Set(), players = (x.players || []).flatMap((p) => { const id = this.#known(p); if (!id || seen.has(id) || ![p.kills, p.deaths, p.acs].every((v) => Number.isFinite(v) && v >= 0)) return []; seen.add(id); return [{ id, result: resultOf(p), kills: p.kills, deaths: p.deaths, acs: Math.round(p.acs), won: p.won ?? null }]; });
      const score = Array.isArray(x.score) && x.score.length === 2 && x.score.every((v) => /^\d+$/.test(v)) ? x.score.map(Number) : null; // a walkover has none, and nobody won it on the server
      this.#emit('match-played', { id: x.id, at: x.at, teams: x.teams, score, players: fillTeams(m, x.teams, score, players) });
    }
  }
  /** Who the source means: by id, the id they had before, or the same id with another capital. */
  #known(p) {
    const m = this.m, id = this.aliases[p?.id] ?? m.roster.same[p?.id] ?? p?.id; if (typeof id !== 'string') return null;
    if (m.stocks.has(id)) return id;
    const page = id.charAt(0).toUpperCase() + id.slice(1); for (const k of m.stocks.keys()) if (k.charAt(0).toUpperCase() + k.slice(1) === page) return k;
    return null;
  }
  /** Finished matches of the last weeks, oldest first. */
  #played() { return this.#memo('played', 36e5, () => this.store.events({ type: 'match-played', limit: 400 }).filter((e) => !this.voids.has(e.seq))); }
  #results(id) { return this.#played().flatMap((e) => { const p = e.data.players.find((x) => x.id === id); const f = p && e.out?.fills?.find((y) => y.stockId === id); return p ? [{ at: e.data.at, moved: f ? f.priceAfter / f.priceBefore - 1 : 0, match: e.data.id, teams: e.data.teams, score: e.data.score, ...p, id: undefined }] : []; }).slice(-10).reverse(); }

  // ---- time
  get phase() { return this.m.phase === 'ipo' && this.now() < S.ipoStart ? 'soon' : this.m.phase; }
  #checkpoints() { return S.checkpoints.map((c) => ({ ...c, closesAt: this.m.closes[c.id] ?? c.closesAt })); }
  /** Do everything that is due; returns when to be woken next (ms). */
  tick() {
    const now = this.now(), m = this.m, cps = this.#checkpoints(), open = () => cps.filter((c) => !this.closed.some((x) => x.id === c.id));
    if (m.phase === 'ipo' && now >= dateOf(m, 'ipoEnd') && m.stocks.size) this.#emit('ipo-closed');
    if (m.phase === 'closed' && now >= dateOf(m, 'open')) this.#emit('trading-opened');
    if (m.phase === 'live') {
      for (const id of dueSwaps(m, now)) while (m.swaps.get(id)?.status === 'running' && m.swaps.get(id).slices[m.swaps.get(id).done] <= now) this.#emit('swap-sliced', { id });
      if ([...m.stocks.values()].some((s) => s.status === 'ipo' && s.closesAt && s.closesAt <= now)) this.#emit('listings-opened');
      while (this.#payday() <= now) this.#emit('salary-paid', { week: m.weeks + 1, coins: m.params.salary }); // before the hour's values, so that those have it
      const hour = Math.floor(now / HOUR) * HOUR;
      if (hour > this.lastHour) this.#emit('hour-passed', { at: hour });
      for (const c of open()) if (now >= c.closesAt) this.#emit('checkpoint-closed', { id: c.id, closesAt: c.closesAt });
      if (!open().length) this.#emit('season-ended');
    }
    const due = m.phase === 'ipo' ? [dateOf(m, 'ipoEnd')] : m.phase === 'closed' ? [dateOf(m, 'open')] : m.phase === 'live' ? [(Math.floor(now / HOUR) + 1) * HOUR, this.#payday(), ...open().map((c) => c.closesAt), ...[...m.stocks.values()].map((s) => s.closesAt || Infinity), ...[...m.swaps.values()].filter((w) => w.status === 'running').map((w) => w.slices[w.done] ?? Infinity)] : [];
    const next = Math.min(Infinity, ...due.filter((t) => t > now));
    return Number.isFinite(next) ? next : null;
  }
  /** When the next salary is due: every week from the start of trading. */
  #payday() { return dateOf(this.m, 'open') + ((this.m.weeks || 0) + 1) * WEEK; }
  #excluded(m = this.m) { return new Set([...m.accounts.values()].filter((a) => a.excluded).map((a) => a.id)); }

  // ---- running it (docs/admin.md)
  admin(action, b = {}, by = 'owner') {
    const m = this.m, need = (t) => m[t].get(b.id) || bad(`No such ${t.slice(0, -1)}.`), flags = { 'freeze-account': ['accounts', 'account-frozen'], exclude: ['accounts', 'account-excluded'], 'freeze-stock': ['stocks', 'stock-frozen'] }, said = noteOf(b) ? { note: noteOf(b) } : {};
    if (flags[action]) { const [t, type] = flags[action]; need(t); this.#emit(type, { id: b.id, on: Boolean(b.on), ...said }, by); }
    else if (act(this, action, b, (type, data) => this.#emit(type, data, by), by)) { /* src/owner.mjs */ }
    else if (action === 'relabel') this.#relabel(need('stocks'), String(b.label || '').trim(), by);
    else if (action === 'same-player') { need('stocks'); if (!okId(b.now) || m.stocks.has(b.now)) bad('Needs id (the player here) and now (their new id on the wiki, not listed here yet).'); this.#emit('player-moved', { id: b.id, now: b.now, ...said }, by); }
    else if (action === 'resume-swaps') this.#emit('swaps-resumed', { allow: Object.keys(m.roster.pending), ...said }, by);
    else if (action === 'roster') return { ok: true, ...m.roster, swaps: [...m.swaps.values()].map(({ id, teamId, outId, inId, status, done }) => ({ id, teamId, outId, inId, status, done })) };
    else if (action === 'pause-swaps') this.#emit('swaps-paused', { why: b.note || 'by hand' }, by);
    else if (action === 'cancel-swap') { need('swaps'); this.#emit('swap-cancelled', { id: b.id, why: b.note || 'by hand' }, by); }
    else if (action === 'add-swap') { const t = m.teams.get(b.team); if (!t?.members.includes(b.out) || !okId(b.in?.id) || !okId(b.in.name) || t.members.includes(b.in.id)) bad('Needs team, out (a current player) and in { id, name }.'); this.#emit('swap-started', { teamId: b.team, outId: b.out, inPlayer: { id: b.in.id, name: String(b.in.name) }, slices: pickSlices(m, this.now()), byHand: true }, by); }
    else if (action === 'move-checkpoint') { if (!S.checkpoints.some((x) => x.id === b.id) || !(Number(b.closesAt) >= this.now()) || this.closed.some((x) => x.id === b.id)) bad('Needs an open checkpoint and a time to come.'); checkDate(this, b.id, Number(b.closesAt)); this.#emit('checkpoint-moved', { id: b.id, closesAt: Number(b.closesAt), ...said }, by); }
    else if (action === 'set-rule') { if (!RULES.includes(b.key) || !Number.isFinite(b.value)) bad(`Rules that can change: ${RULES.join(', ')}.`); checkRule(b.key, b.value); this.#emit('rule-changed', { key: b.key, value: b.value, ...said }, by); }
    else if (action === 'verify') { const r = replay(this.store.allEvents(), { voids: this.voids }); return { ok: true, same: picture(r.m) === picture(m), events: this.lastSeq }; }
    else if (action === 'rebuild') { const dropped = this.#rebuild(); return { ok: true, events: this.lastSeq, dropped }; }
    else if (action === 'preview-fix') return this.#preview(this.#voids(b));
    else if (action === 'fix') { const add = this.#voids(b), change = this.#preview(add); this.#emit('corrected', { void: add, note: String(b.note || '') }, by); this.voids = new Set([...this.voids, ...add]); this.store.set('voids', [...this.voids]); this.#rebuild(); return { ok: true, ...change }; }
    else bad('No such action.');
    this.memo.clear();
    return { ok: true };
  }
  #voids(b) { const v = b.void; if (!Array.isArray(v) || !v.length || !v.every((x) => Number.isInteger(x) && this.store.event(x) && !this.voids.has(x))) bad('Needs void: a list of event numbers.'); if (v.some((x) => FIXED.has(this.store.event(x).type))) bad('That event holds up the whole season and cannot be taken out.'); return v; }
  /** Who would gain or lose what, if these events had never happened. Changes nothing. */
  #preview(add) {
    const old = new Set(replay(this.store.allEvents(), { voids: this.voids }).dropped), r = replay(this.store.allEvents(), { voids: new Set([...this.voids, ...add]) }), now = sampleValues(this.m), then = sampleValues(r.m);
    const accounts = [...now].map(([id, v]) => ({ ...this.#who(id), now: coins(v), fixed: coins(then.get(id) ?? 0), change: coins((then.get(id) ?? 0) - v) })).filter((x) => x.change).sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
    return { accounts, dropped: r.dropped.filter((s) => !old.has(s)).map((seq) => { const e = this.store.event(seq); return { seq, at: e.at, type: e.type, by: e.by }; }) };
  }
  /** What the admin page shows (src/overview.mjs). */
  desk(what, q) { return desk(this, what, q); }
  /** The Discord server's #market was told this by hand. */
  posted(text, by) { this.#emit('posted', { text }, by); }
  /** The log, newest last. about: any word in it, such as a player, a team or a swap. */
  events(q = {}) { const events = this.store.events(q); return { events: events.map((e) => ({ ...e, ...(this.voids.has(e.seq) ? { voided: true } : {}) })) }; }
  /** Take a player's name out of the whole history, id included; their stock trades on under the label. */
  #relabel(s, label, by) {
    if (!okId(label) || this.m.stocks.has(label)) bad('Needs an unused label.');
    const names = new Set([s.id, s.name]);
    for (const e of this.store.events({ about: s.id, limit: 1e6 })) JSON.stringify(e.data, (k, v) => { if (v && v.id === s.id && typeof v.name === 'string') names.add(v.name); return v; });
    const others = Object.entries(this.m.roster.same).filter(([, v]) => v === s.id).map(([k]) => k);
    // the source goes on using the old id; it is kept only here, to recognise it
    this.aliases = Object.fromEntries([...Object.entries(this.aliases).map(([k, v]) => [k, v === s.id ? label : v]), ...(Object.values(this.aliases).includes(s.id) ? [] : [[s.id, label]]), ...others.map((k) => [k, label])]);
    this.sql.transaction(() => { this.store.set('aliases', this.aliases); this.store.rename(s.id, names, label, new Set(others)); });
    this.#rebuild();
    this.#emit('player-relabelled', { id: label }, by);
  }
  backup(after) { return dump(this.sql, after); }

  // ---- reading
  /** All coins in the market: invested during an IPO, then what the players' pools hold. */
  #money() { let t = 0; for (const s of this.m.stocks.values()) t += s.R; for (const p of this.m.pledges.values()) t += p.coins; return coins(t); }
  #price(s) { return priceOf(this.m, s); }
  #who(id, m = this.m) { if (id.startsWith('company:')) return { id: null, name: 'Match result', avatar: null }; if (id.startsWith('team:')) return { id: null, name: `${id.slice(5)} roster change`, avatar: null }; const a = m.accounts.get(id); return { id, name: a?.name ?? 'someone', avatar: a?.avatar ?? null }; }
  #rows(b, m = this.m) { return b.slice(0, TOP).map((r) => ({ rank: r.rank, ...this.#who(r.accountId, m), score: score(1 + r.gain, 1) })); }
  /** For everyone to see, so without who it was; only roster changes are named. */
  #trade(t) { return { at: t.at, who: /^(team|company):/.test(t.accountId) ? this.#who(t.accountId) : null, stockId: t.stockId, teamId: t.teamId, side: t.side, shares: t.n / U, coins: coins(t.coins), price: t.priceAfter, reason: t.reason, ...(t.reason === 'match' && { moved: t.priceAfter / t.priceBefore - 1 }) }; }

  market() {
    return this.#memo(`market:${this.phase}`, 5000, () => {
      const m = this.m, day = this.store.hour(this.now() - DAY) || { prices: {}, teams: {} }, pledged = new Map(), fans = new Map(), holders = new Map(), backers = new Map();
      const add = (map, k, who) => { if (!map.has(k)) map.set(k, new Set()); map.get(k).add(who); };
      const into = (s, who) => { const t = m.stocks.get(s).teamId; if (t) add(backers, t, who); }; // a team's are everyone in any of its players
      for (const p of m.pledges.values()) { for (const [s, c] of p.split) { pledged.set(s, (pledged.get(s) || 0) + c); if (!fans.has(s)) fans.set(s, new Map()); const f = fans.get(s); f.set(p.accountId, (f.get(p.accountId) || 0) + c); into(s, p.accountId); } }
      for (const l of m.legs.values()) if (l.side === 'long') { add(holders, l.stockId, l.accountId); into(l.stockId, l.accountId); }
      // the listing gain everyone in it would make together, each selling their own shares; a team's is that of everyone in any of its players
      const depth = m.phase === 'ipo' ? Math.max(this.#money() / m.params.coinsPerDepth, m.params.leastDepth) : m.k, worth = new Map();
      if (depth) for (const [s, who] of fans) worth.set(s, soldFor(pledged.get(s) / U, [...who.values()].map((c) => c / U), { depth, rules: m.params }));
      const gain = (ids) => { let put = 0, got = 0; for (const s of ids) if (worth.has(s)) { put += pledged.get(s) / U; got += worth.get(s); } return put > 0 ? Math.max(0, Math.round((got / put - 1) * 1000) / 1000) : 0; };
      const stocks = [...m.stocks.values()].map((s) => {
        const p = this.#price(s), was = day.prices[s.id] ?? s.openPrice;
        return { id: s.id, name: s.label || s.name, team: s.teamId, region: m.teams.get(s.teamId)?.region ?? null, status: s.status, frozen: s.frozen, price: s.status === 'live' ? p : null, openPrice: s.openPrice || null, issuePrice: s.issuePrice || null, change24h: s.status === 'live' && was ? p / was - 1 : null,
          holders: (s.status === 'live' ? holders : fans).get(s.id)?.size || 0, shorted: s.longs ? s.shorts / s.longs : 0, pledged: coins(pledged.get(s.id) || 0), gain: gain([s.id]), closesAt: s.closesAt };
      });
      const teams = [...m.teams.values()].map((t) => {
        const level = m.phase === 'ipo' ? null : indexLevel(m, t.id);
        return { id: t.id, name: t.name, region: t.region, tier: t.tier, colours: t.colours, tag: t.tag ?? null, players: t.members, level, change24h: level ? level / (day.teams[t.id] ?? 100) - 1 : null, holders: backers.get(t.id)?.size || 0, pledged: coins(t.members.reduce((x, s) => x + (pledged.get(s) || 0), 0)), gain: gain(t.members) };
      });
      const P = m.params;
      return { season: S.id, now: this.now(), phase: this.phase, dates: { ipoStart: S.ipoStart, pledgesLock: dateOf(m, 'ipoEnd') - P.ipoLockHours * HOUR, ipoEnd: dateOf(m, 'ipoEnd'), open: dateOf(m, 'open'), end: this.#checkpoints().at(-1).closesAt },
        checkpoints: this.#checkpoints().map((c) => ({ ...c, closed: this.closed.some((x) => x.id === c.id) })), accounts: [...m.accounts.values()].filter((a) => !a.movedTo).length, money: this.#money(), depth,
        rules: { startCash: P.startCash, fee: P.fee, maxShares: P.capShares, salary: P.salary, pot: P.pot, potWin: P.potWin, levels: levels(P), marks: marks(), maxMove: P.maxMove, minOrder: P.minOrder, floor: P.floor }, stocks, teams,
        ...(m.halt && { paused: m.halt }), matches: locks(m).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)),
        swaps: [...m.swaps.values()].filter((w) => w.status === 'running').map((w) => ({ team: w.teamId, out: w.outId, in: w.inId, done: w.done / w.slices.length })) };
    });
  }
  /** One player's or team's chart. The hours are read once and serve every chart until the next one. */
  #points(kind, id) { this.history ??= this.store.hours(dateOf(this.m, 'open'), this.now() - 14 * DAY, this.now() - 3 * DAY); return this.history.map((h) => [h.at, h[kind][id]]).filter(([, v]) => v != null); }
  stock(id) {
    const s = this.market().stocks.find((x) => x.id === id) || bad('No such player.');
    return { stock: s, results: this.#results(id), points: [...this.#points('prices', id), ...(s.price ? [[this.now(), s.price]] : [])], trades: this.log.filter((t) => t.stockId === id).slice(-20).reverse().map((t) => this.#trade(t)) };
  }
  team(id) {
    const t = this.market().teams.find((x) => x.id === id) || bad('No such team.');
    return { team: t, points: [...this.#points('teams', id), ...(t.level ? [[this.now(), t.level]] : [])], trades: this.log.filter((x) => x.teamId === id).slice(-20).reverse().map((x) => this.#trade(x)) };
  }
  #positions(id) {
    const m = this.m, by = new Map();
    for (const l of accountLegs(m, id).sort((a, b) => a.seq - b.seq)) {
      const key = `${l.teamId ? `team:${l.teamId}` : `stock:${l.stockId}`}:${l.side}`, s = m.stocks.get(l.stockId), short = l.side === 'short';
      if (!by.has(key)) by.set(key, { target: l.teamId ? 'team' : 'stock', id: l.teamId || l.stockId, side: l.side, value: 0, cost: 0, profit: 0, locked: 0, players: [] });
      const p = by.get(key), { k, F } = lineOf(m, s), value = short ? l.locked - coverCost(s.R, k, F, l.n) : sellQuote(s.R, k, F, l.n).coins;
      p.value += value; p.cost += l.cost; p.locked += l.locked;
      let row = p.players.find((x) => x.id === l.stockId);
      if (!row) p.players.push((row = { id: l.stockId, name: s.label || s.name, shares: 0, value: 0, cost: 0, locked: 0, price: this.#price(s), line: [k, F], closesAtPrice: null }));
      row.shares += l.n / U; row.value += value; row.cost += l.cost; row.locked += l.locked;
      if (short) row.closesAtPrice = Math.min(row.closesAtPrice ?? Infinity, liquidationPrice(m, l));
    }
    return [...by.values()].map((p) => ({ ...p, profit: coins(p.value - p.cost), value: coins(p.value), cost: coins(p.cost), locked: coins(p.locked), closesAtPrice: p.target === 'stock' ? p.players[0].closesAtPrice : null, players: p.players.map(({ cost, ...x }) => ({ ...x, value: coins(x.value), locked: coins(x.locked), profit: coins(x.value - cost) })) }));
  }
  me(id) {
    const a = this.m.accounts.get(id) || bad('No such account.'), value = accountValue(this.m, id);
    return { ...this.#who(id), cash: coins(a.cash), value: coins(value), given: this.m.params.startCash + coins(a.salary || 0), earned: coins(a.earned || 0), frozen: a.frozen, rank: this.#live().season.find((r) => r.accountId === id)?.rank ?? null, positions: this.#positions(id), swapping: coins([...this.m.swaps.values()].reduce((t, w) => t + (w.proceeds?.[id] || 0), 0)),
      recaps: this.closed.length ? ((has) => this.closed.map((c) => c.id).filter((c) => has.has(c)))(new Set(this.store.recapsOf(id))) : [], pledges: accountPledges(this.m, id).map((p) => ({ target: p.target, id: p.targetId, coins: coins(p.coins) })), trades: this.log.filter((t) => t.accountId === id).slice(-30).reverse().map((t) => this.#trade(t)) };
  }
  /** Your own wallet history, newest first: { lines, older }. `older` goes back in as `part`. */
  wallet(id, part = null) {
    if (!this.m.accounts.has(id)) bad('No such account.');
    const first = this.store.wallet(id, part), w = first && first.lines.length < 20 && first.part > 0 ? { part: first.part - 1, lines: [...this.store.wallet(id, first.part - 1).lines, ...first.lines] } : first;
    return { lines: (w?.lines || []).map(({ c, left, fee, ...l }) => ({ ...l, coins: coins(c), left: coins(left), ...(fee && { fee: coins(fee) }) })).reverse(), older: w?.part > 0 ? w.part - 1 : null };
  }
  /** Everyone's score and rank, as of the last full hour: live ones would drop by the fee the moment someone trades, and so tell whose trade it was. */
  #live() {
    return this.#memo('live', 120_000, () => {
      const now = this.lastHour ? this.store.samples(this.lastHour - 1, this.lastHour) : [sampleValues(this.m)], c = this.#checkpoints().find((x) => !this.closed.some((y) => y.id === x.id)), exclude = this.#excluded();
      const base = c && this.store.get(`baseline:${c.id}`), m = this.m;
      return { season: board(now, { exclude, ...this.#since(m) }), checkpoint: base && { id: c.id, name: c.name, closesAt: c.closesAt, rows: board(now, { exclude, ...this.#since(m, base) }) } };
    });
  }
  boards() { const l = this.#live(); return { season: this.#rows(l.season), checkpoint: l.checkpoint ? { ...l.checkpoint, rows: this.#rows(l.checkpoint.rows) } : null, closed: this.closed }; }
  #recap(id, checkpoint) {
    const c = this.closed.find((x) => x.id === checkpoint), r = c && this.m.accounts.has(id) && this.store.recap(id, checkpoint);
    if (!r) throw new OrderError('gone', 'No such recap.');
    return { ...this.#who(id), checkpoint: { id: c.id, name: c.name, closedAt: c.closedAt }, ...r };
  }
  /** Your own recap of a finished checkpoint. */
  mine(id, checkpoint) { return { ...this.#recap(id, checkpoint), shared: Boolean(this.m.accounts.get(id).shared?.includes(checkpoint)) }; }
  /** Someone's recap, 'kickoff-123', if they share it. */
  recap(key) {
    const [, checkpoint, id] = /^([^-]+)-(.+)$/.exec(key ?? '') || [];
    if (!this.m.accounts.get(id)?.shared?.includes(checkpoint)) throw new OrderError('gone', 'No such recap.');
    const { start, value, ...r } = this.#recap(id, checkpoint); // what someone is worth is theirs to know
    return r;
  }
  share(id, body) {
    const { checkpoint, on } = body || {}, r = this.mine(id, checkpoint);
    if (r.shared !== Boolean(on)) this.#emit('recap-shared', { checkpoint, on: Boolean(on) }, id);
    return { shared: Boolean(on) };
  }
  profile(id) {
    const a = this.m.accounts.get(id) || bad('No such account.');
    const at = this.#live().season.find((r) => r.accountId === id);
    return { ...this.#who(id), joined: a.createdAt, score: score(1 + (at?.gain ?? 0), 1), rank: at?.rank ?? null,
      finishes: this.closed.flatMap((c) => { const r = c.rows.find((x) => x.id === id); return r ? [{ checkpoint: c.name, rank: r.rank }] : []; }) };
  }

  // ---- acting
  #parse(id, b) {
    if (!b || !['stock', 'team'].includes(b.target) || typeof b.id !== 'string' || !['buy', 'sell', 'short', 'cover'].includes(b.side)) bad('That order makes no sense.');
    const opening = b.side === 'buy' || b.side === 'short';
    if (b.expect != null && !(Array.isArray(b.expect) && b.expect.length <= 10 && b.expect.every(Number.isFinite))) bad('Bad quote.');
    return { accountId: id, target: b.target, id: b.id, side: b.side, ...(opening ? { coins: Math.round(Number(b.coins) * U) } : { fraction: Number(b.fraction) }), expect: b.expect || undefined };
  }
  #result(r) {
    const mine = r.fills, sum = (k) => mine.reduce((t, f) => t + f[k], 0);
    return { fee: coins(r.fee), coins: coins(sum('coins')), shares: sum('n') / U, expect: r.expect,
      fills: mine.map((f) => ({ stockId: f.stockId, shares: f.n / U, coins: coins(f.coins), averagePrice: f.coins / f.n, priceBefore: f.priceBefore, priceAfter: f.priceAfter })) };
  }
  quote(id, body) {
    const o = this.#parse(id, body); let closes = null;
    if (this.phase !== 'live') throw new OrderError('phase', 'Trading is not open.');
    const r = quote(this.m, { ...o, expect: undefined }, this.now()), out = this.#result(r);
    if (o.side === 'short') closes = r.fills.map((f) => ({ stockId: f.stockId, price: shortCloses(this.m, f.stockId, 2 * f.coins, f.n) }));
    return { ...out, closesAt: closes };
  }
  /** clientId makes a retry safe: the same one again returns the first answer and trades nothing. */
  order(id, body) {
    if (typeof body?.clientId !== 'string' || !body.clientId || body.clientId.length > 64) bad('Missing clientId.');
    const before = this.m.accounts.get(id)?.recent?.find((x) => x.c === body.clientId);
    if (before) return this.#answer(this.store.event(before.seq).out);
    const { accountId, expect, ...o } = this.#parse(id, body);
    return this.#answer(JSON.parse(JSON.stringify(this.#emit('order', { ...o, clientId: body.clientId }, id, { expect }).out)));
  }
  #answer(out) { return this.#result({ fee: 0, expect: null, ...out }); }
  pledge(id, body) {
    if (!body || typeof body.id !== 'string' || typeof body.target !== 'string') bad('That pledge makes no sense.');
    const c = Math.round(Number(body.coins) * U);
    const old = this.m.pledges.get(pledgeId({ accountId: id, target: body.target, targetId: body.id })), now = body.target === 'team' ? this.m.teams.get(body.id)?.members : [body.id];
    // the same again changes nothing, unless the team's five are others by now
    if (!old || old.coins !== c || old.split.map(([s]) => s).join('|') !== now?.join('|')) this.#emit('pledged', { target: body.target, id: body.id, coins: Number.isSafeInteger(c) ? c : -1 }, id);
    const me = this.me(id);
    return { cash: me.cash, pledges: me.pledges };
  }
  /** Send the prices that changed since the last flush to everyone watching. */
  flush() {
    if (this.moved) { this.moved = false; this.send({ type: 'prices', at: this.now(), matches: this.market().matches }); }
    if (!this.dirty.size) return;
    const m = this.m, live = [...this.dirty].map((id) => m.stocks.get(id)).filter((s) => s?.status === 'live'); this.dirty.clear();
    if (!live.length || m.phase === 'ipo') return;
    const changed = new Set(live.map((s) => s.id));
    this.send({ type: 'prices', at: this.now(), money: this.#money(), prices: Object.fromEntries(live.map((s) => [s.id, this.#price(s)])), teams: Object.fromEntries([...m.teams.values()].filter((t) => t.members.some((x) => changed.has(x))).map((t) => [t.id, indexLevel(m, t.id)])) });
  }
}
