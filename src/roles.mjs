// Discord roles from the market. Only what may be public: that someone plays, never what they hold.
import { accountOf } from './engine/state.mjs';

const ROLES = ['investor', 'ipo'], AT_ONCE = 15, GONE = 10007; // Discord's code for "not in this server"

/** The roles the person with this login should have now. `ipo` can be lost until the IPO ends, then it is settled for good. */
export function wanted(m, login) {
  const id = accountOf(m, login), a = m.accounts.get(id); if (!a || a.excluded) return [];
  const pledged = Boolean(m.pledgesOf.get(id)?.size), ipo = m.phase === 'ipo' ? pledged : Boolean(a.ipo);
  return ROLES.filter((r) => (r === 'investor' ? pledged || Boolean(m.legsOf.get(id)?.size) : ipo));
}

/** Keeps people's roles in the server as the market says. `call(method, path)` asks Discord: { status, code }. `state`: { have: { id: [role] }, after } as last saved. */
export class Roles {
  constructor({ call, ids, state, save, market }) { Object.assign(this, { call, ids, save, market, have: state?.have || {}, after: state?.after || '', outside: new Set(), queue: Promise.resolve() }); }
  #due(id) { return /^\d{17,20}$/.test(id) && wanted(this.market(), id).join() !== (this.have[id] || []).join(); }
  /** One person's roles may have changed (they traded), or they just joined the server (`joined`): what they had there is gone. */
  check(id, joined = false) {
    if (joined) { this.outside.delete(id); delete this.have[id]; }
    return this.outside.has(id) || !this.#due(id) ? this.queue : this.#run([id]);
  }
  /** Everyone whose roles are not right yet, some at a time; the next call goes on from there. */
  sweep() {
    this.outside.clear();
    const due = [...this.market().accounts.keys()].filter((id) => this.#due(id)).sort(), i = due.findIndex((id) => id > this.after), from = i < 0 ? 0 : i;
    const some = [...due.slice(from), ...due.slice(0, from)].slice(0, AT_ONCE);
    return some.length ? this.#run(some, true) : this.queue;
  }
  /** One after the other, never two at once. */
  #run(list, sweep = false) { return (this.queue = this.queue.then(() => this.#set(list, sweep)).catch((e) => console.error('roles', e.message))); }
  async #set(list, sweep) {
    let changed = false;
    for (const id of list) {
      const has = new Set(this.have[id] || []), want = wanted(this.market(), id); let stop = false;
      for (const r of ROLES) {
        if (want.includes(r) === has.has(r)) continue;
        const { status, code } = await this.call(want.includes(r) ? 'PUT' : 'DELETE', `/guilds/${this.ids.guild}/members/${id}/roles/${this.ids[r]}`);
        if (code === GONE) { this.outside.add(id); has.clear(); changed ||= Boolean(this.have[id]); break; }
        if (status >= 300) { console.error('roles', status, code); stop = true; break; } // busy or not allowed: later
        if (want.includes(r)) has.add(r); else has.delete(r);
        changed = true;
      }
      if (has.size) this.have[id] = ROLES.filter((r) => has.has(r)); else delete this.have[id];
      if (sweep && this.after !== id) { this.after = id; changed = true; }
      if (stop) break;
    }
    if (changed) await this.save({ have: this.have, after: this.after });
  }
}

/** Who joined the server since `since`, from the welcome messages in a channel. */
export const joiners = (messages, since) => (Array.isArray(messages) ? messages : []).filter((x) => x.type === 7 && Date.parse(x.timestamp) >= since).map((x) => x.author?.id).filter(Boolean);
