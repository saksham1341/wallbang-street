// Sending an order exactly once, and quoting without mixing up answers. No DOM here, so it can be tested.

export const newId = () => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** One order form's sender. After a lost connection nobody knows whether the order went through, so the very same
    order (same clientId, same body) is sent again until the server gives a real answer. */
export class OrderSender {
  constructor(post, makeId = newId) { Object.assign(this, { post, makeId, unsure: null, busy: false }); }
  async send(body) {
    if (this.busy) return null;
    const order = this.unsure || { ...body, clientId: this.makeId() };
    this.busy = true;
    try { const answer = await this.post(order); this.unsure = null; return answer; } catch (e) { this.unsure = e.network ? order : null; throw e; } finally { this.busy = false; }
  }
}

/** Runs `ask` a moment after the last change, and drops answers that a newer change has overtaken. */
export class Quoter {
  constructor(ask, show, wait = 280) { Object.assign(this, { ask, show, wait, turn: 0, timer: null }); }
  change(body) {
    const turn = ++this.turn; clearTimeout(this.timer);
    if (!body) return;
    this.timer = setTimeout(async () => {
      let answer, error;
      try { answer = await this.ask(body); } catch (e) { error = e; }
      if (turn === this.turn) this.show(answer, error, body);
    }, this.wait);
  }
  stop() { this.turn += 1; clearTimeout(this.timer); }
}
