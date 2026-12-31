// The one Durable Object that runs the market: src/service.mjs with this object's storage, alarms and open sockets.
import { DurableObject } from 'cloudflare:workers';
import { Service } from '../src/service.mjs';
import { restorePage } from '../src/store.mjs';
import { OrderError } from '../src/engine/state.mjs';
import { configureSeason } from '../src/engine/params.mjs';
import { fillWithCrowd } from './dev.js';

const CALLS = new Set(['market', 'stock', 'team', 'boards', 'profile', 'recap', 'mine', 'share', 'me', 'quote', 'order', 'pledge', 'admin', 'events', 'backup', 'restore']);
// Cloudflare's free plan stops these at a daily limit (shared with the owner's other sites) and the market with them
const LIMITS = { calls: [100_000, 'requests'], rows: [100_000, 'rows written'], reads: [5_000_000, 'rows read'] }, WARN = 0.7;
// what one account may write: 120 actions at once, then one every 15 seconds
const WRITES = new Set(['order', 'pledge', 'share']), BURST = 120, REFILL = 15_000;
const STATUS = { bad_request: 400, login: 401, frozen: 403, busy: 429 };

export class Market extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.skew = 0; this.saved = 0; this.spent = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // answered without waking the market
    ctx.blockConcurrencyWhile(async () => { const dates = await ctx.storage.get('season'); this.usage = await ctx.storage.get('usage'); if (dates) configureSeason(dates); this.#open(); await this.wake(); });
  }
  #open() {
    const sql = { exec: (q, ...p) => { const c = this.ctx.storage.sql.exec(q, ...p), rows = [...c]; this.#count('rows', c.rowsWritten); this.#count('reads', c.rowsRead); return rows; }, transaction: (fn) => this.ctx.storage.transactionSync(fn) };
    this.service = new Service({ sql, alert: (t) => this.#alert(t), now: () => Date.now() + this.skew, send: (m) => { const s = JSON.stringify(m); for (const ws of this.ctx.getWebSockets()) { try { ws.send(s); } catch { /* closing */ } } } });
  }
  /** Do what is due. If that fails, people can still look at the market, and it is tried again in five minutes. */
  async wake() {
    let next; try { next = this.service.tick(); this.failed = false; } catch (e) { console.error('tick', e.stack); if (!this.failed) this.#alert(`The market's clock is stuck: ${e.message}. Trying again every 5 minutes.`); this.failed = true; next = Date.now() + 300_000; }
    if (next != null) await this.ctx.storage.setAlarm(next);
    this.#soon(); this.#keep();
  }
  async alarm() { await this.wake(); }
  /** Every 15 minutes (cron): read the calendar's rosters. If it doesn't answer, nothing changes. */
  async poll() {
    try {
      const res = this.env.ROSTERS_URL && (await fetch(this.env.ROSTERS_URL, { signal: AbortSignal.timeout(10_000) }));
      if (res?.ok) this.service.setRosters((await res.json()).teams);
    } catch (e) { console.error('rosters', e.message); }
    await this.wake();
  }
  #count(kind, n) {
    const day = new Date().toISOString().slice(0, 10), [limit, what] = LIMITS[kind];
    if (this.usage?.day !== day) this.usage = { day, calls: 0, rows: 0, reads: 0, warned: [] };
    this.usage[kind] += n;
    if (this.usage[kind] >= limit * WARN && !this.usage.warned.includes(kind)) { this.usage.warned.push(kind); this.#alert(`Cloudflare free plan: ${this.usage[kind].toLocaleString('en')} ${what} today, the limit is ${limit.toLocaleString('en')}. Time to upgrade.`); }
  }
  /** The counts outlive the object, which sleeps whenever nothing happens; saved at most once a minute. */
  #keep() { if (Date.now() - this.saved > 60_000) { this.saved = Date.now(); this.#count('rows', 1); this.ctx.storage.put('usage', this.usage); } }
  /** One account can't use up everyone's writes. */
  #mayWrite(id) {
    const now = Date.now(), free = Math.max(this.spent.get(id) || 0, now - BURST * REFILL) + REFILL; // when the account would be back to nothing used
    if (free > now) return false;
    if (this.spent.size > 5000) for (const [k, t] of this.spent) if (t <= now - BURST * REFILL) this.spent.delete(k);
    this.spent.set(id, free); return true;
  }
  /** A message to the owner's Discord webhook. */
  #alert(text) { console.warn('ALERT', text); if (this.env.ALERT_WEBHOOK) this.ctx.waitUntil(fetch(this.env.ALERT_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }) }).catch(() => {})); }
  /** Prices go out at most once a second. */
  #soon() { if (!this.service.dirty.size || this.timer) return; this.timer = setTimeout(() => { this.timer = null; this.service.flush(); }, 1000); }

  login(a) { this.service.login(a); }
  /** One API call: { status, body }. `requests`: how many the Worker has answered since it last asked. */
  call(requests, name, ...args) {
    this.#count('calls', requests);
    if (!CALLS.has(name)) return { status: 404, body: { error: 'not_found', message: 'Not found.' } };
    if (WRITES.has(name) && !this.#mayWrite(args[0])) return { status: STATUS.busy, body: { error: 'busy', message: 'That was a lot of orders. Try again in a moment.' } };
    this.#keep();
    try { const body = name === 'restore' ? this.#restore(...args) : name === 'admin' && args[0] === 'usage' ? { ...this.usage, limits: Object.fromEntries(Object.entries(LIMITS).map(([k, [n]]) => [k, n])), sockets: this.ctx.getWebSockets().length } : this.service[name](...args); this.#soon(); return { status: 200, body }; } catch (e) {
      if (!(e instanceof OrderError)) { console.error(name, e.stack); return { status: 500, body: { error: 'broken', message: 'Something broke on our side. Nothing was traded.' } }; }
      return { status: STATUS[e.code] || 409, body: { error: e.code, message: e.message, ...(e.stockId ? { stockId: e.stockId } : {}), ...(e.max != null ? { max: e.max > 1 ? Math.floor(e.max / 1e4) / 100 : e.max } : {}) } };
    }
  }
  /** One page of a backup (scripts/restore.mjs), into a market nobody has invested in yet. Never over a used one. */
  #restore(page) {
    if (!Array.isArray(page?.events) || !page.events.length || !Array.isArray(page.meta)) throw new OrderError('bad_request', 'Needs a page of a backup.');
    restorePage(this.service.sql, page, Boolean(page.first));
    if (page.next != null) return { ok: true, more: true };
    this.#open();
    return { ok: true, events: this.service.lastSeq, accounts: this.service.m.accounts.size, ...this.service.admin('verify') };
  }
  async fetch() { this.#count('calls', 1); const [client, server] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(server); return new Response(null, { status: 101, webSocket: client }); }
  webSocketMessage() { /* nothing to say to the market; pings are answered above */ }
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
