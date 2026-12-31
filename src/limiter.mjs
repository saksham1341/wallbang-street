// How much one account may write. Rows written are the scarcest thing on Cloudflare's free plan, and all accounts share them.
const NORMAL = { burst: 120, refill: 60_000 }, TIGHT = { burst: 15, refill: 600_000 }; // tight: the day's rows are running out
export class Limiter {
  /** `kept`: what save() was last given. It is saved now and then, so that a restart doesn't hand out a new burst. */
  constructor(kept, save) { this.used = new Map(kept || []); this.save = save; }
  /** May this account write now? Counts it if so. */
  take(id, now, tight = false) {
    const { burst, refill } = tight ? TIGHT : NORMAL, was = this.used.get(id), left = was ? Math.max(0, was[0] - (now - was[1]) / refill) : 0;
    if (left + 1 > burst) return false;
    this.used.set(id, [left + 1, now]);
    if (Math.floor((left + 1) / 30) > Math.floor(left / 30)) {
      for (const [k, [n, at]] of this.used) if (n - (now - at) / NORMAL.refill <= 0) this.used.delete(k);
      this.save([...this.used].filter(([, [n]]) => n >= 20));
    }
    return true;
  }
}
