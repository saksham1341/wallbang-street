// SQLite storage for the market: one JSON row per record, plus a permanent trade log. `sql` is { exec, transaction }.
import { newMarket, reindex, TABLES, scalars } from './engine/state.mjs';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS recs (tbl TEXT, id TEXT, json TEXT NOT NULL, PRIMARY KEY (tbl, id)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, json TEXT NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY, at INTEGER, account TEXT, stock TEXT, team TEXT, side TEXT, n INTEGER, coins INTEGER, fee INTEGER, before REAL, after REAL, reason TEXT)',
  'CREATE TABLE IF NOT EXISTS hours (at INTEGER PRIMARY KEY, json TEXT NOT NULL)', // { prices: { stock: price }, teams: { team: index } }
  'CREATE TABLE IF NOT EXISTS samples (at INTEGER, part INTEGER, json TEXT NOT NULL, PRIMARY KEY (at, part)) WITHOUT ROWID', // [[account, value]]
];
const one = (rows) => (rows[0] ? JSON.parse(rows[0].json) : undefined);
const CHUNK = 500;

export class Store {
  constructor(sql) { this.sql = sql; for (const q of SCHEMA) sql.exec(q); }
  load(params) {
    const top = this.get('market'), m = newMarket({ params });
    if (top) Object.assign(m, top);
    for (const { tbl, id, json } of this.sql.exec('SELECT tbl, id, json FROM recs')) if (TABLES.includes(tbl)) m[tbl].set(id, JSON.parse(json));
    return reindex(m);
  }
  /** One order's changes, all or nothing. */
  save(m, changes, fills = [], at = 0, extra = {}) {
    this.sql.transaction(() => {
      for (const t of TABLES) for (const [id, rec] of changes[t]) {
        if (rec) this.sql.exec('INSERT OR REPLACE INTO recs (tbl, id, json) VALUES (?, ?, ?)', t, id, JSON.stringify(rec));
        else this.sql.exec('DELETE FROM recs WHERE tbl = ? AND id = ?', t, id);
      }
      this.set('market', scalars(m));
      for (const [k, v] of Object.entries(extra)) this.set(k, v);
      for (const f of fills) this.sql.exec('INSERT INTO trades (at, account, stock, team, side, n, coins, fee, before, after, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', at, f.accountId, f.stockId, f.teamId, f.side, f.n, f.coins, f.fee, f.priceBefore, f.priceAfter, f.reason);
    });
  }
  get(k) { return one(this.sql.exec('SELECT json FROM meta WHERE k = ?', k)); }
  set(k, v) { this.sql.exec('INSERT OR REPLACE INTO meta (k, json) VALUES (?, ?)', k, JSON.stringify(v)); }
  lastTrades(n) { return this.sql.exec('SELECT * FROM trades ORDER BY id DESC LIMIT ?', n).reverse(); }
  addHour(at, v) { this.sql.exec('INSERT OR REPLACE INTO hours (at, json) VALUES (?, ?)', at, JSON.stringify(v)); }
  hour(at) { return one(this.sql.exec('SELECT json FROM hours WHERE at <= ? ORDER BY at DESC LIMIT 1', at)); }
  /** Hourly points of one player or team since `from`, daily ones before it. */
  points(kind, id, from) {
    return this.sql.exec('SELECT at, json FROM hours WHERE at >= ? OR at % 86400000 = 0 ORDER BY at', from).map((r) => [r.at, JSON.parse(r.json)[kind][id]]).filter(([, v]) => v != null);
  }
  addSample(at, values) { const all = [...values]; for (let i = 0; i * CHUNK < all.length; i++) this.sql.exec('INSERT OR REPLACE INTO samples (at, part, json) VALUES (?, ?, ?)', at, i, JSON.stringify(all.slice(i * CHUNK, (i + 1) * CHUNK))); }
  samples(from, to) {
    const by = new Map();
    for (const r of this.sql.exec('SELECT at, json FROM samples WHERE at > ? AND at <= ? ORDER BY at, part', from, to)) { if (!by.has(r.at)) by.set(r.at, new Map()); for (const [k, v] of JSON.parse(r.json)) by.get(r.at).set(k, v); }
    return [...by.values()];
  }
  renameStock(was, now) {
    this.sql.transaction(() => {
      this.sql.exec('UPDATE trades SET stock = ? WHERE stock = ?', now, was);
      for (const r of this.sql.exec('SELECT at, json FROM hours')) { const v = JSON.parse(r.json); if (was in v.prices) { v.prices[now] = v.prices[was]; delete v.prices[was]; this.addHour(r.at, v); } }
    });
  }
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

const DUMP = { recs: ['tbl', 'id', 'json'], meta: ['k', 'json'], trades: ['id', 'at', 'account', 'stock', 'team', 'side', 'n', 'coins', 'fee', 'before', 'after', 'reason'], hours: ['at', 'json'], samples: ['at', 'part', 'json'] };
/** Everything stored, as plain rows. */
export const dump = (sql) => Object.fromEntries(Object.entries(DUMP).map(([t, cols]) => [t, sql.exec(`SELECT ${cols.join(', ')} FROM ${t}`).map((r) => cols.map((c) => r[c]))]));
/** Put a dump into an empty store. */
export function restore(sql, data) {
  for (const q of SCHEMA) sql.exec(q);
  if (sql.exec('SELECT id FROM recs LIMIT 1').length) throw new Error('This store is not empty.');
  sql.transaction(() => { for (const [t, cols] of Object.entries(DUMP)) for (const row of data[t]) sql.exec(`INSERT OR REPLACE INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...row); });
}
