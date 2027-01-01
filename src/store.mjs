// SQLite storage. `events` is the truth: everything that ever happened, append-only. All other tables are worked out from it
// and only save a restart from replaying it all. What people do all day (COMMON) is stored as its event alone, one row; what it
// changed waits in memory and is written together with BATCH others, packed many records to a row. A restart reads the packs and
// applies the events since. `sql` is { exec, transaction }.
import { newMarket, reindex, accountLegs, accountPledges, scalars, OrderError } from './engine/state.mjs';

export const COMMON = new Set(['joined', 'profile-changed', 'pledged', 'order']), BATCH = 400;
const RARE = `type NOT IN (${[...COMMON].map((t) => `'${t}'`).join(', ')})`; // word for word as in the index, else it isn't used
const PACKS = { accounts: 128, stocks: 8, teams: 4, swaps: 1 };
const packOf = (t, id) => { let h = 2166136261; for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return `${t}:${(h >>> 0) % PACKS[t]}`; };
const EVENTS = '(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, type TEXT NOT NULL, by TEXT, data TEXT NOT NULL, out TEXT)';
const SCHEMA = [
  'DROP TABLE IF EXISTS recs', 'DROP INDEX IF EXISTS events_type', // as older code kept them
  'CREATE TABLE IF NOT EXISTS packs (id TEXT PRIMARY KEY, json TEXT NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, json TEXT NOT NULL) WITHOUT ROWID',
  `CREATE TABLE IF NOT EXISTS events ${EVENTS}`,
  `CREATE INDEX IF NOT EXISTS events_rare ON events (type, seq) WHERE ${RARE}`, // matches, rule changes and the like are few among many orders
  'CREATE TABLE IF NOT EXISTS hours (at INTEGER PRIMARY KEY, json TEXT NOT NULL)', // { prices: { stock: price }, teams: { team: index } }
  'CREATE TABLE IF NOT EXISTS samples (at INTEGER, part INTEGER, json TEXT NOT NULL, PRIMARY KEY (at, part)) WITHOUT ROWID', // [[account, value]]
  // one account's recap of a finished checkpoint; checkpoint '' holds what its positions were worth when the current one began
  'CREATE TABLE IF NOT EXISTS recaps (account TEXT, checkpoint TEXT, json TEXT NOT NULL, PRIMARY KEY (account, checkpoint)) WITHOUT ROWID',
  // the full pieces of wallet histories; the piece still being written is in its account's pack
  'CREATE TABLE IF NOT EXISTS wallets (account TEXT, part INTEGER, json TEXT NOT NULL, PRIMARY KEY (account, part)) WITHOUT ROWID',
];
const one = (rows) => (rows[0] ? JSON.parse(rows[0].json) : undefined);
const CHUNK = 500, HOUR = 36e5, DAY = 24 * HOUR;
const KEPT = ['voids', 'aliases']; // not worked out from the events
const row = (r) => ({ seq: r.seq, at: r.at, type: r.type, by: r.by, data: JSON.parse(r.data), out: r.out ? JSON.parse(r.out) : null });

export class Store {
  constructor(sql) { this.sql = sql; for (const q of SCHEMA) sql.exec(q); }
  /** The market as of the last batch (`this.seq`); the events since then are for the caller to apply. */
  load(params) {
    const top = this.get('market'), m = newMarket({ params });
    this.open = new Map(); this.packs = new Map(); this.stale = new Set(); this.waiting = 0; // open: the unfinished piece of each wallet history
    if (top) { const { events, ...rest } = top; Object.assign(m, rest, { params: { ...m.params, ...rest.params } }); this.seq = events; } else this.seq = 0;
    const all = Object.fromEntries(Object.keys(PACKS).map((t) => [t, []]));
    for (const { id, json } of this.sql.exec('SELECT id, json FROM packs')) {
      const [t] = id.split(':'), x = JSON.parse(json);
      for (const rec of x.recs) all[t].push(rec);
      for (const k of ['legs', 'pledges']) for (const rec of x[k] || []) m[k].set(rec.id, rec);
      for (const [a, w] of x.wallets || []) this.open.set(a, w);
    }
    for (const [t, recs] of Object.entries(all)) for (const rec of recs.sort((a, b) => (a.id < b.id ? -1 : 1))) { m[t].set(rec.id, rec); this.#in(t, rec.id); } // the same order every time
    return reindex(m);
  }
  #in(t, id) { const p = packOf(t, id); if (!this.packs.has(p)) this.packs.set(p, new Set()); this.packs.get(p).add(id); return p; }
  /** An event changed these: they are written with the next batch. */
  touch(changes) {
    for (const id of changes.held) this.stale.add(this.#in('accounts', id));
    for (const t of Object.keys(PACKS)) for (const id of changes[t].keys()) this.stale.add(this.#in(t, id));
    this.waiting++;
  }
  /** One event, all or nothing. `also` writes what else follows from it (charts, boards), `batch` what is kept with a batch. */
  save(m, changes, e, also = () => {}, batch = () => {}) {
    this.sql.transaction(() => {
      this.sql.exec('INSERT INTO events (seq, at, type, by, data, out) VALUES (?, ?, ?, ?, ?, ?)', e.seq, e.at, e.type, e.by, JSON.stringify(e.data), e.out ? JSON.stringify(e.out) : null);
      this.touch(changes); also();
      if (!COMMON.has(e.type) || this.waiting >= BATCH) { this.#flush(m, e.seq); batch(); }
    });
  }
  #flush(m, seq) {
    for (const p of this.stale) {
      const [t] = p.split(':'), ids = [...this.packs.get(p)], x = { recs: ids.map((id) => m[t].get(id)).filter(Boolean) };
      if (t === 'accounts') Object.assign(x, { legs: ids.flatMap((id) => accountLegs(m, id)), pledges: ids.flatMap((id) => accountPledges(m, id)), wallets: ids.filter((id) => this.open.has(id)).map((id) => [id, this.open.get(id)]) });
      this.sql.exec('INSERT OR REPLACE INTO packs (id, json) VALUES (?, ?)', p, JSON.stringify(x));
    }
    this.set('market', { ...scalars(m), events: seq }); this.stale.clear(); this.waiting = 0; this.seq = seq;
  }
  /** Forget everything worked out from the events, write it again with `replay`, then store the market it gives. */
  rework(replay) {
    this.sql.transaction(() => {
      for (const q of ['packs', 'samples', 'recaps', 'wallets']) this.sql.exec(`DELETE FROM ${q}`); // hours can't be voided, so each is simply written over
      for (const { k } of this.sql.exec('SELECT k FROM meta')) if (!KEPT.includes(k)) this.sql.exec('DELETE FROM meta WHERE k = ?', k);
      this.open = new Map(); this.packs = new Map(); this.stale = new Set();
      const { m, seq } = replay();
      for (const t of Object.keys(PACKS)) for (const id of m[t].keys()) this.stale.add(this.#in(t, id));
      this.#flush(m, seq);
    });
  }
  events({ type = null, by = null, about = null, before = null, limit = 5000 } = {}) {
    const where = [], p = [];
    if (type) { where.push('type = ?'); p.push(type); if (!COMMON.has(type)) where.push(RARE); }
    if (by) { where.push('by = ?'); p.push(by); }
    if (about) { where.push('(instr(data, ?) > 0 OR instr(out, ?) > 0)'); p.push(about, about); }
    if (before) { where.push('seq < ?'); p.push(before); }
    return this.sql.exec(`SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq DESC LIMIT ?`, ...p, limit).reverse().map(row);
  }
  event(seq) { const r = this.sql.exec('SELECT * FROM events WHERE seq = ?', seq)[0]; return r && row(r); }
  /** Every event (after number `after`) in order, read a page at a time: a season of them may not fit in memory. */
  *allEvents(after = 0) {
    for (; ;) { const page = this.sql.exec('SELECT * FROM events WHERE seq > ? ORDER BY seq LIMIT 1000', after); if (!page.length) return; after = page.at(-1).seq; yield* page.map(row); }
  }
  setOut(seq, out) { this.sql.exec('UPDATE events SET out = ? WHERE seq = ?', out ? JSON.stringify(out) : null, seq); }
  /** Rewrite a player's id (and the other ids the source has used for them) and names in every event: only where an event names a player, never accounts or teams. */
  rename(was, names, label, others = new Set()) {
    const them = (x) => x === was || others.has(x);
    const walk = (v) => {
      if (Array.isArray(v)) return v.map(walk);
      if (!v || typeof v !== 'object') return v;
      return Object.fromEntries(Object.entries(v).map(([k, x]) => {
        if (['id', 'stockId', 'outId'].includes(k) && them(x) && v.target !== 'team') return [k, label];
        if (k === 'now' && them(x)) return [k, label];
        if (k === 'name' && names.has(x)) return [k, label];
        if (['key', 'keys', 'allow'].includes(k) && x) {
          // whole-team keys list their players in order (keyOf in service.mjs); in the others the place has a meaning
          const one = (s) => { const [kind, team, ...ids] = s.split('|'), now = ids.map((y) => (them(y) ? label : y)); return [kind, team, ...(kind === 'follow' || kind === 'team' ? now.sort() : now)].join('|'); };
          return [k, Array.isArray(x) ? x.map(one) : one(x)]; }
        return [k, walk(x)];
      }));
    };
    const fix = (s) => s && JSON.stringify(walk(JSON.parse(s)));
    for (let after = 0; ;) {
      const page = this.sql.exec('SELECT seq, type, data, out FROM events WHERE seq > ? ORDER BY seq LIMIT 1000', after);
      if (!page.length) return;
      after = page.at(-1).seq;
      for (const r of page) if (!/^(joined|profile-|account-|checkpoint-|rule-|season-|team-changed)/.test(r.type)) { const d = fix(r.data), o = fix(r.out); if (d !== r.data || o !== r.out) this.sql.exec('UPDATE events SET data = ?, out = ? WHERE seq = ?', d, o, r.seq); }
    }
  }
  get(k) { return one(this.sql.exec('SELECT json FROM meta WHERE k = ?', k)); }
  set(k, v) { this.sql.exec('INSERT OR REPLACE INTO meta (k, json) VALUES (?, ?)', k, JSON.stringify(v)); }
  addHour(at, v) { this.sql.exec('INSERT OR REPLACE INTO hours (at, json) VALUES (?, ?)', at, JSON.stringify(v)); }
  hour(at) { return one(this.sql.exec('SELECT json FROM hours WHERE at <= ? ORDER BY at DESC LIMIT 1', at)); }
  /** Everyone's prices: one a day from `start`, every fourth hour from `fine`, every hour from `from`. Asks for exactly those rows: each one read counts, and takes memory. */
  hours(start, fine, from) {
    const days = []; for (let t = Math.ceil(start / DAY) * DAY; t < from; t += t < fine ? DAY : 4 * HOUR) days.push(t);
    return [...(days.length ? this.sql.exec(`SELECT at, json FROM hours WHERE at IN (${days.join()}) ORDER BY at`) : []), ...this.sql.exec('SELECT at, json FROM hours WHERE at >= ? ORDER BY at', from)].map((r) => ({ at: r.at, ...JSON.parse(r.json) }));
  }
  addSample(at, values) { const all = [...values]; for (let i = 0; i * CHUNK < all.length; i++) this.sql.exec('INSERT OR REPLACE INTO samples (at, part, json) VALUES (?, ?, ?)', at, i, JSON.stringify(all.slice(i * CHUNK, (i + 1) * CHUNK))); }
  samples(from, to) {
    const by = new Map();
    for (const r of this.sql.exec('SELECT at, json FROM samples WHERE at > ? AND at <= ? ORDER BY at, part', from, to)) { if (!by.has(r.at)) by.set(r.at, new Map()); for (const [k, v] of JSON.parse(r.json)) by.get(r.at).set(k, v); }
    return [...by.values()];
  }
  recap(account, checkpoint) { return one(this.sql.exec('SELECT json FROM recaps WHERE account = ? AND checkpoint = ?', account, checkpoint)); }
  recapsOf(account) { return this.sql.exec("SELECT checkpoint FROM recaps WHERE account = ? AND checkpoint <> ''", account).map((r) => r.checkpoint); }
  setRecap(account, checkpoint, v) { this.sql.exec('INSERT OR REPLACE INTO recaps (account, checkpoint, json) VALUES (?, ?, ?)', account, checkpoint, JSON.stringify(v)); }
  /** One piece of a wallet's history, the newest without a number: { part, lines }. */
  wallet(account, part = null) {
    const now = this.open.get(account); if (part == null || part === now?.part) return now;
    const r = this.sql.exec('SELECT json FROM wallets WHERE account = ? AND part = ?', account, part)[0]; return r && { part, lines: JSON.parse(r.json) };
  }
  /** The piece being written. It is stored with its account; once full, for good, by sealWallet. */
  setWallet(account, w) { this.open.set(account, w); }
  sealWallet(account, { part, lines }) { this.sql.exec('INSERT OR REPLACE INTO wallets (account, part, json) VALUES (?, ?, ?)', account, part, JSON.stringify(lines)); }
  starts() { return new Map(this.sql.exec("SELECT account, json FROM recaps WHERE checkpoint = ''").map((r) => [r.account, JSON.parse(r.json)])); }
  setStarts(held) { this.sql.exec("DELETE FROM recaps WHERE checkpoint = ''"); for (const [account, v] of held) this.setRecap(account, '', v); }
  dropSamples(before) { this.sql.exec('DELETE FROM samples WHERE at < ?', before); }
}

/** node:sqlite behind the same small interface (tests and local tools). Counts written rows. */
export function nodeSql(db) {
  const cache = new Map();
  const sql = {
    written: 0, failNext: false,
    exec(q, ...p) {
      if (!cache.has(q)) cache.set(q, db.prepare(q));
      const st = cache.get(q);
      if (/^SELECT/.test(q)) return st.all(...p).map((r) => ({ ...r }));
      if (sql.failNext && /^INSERT/.test(q)) { sql.failNext = false; throw new Error('disk full'); }
      sql.written += Number(st.run(...p).changes); return [];
    },
    transaction(fn) { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
  return sql;
}

/** The whole market is its events, plus the few things kept beside them. In pages: pass `next` as `after` until it is null. */
export function dump(sql, after = 0, size = 1000) {
  const events = sql.exec('SELECT seq, at, type, by, data, out FROM events WHERE seq > ? ORDER BY seq LIMIT ?', after, size).map((r) => [r.seq, r.at, r.type, r.by, r.data, r.out]);
  return { events, meta: sql.exec('SELECT k, json FROM meta').filter((r) => KEPT.includes(r.k)).map((r) => [r.k, r.json]), next: events.length === size ? events.at(-1)[0] : null };
}
/** Take in one page of a dump. They wait beside the market until the last one is there; the next Service opened on it then replays them. Never over a market people have invested in (the owner has to be logged in, so an account alone doesn't count). */
export function restorePage(sql, { events, meta, next }, first) {
  for (const q of SCHEMA) sql.exec(q);
  if (sql.exec("SELECT seq FROM events WHERE type IN ('pledged', 'order') LIMIT 1").length) throw new OrderError('bad_request', 'This market is not empty: people have invested here.');
  sql.transaction(() => {
    if (first) { sql.exec('DROP TABLE IF EXISTS incoming'); sql.exec(`CREATE TABLE incoming ${EVENTS}`); }
    for (const e of events) sql.exec('INSERT INTO incoming (seq, at, type, by, data, out) VALUES (?, ?, ?, ?, ?, ?)', ...e);
    if (next != null) return;
    for (const t of ['packs', 'meta', 'hours', 'samples', 'recaps', 'wallets']) sql.exec(`DELETE FROM ${t}`);
    sql.exec('DROP TABLE events'); sql.exec('ALTER TABLE incoming RENAME TO events');
    for (const x of meta) sql.exec('INSERT INTO meta (k, json) VALUES (?, ?)', ...x);
  });
}
/** Put a whole dump into an empty store. */
export const restore = (sql, data) => restorePage(sql, { ...data, next: null }, true);
