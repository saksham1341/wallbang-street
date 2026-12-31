// Talking to the server: JSON calls and the live price socket.

/** Errors carry the API's { error, message, max, stockId }. `network` means no real answer came back. */
export class ApiError extends Error {
  constructor(body, { network = false, status = 0 } = {}) { super(body.message); Object.assign(this, { code: body.error, max: body.max, stockId: body.stockId, network, status }); }
}
async function call(url, opts = {}) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 20_000);
  let res, body;
  try { res = await fetch(url, { credentials: 'same-origin', ...opts, signal: stop.signal }); body = await res.json(); } catch {
    throw new ApiError({ error: 'network', message: 'Can’t reach the market. Check your connection.' }, { network: true, status: res?.status });
  } finally { clearTimeout(timer); }
  if (!res.ok) throw new ApiError({ error: 'broken', message: 'Something went wrong. Try again.', ...body }, { status: res.status });
  return body;
}
export const get = (url) => call(url);
export const post = (url, body) => call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Live prices. Reconnects by itself, waiting longer each time; sleeps while the tab stays hidden, to cost the server nothing. */
export class Live {
  constructor({ onPrices, onState }) {
    Object.assign(this, { onPrices, onState, wanted: false, tries: 0, ws: null, wasOpen: false });
    document.addEventListener('visibilitychange', () => {
      clearTimeout(this.sleep);
      if (document.hidden) this.sleep = setTimeout(() => this.#drop(), 5 * 60_000); else if (this.wanted && !this.ws) this.#open();
    });
    addEventListener('online', () => { if (this.wanted && !this.ws) { this.tries = 0; this.#open(); } });
    addEventListener('offline', () => { if (this.wanted) { this.#drop(); this.onState('lost'); this.#later(); } });
  }
  start() { if (!this.wanted) { this.wanted = true; this.#open(); } }
  stop() { this.wanted = false; this.#drop(); }
  #drop() { const ws = this.ws; this.ws = null; clearTimeout(this.retry); clearInterval(this.beat); if (ws) { ws.onclose = ws.onmessage = ws.onopen = null; ws.close(); } }
  #later() { clearTimeout(this.retry); if (this.wanted && !document.hidden) this.retry = setTimeout(() => this.#open(), Math.min(60_000, 1000 * 2 ** this.tries++) * (0.6 + Math.random() * 0.8)); }
  #open() {
    this.#drop();
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`);
    let heard = Date.now();
    const lost = () => { this.#drop(); this.onState('lost'); this.#later(); };
    ws.onopen = () => { const again = this.wasOpen; this.tries = 0; this.wasOpen = true; heard = Date.now(); this.onState('open', again); };
    ws.onmessage = (e) => { heard = Date.now(); if (e.data === 'pong') return; let m; try { m = JSON.parse(e.data); } catch { return; } if (m.type === 'prices') this.onPrices(m); };
    ws.onclose = lost;
    // a quiet connection is checked every 90 seconds, so a dead one is noticed
    this.beat = setInterval(() => {
      if (document.hidden) { heard = Date.now(); return; }
      if (Date.now() - heard > 200_000) lost(); else if (Date.now() - heard > 80_000 && ws.readyState === 1) ws.send('ping');
    }, 90_000);
  }
}
