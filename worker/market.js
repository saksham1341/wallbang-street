// The one Durable Object that runs the market: src/service.mjs with this object's storage, alarms and open sockets.
import { DurableObject } from 'cloudflare:workers';
import { Service } from '../src/service.mjs';
import { restore } from '../src/store.mjs';
import { OrderError } from '../src/engine/state.mjs';
import { configureSeason } from '../src/engine/params.mjs';
import { fillWithCrowd } from './dev.js';

const CALLS = new Set(['market', 'stock', 'team', 'boards', 'profile', 'recap', 'mine', 'share', 'me', 'quote', 'order', 'pledge', 'admin', 'events', 'backup', 'restore']);
// Cloudflare's free plan stops a kind of operation at 100,000 a day (requests are shared with the owner's other sites)
const FREE = 100_000, WARN = 0.7;
const STATUS = { bad_request: 400, login: 401, frozen: 403 };

export class Market extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.skew = 0;
    ctx.blockConcurrencyWhile(async () => { const dates = await ctx.storage.get('season'); this.usage = await ctx.storage.get('usage'); if (dates) configureSeason(dates); this.#open(); await this.wake(); });
  }
  #open() {
    const sql = { exec: (q, ...p) => { const c = this.ctx.storage.sql.exec(q, ...p), rows = [...c]; this.#count('rows', c.rowsWritten); return rows; }, transaction: (fn) => this.ctx.storage.transactionSync(fn) };
    this.service = new Service({ sql, alert: (t) => this.#alert(t), now: () => Date.now() + this.skew, send: (m) => { const s = JSON.stringify(m); for (const ws of this.ctx.getWebSockets()) { try { ws.send(s); } catch { /* closing */ } } } });
  }
  async wake() { const next = this.service.tick(); if (next != null) await this.ctx.storage.setAlarm(next); this.#soon(); }
  async alarm() { await this.wake(); }
  /** Every 15 minutes (cron): read the calendar's rosters. If it doesn't answer, nothing changes. */
  async poll() {
    try {
      const res = this.env.ROSTERS_URL && (await fetch(this.env.ROSTERS_URL, { signal: AbortSignal.timeout(10_000) }));
      if (res?.ok) this.service.setRosters((await res.json()).teams);
    } catch (e) { console.error('rosters', e.message); }
    await this.ctx.storage.put('usage', this.usage);
    await this.wake();
  }
  #count(kind, n) {
    const day = new Date().toISOString().slice(0, 10);
    if (this.usage?.day !== day) this.usage = { day, rows: 0, calls: 0, warned: [] };
    this.usage[kind] += n;
    if (this.usage[kind] >= FREE * WARN && !this.usage.warned.includes(kind)) { this.usage.warned.push(kind); this.#alert(`Cloudflare free plan: ${this.usage[kind].toLocaleString('en')} ${kind === 'rows' ? 'rows written' : 'requests reached the market'} today, the limit is ${FREE.toLocaleString('en')}. Time to upgrade.`); }
  }
  /** A message to the owner's Discord webhook. */
  #alert(text) { console.warn('ALERT', text); if (this.env.ALERT_WEBHOOK) this.ctx.waitUntil(fetch(this.env.ALERT_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }) }).catch(() => {})); }
  /** Prices go out at most once a second. */
  #soon() { if (!this.service.dirty.size || this.timer) return; this.timer = setTimeout(() => { this.timer = null; this.service.flush(); }, 1000); }

  login(a) { this.service.login(a); }
  /** One API call: { status, body }. */
  call(name, ...args) {
    if (!CALLS.has(name)) return { status: 404, body: { error: 'not_found', message: 'Not found.' } };
    this.#count('calls', 1);
    try { const body = name === 'restore' ? this.#restore(...args) : name === 'admin' && args[0] === 'usage' ? { ...this.usage, limit: FREE, sockets: this.ctx.getWebSockets().length } : this.service[name](...args); this.#soon(); return { status: 200, body }; } catch (e) {
      if (!(e instanceof OrderError)) { console.error(name, e.stack); return { status: 500, body: { error: 'broken', message: 'Something broke on our side. Nothing was traded.' } }; }
      return { status: STATUS[e.code] || 409, body: { error: e.code, message: e.message, ...(e.stockId ? { stockId: e.stockId } : {}), ...(e.max != null ? { max: e.max > 1 ? Math.floor(e.max / 1e4) / 100 : e.max } : {}) } };
    }
  }
  /** Put a backup (scripts/restore.mjs) into a market nobody has joined yet. Never over a used one. */
  #restore(data) {
    if (this.service.m.accounts.size || !Array.isArray(data?.events) || !data.events.length || !Array.isArray(data.meta)) throw new OrderError('bad_request', 'Needs a backup, and a market nobody has joined yet.');
    this.ctx.storage.transactionSync(() => { for (const t of ['events', 'recs', 'meta', 'hours', 'samples', 'recaps']) this.ctx.storage.sql.exec(`DELETE FROM ${t}`); restore(this.service.sql, data); });
    this.#open();
    return { ok: true, events: this.service.lastSeq, accounts: this.service.m.accounts.size, ...this.service.admin('verify') };
  }
  async fetch() { this.#count('calls', 1); const [client, server] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(server); return new Response(null, { status: 101, webSocket: client }); }
  webSocketMessage(ws, m) { if (m === 'ping') ws.send('pong'); }
  webSocketClose(ws) { try { ws.close(1000, 'bye'); } catch { /* closed */ } }

  /** Local testing only (worker/index.js lets nobody else in): start over in a given phase with a made-up crowd. */
  async dev({ phase = 'live', teams, crowd = 60, dates = fillWithCrowd.dates(phase, Date.now()) }) {
    configureSeason(dates);
    await this.ctx.storage.deleteAll(); await this.ctx.storage.put('season', dates); this.#open();
    fillWithCrowd(this.service, { phase, teams, crowd, clock: (t) => { this.skew = t - Date.now(); }, dates });
    this.skew = 0; this.service.memo.clear(); await this.wake();
    return { phase: this.service.phase, accounts: this.service.m.accounts.size };
  }
}
