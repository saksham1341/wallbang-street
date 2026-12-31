// The one Durable Object that runs the market: src/service.mjs with this object's storage, alarms and open sockets.
import { DurableObject } from 'cloudflare:workers';
import { Service } from '../src/service.mjs';
import { OrderError } from '../src/engine/state.mjs';
import { configureSeason } from '../src/engine/params.mjs';
import { fillWithCrowd } from './dev.js';

const CALLS = new Set(['market', 'stock', 'team', 'boards', 'profile', 'me', 'quote', 'order', 'pledge']);
const STATUS = { bad_request: 400, login: 401, frozen: 403 };

export class Market extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.skew = 0;
    ctx.blockConcurrencyWhile(async () => { const dates = await ctx.storage.get('season'); if (dates) configureSeason(dates); this.#open(); await this.wake(); });
  }
  #open() {
    const sql = { exec: (q, ...p) => [...this.ctx.storage.sql.exec(q, ...p)], transaction: (fn) => this.ctx.storage.transactionSync(fn) };
    this.service = new Service({ sql, now: () => Date.now() + this.skew, send: (m) => { const s = JSON.stringify(m); for (const ws of this.ctx.getWebSockets()) { try { ws.send(s); } catch { /* closing */ } } } });
  }
  async wake() { const next = this.service.tick(); if (next != null) await this.ctx.storage.setAlarm(next); this.#soon(); }
  async alarm() { await this.wake(); }
  /** Prices go out at most once a second. */
  #soon() { if (!this.service.dirty.size || this.timer) return; this.timer = setTimeout(() => { this.timer = null; this.service.flush(); }, 1000); }

  login(a) { this.service.login(a); }
  /** One API call: { status, body }. */
  call(name, ...args) {
    if (!CALLS.has(name)) return { status: 404, body: { error: 'not_found', message: 'Not found.' } };
    try { const body = this.service[name](...args); this.#soon(); return { status: 200, body }; } catch (e) {
      if (!(e instanceof OrderError)) { console.error(name, e.stack); return { status: 500, body: { error: 'broken', message: 'Something broke on our side. Nothing was traded.' } }; }
      return { status: STATUS[e.code] || 409, body: { error: e.code, message: e.message, ...(e.stockId ? { stockId: e.stockId } : {}), ...(e.max != null ? { max: e.max > 1 ? Math.floor(e.max / 1e4) / 100 : e.max } : {}) } };
    }
  }
  async fetch() { const [client, server] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(server); return new Response(null, { status: 101, webSocket: client }); }
  webSocketMessage(ws, m) { if (m === 'ping') ws.send('pong'); }
  webSocketClose(ws) { try { ws.close(1000, 'bye'); } catch { /* closed */ } }

  /** Local testing only (worker/index.js lets nobody else in): start over in a given phase with a made-up crowd. */
  async dev({ phase = 'live', teams, crowd = 60 }) {
    const dates = fillWithCrowd.dates(phase, Date.now()); configureSeason(dates);
    await this.ctx.storage.deleteAll(); await this.ctx.storage.put('season', dates); this.#open();
    fillWithCrowd(this.service, { phase, teams, crowd, clock: (t) => { this.skew = t - Date.now(); }, dates });
    this.skew = 0; this.service.memo.clear(); await this.wake();
    return { phase: this.service.phase, accounts: this.service.m.accounts.size };
  }
}
