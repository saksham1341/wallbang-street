// The running market: engine + storage + clock. Everything the API answers comes from here, in whole coins and plain shares.
import { U, price, sellQuote, coverCost } from './engine/curve.mjs';
import { transact, edit, put, drop, addStock, addTeam, addAccount, accountLegs, OrderError } from './engine/state.mjs';
import { trade, quote, liquidationPrice } from './engine/trade.mjs';
import { indexLevel, rebase } from './engine/basket.mjs';
import { setPledge, closeIpo, openTrading, closeListings } from './engine/ipo.mjs';
import { accountValue, sampleValues, board } from './engine/value.mjs';
import { season as S } from './engine/params.mjs';
import { Store, dump } from './store.mjs';
import { diffRosters, observe, startSwap, dueSwaps, runSlice, cancelSwap } from './engine/swap.mjs';
import { validateLaunch } from './rosters.mjs';

const HOUR = 36e5, DAY = 864e5, KEEP_TRADES = 3000, TOP = 100;
const coins = (x) => Math.round(x / 1e4) / 100; // millionths to coins with cents
const bad = (msg) => { throw new OrderError('bad_request', msg); };

export class Service {
  constructor({ sql, now = Date.now, send = () => {}, alert = () => {}, params }) {
    Object.assign(this, { now, send, alert, sql, params, store: new Store(sql), dirty: new Set() });
    this.reload();
  }
  reload() {
    this.m = this.store.load(this.params); this.m.season ??= S.id;
    this.log = this.store.lastTrades(KEEP_TRADES).map((t) => ({ at: t.at, accountId: t.account, stockId: t.stock, teamId: t.team, side: t.side, n: t.n, coins: t.coins, fee: t.fee, priceBefore: t.before, priceAfter: t.after, reason: t.reason }));
    this.closed = this.store.get('closed') || []; // finished checkpoints: [{ id, name, rows }]
    this.lastHour = this.store.get('lastHour') || 0;
    this.roster = { pending: {}, paused: false, aliases: {}, ...this.store.get('roster') };
    for (const [id, at] of Object.entries(this.store.get('closes') || {})) { const c = S.checkpoints.find((x) => x.id === id); if (c) c.closesAt = at; }
    this.memo = new Map();
  }
  /** Change the market and store it; if storing fails, nothing happened. */
  #do(fn, extra) {
    const { result, changes } = transact(this.m, fn), now = this.now(), fills = [...(result?.fills || []), ...(result?.forced || [])];
    try { this.store.save(this.m, changes, fills, now, extra?.() || {}); } catch (e) { this.reload(); throw e; }
    for (const f of fills) this.log.push({ at: now, ...f });
    if (this.log.length > KEEP_TRADES * 1.2) this.log = this.log.slice(-KEEP_TRADES);
    for (const id of changes.stocks.keys()) this.dirty.add(id);
    this.memo.clear();
    return result;
  }
  #memo(key, ms, make) { const t = this.now(), hit = this.memo.get(key); if (hit && t - hit.t < ms && t >= hit.t) return hit.v; const v = make(); this.memo.set(key, { t, v }); return v; }

  // ---- setting up
  /** The launch list: teams with their players. */
  seed(teams) {
    this.#do(() => {
      for (const t of teams) {
        for (const p of t.players) addStock(this.m, { id: p.id, name: p.name, teamId: t.team });
        addTeam(this.m, { id: t.team, name: t.team, region: t.region, members: t.players.map((p) => p.id) });
      }
    });
  }
  /** The source's current rosters (every 15 minutes). First time: the launch list. During the IPO they apply at once, later as swaps. */
  setRosters(source) {
    if (!Array.isArray(source) || !source.length || !source.every((t) => t && typeof t.team === 'string' && Array.isArray(t.players))) return;
    const m = this.m, R = this.roster, now = this.now(), P = m.params;
    const teams = source.map((t) => ({ ...t, players: t.players.map((p) => ({ ...p, id: R.aliases[p.id] ?? p.id })) }));
    if (!m.stocks.size) {
      const { problems } = validateLaunch(teams);
      if (problems.length) this.alert(`The player list can't be used yet: ${problems.slice(0, 5).join(' ')}`); else this.seed(teams);
      return;
    }
    const ids = teams.flatMap((t) => t.players.map((p) => p.id));
    if (new Set(ids).size !== ids.length) { if (!R.warned) this.alert('A roster update lists a player twice. Ignored.'); R.warned = true; return; }
    R.warned = false;
    const renamed = teams.flatMap((t) => t.players).filter((p) => m.stocks.has(p.id) && m.stocks.get(p.id).name !== p.name && !Object.values(R.aliases).includes(p.id));
    if (renamed.length) this.#do(() => { for (const p of renamed) edit(m, 'stocks', p.id).name = p.name; });
    if (m.phase === 'ipo') return this.#followSource(teams);
    if (m.phase !== 'live') return;

    const d = diffRosters(m, teams), all = new Map();
    for (const s of d.swaps) all.set(`swap|${s.teamId}|${s.outId}|${s.inPlayer.id}`, () => startSwap(m, s, now));
    for (const j of d.joins) all.set(`join|${j.teamId}|${j.player.id}`, () => this.#join(j, now));
    for (const t of d.teams) all.set(`team|${t.team}`, () => this.#list(t, now));
    const running = new Set();
    for (const w of [...m.swaps.values()]) if (w.status === 'running') { const k = `swap|${w.teamId}|${w.outId}|${w.inId}`; if (all.has(k)) running.add(k); else this.#do(() => cancelSwap(m, w.id)); }
    for (const k of running) all.delete(k);
    for (const j of d.joins) if (m.stocks.get(j.player.id)?.closesAt) all.delete(`join|${j.teamId}|${j.player.id}`); // in its IPO already
    const { pending, ready } = observe(R.pending, [...all.keys()], now, P.swapHoldHours * HOUR);
    const changing = new Set(ready.filter((k) => k.startsWith('swap|')).map((k) => k.split('|')[1]));
    if (changing.size > P.swapMaxTeams && !R.allowMany && !R.paused) { R.paused = true; this.alert(`Roster swaps are paused: ${changing.size} teams changed at once (${[...changing].slice(0, 10).join(', ')}). Check the wiki, then resume.`); }
    for (const k of ready) if (!R.paused || !k.startsWith('swap|')) { this.#do(all.get(k)); delete pending[k]; }
    if (ready.length && !R.paused) R.allowMany = false;
    if (JSON.stringify(pending) !== JSON.stringify(R.pending) || ready.length) { R.pending = pending; this.store.set('roster', R); }
  }
  #followSource(teams) {
    const m = this.m, changed = teams.filter((t) => t.players.length && t.players.map((p) => p.id).join('|') !== m.teams.get(t.team)?.members.join('|'));
    if (!changed.length) return;
    this.#do(() => {
      for (const t of changed) for (const id of m.teams.get(t.team)?.members || []) if (!t.players.some((p) => p.id === id)) edit(m, 'stocks', id).teamId = null;
      for (const t of changed) {
        for (const p of t.players) if (m.stocks.has(p.id)) edit(m, 'stocks', p.id).teamId = t.team; else addStock(m, { id: p.id, name: p.name, teamId: t.team });
        const members = t.players.map((p) => p.id);
        if (m.teams.has(t.team)) edit(m, 'teams', t.team).members = members; else addTeam(m, { id: t.team, name: t.team, region: t.region, members });
      }
    });
  }
  #list(t, now) {
    const m = this.m, closesAt = now + m.params.listingHours * HOUR;
    for (const p of t.players) if (!m.stocks.has(p.id)) addStock(m, { id: p.id, name: p.name, teamId: t.team, closesAt }); else edit(m, 'stocks', p.id).teamId = t.team;
    addTeam(m, { id: t.team, name: t.team, region: t.region, members: t.players.map((p) => p.id) });
  }
  /** A player for a team's empty place: into the index now if already traded, else once their IPO closes. */
  #join({ teamId, player }, now) {
    const m = this.m;
    if (!m.stocks.has(player.id)) addStock(m, { id: player.id, name: player.name, teamId, closesAt: now + m.params.listingHours * HOUR });
    else { edit(m, 'stocks', player.id).teamId = teamId; rebase(m, teamId, [...m.teams.get(teamId).members, player.id]); }
  }

  // ---- running it
  admin(action, b) {
    const m = this.m, need = (t) => m[t].get(b.id) || bad(`No such ${t.slice(0, -1)}.`);
    const flag = (t, k) => { need(t); this.#do(() => { edit(m, t, b.id)[k] = Boolean(b.on); }); };
    if (action === 'freeze-account') flag('accounts', 'frozen');
    else if (action === 'exclude') flag('accounts', 'excluded');
    else if (action === 'freeze-stock') flag('stocks', 'frozen');
    else if (action === 'relabel') this.#relabel(need('stocks'), String(b.label || '').trim());
    else if (action === 'resume-swaps') { Object.assign(this.roster, { paused: false, allowMany: true }); this.store.set('roster', this.roster); }
    else if (action === 'pause-swaps') { this.roster.paused = true; this.store.set('roster', this.roster); }
    else if (action === 'cancel-swap') { need('swaps'); this.#do(() => cancelSwap(m, b.id)); }
    else if (action === 'add-swap') { const t = m.teams.get(b.team); if (!t?.members.includes(b.out) || !b.in?.id || !b.in?.name || t.members.includes(b.in.id)) bad('Needs team, out (a current player) and in { id, name }.'); this.#do(() => { startSwap(m, { teamId: b.team, outId: b.out, inPlayer: b.in }, this.now()); }); }
    else if (action === 'move-checkpoint') { const c = S.checkpoints.find((x) => x.id === b.id); if (!c || !(b.closesAt > this.now() - 1) || this.closed.some((x) => x.id === c.id)) bad('Needs an open checkpoint and a time to come.'); c.closesAt = b.closesAt; this.store.set('closes', { ...this.store.get('closes'), [b.id]: b.closesAt }); }
    else bad('No such action.');
    this.memo.clear();
    return { ok: true };
  }
  /** Take a player's name out of everything, id included; their stock trades on under the label. */
  #relabel(s, label) {
    const m = this.m, was = s.id;
    if (!label || /[|:]/.test(label) || m.stocks.has(label)) bad('Needs an unused label.');
    const swapId = (x) => (x === was ? label : x);
    this.#do(() => {
      put(m, 'stocks', { ...structuredClone(s), id: label, name: label }); drop(m, 'stocks', was);
      for (const l of [...m.legs.values()].filter((x) => x.stockId === was)) { drop(m, 'legs', l.id); put(m, 'legs', { ...l, stockId: label, id: l.side === 'long' ? `${l.accountId}|${label}|${l.teamId || ''}` : l.id }); }
      for (const p of [...m.pledges.values()].filter((x) => x.split.some(([y]) => y === was))) { drop(m, 'pledges', p.id); const targetId = swapId(p.targetId); put(m, 'pledges', { ...p, targetId, id: `${p.accountId}|${p.target}|${targetId}|${p.teamId && p.target === 'stock' ? p.teamId : ''}`, split: p.split.map(([x, c]) => [swapId(x), c]) }); }
      for (const t of [...m.teams.values()]) if (t.members.includes(was)) edit(m, 'teams', t.id).members = t.members.map(swapId);
      for (const w of [...m.swaps.values()]) if (w.inId === was || w.outId === was) Object.assign(edit(m, 'swaps', w.id), { inId: swapId(w.inId), outId: swapId(w.outId) });
      for (const a of [...m.accounts.values()]) if (JSON.stringify(a.recent || a.dayUse || '').includes(JSON.stringify(was))) Object.assign(edit(m, 'accounts', a.id), { recent: [], dayUse: a.dayUse && { ...a.dayUse, per: Object.fromEntries(Object.entries(a.dayUse.per).map(([k, v]) => [swapId(k), v])) } });
    });
    this.store.renameStock(was, label);
    for (const t of this.log) if (t.stockId === was) t.stockId = label;
    // the source goes on using the old id; it is kept only here, to recognise it
    this.roster.aliases = { ...this.roster.aliases, [was]: label }; this.store.set('roster', this.roster);
  }
  backup() { return dump(this.sql); }

  login({ id, name, avatar = null }) {
    const a = this.m.accounts.get(id);
    if (a && a.name === name && a.avatar === avatar) return;
    this.#do(() => { if (a) Object.assign(edit(this.m, 'accounts', id), { name, avatar }); else addAccount(this.m, { id, name, avatar, createdAt: this.now(), founder: this.m.phase === 'ipo' }); });
  }

  // ---- time
  get phase() { return this.m.phase === 'ipo' && this.now() < S.ipoStart ? 'soon' : this.m.phase; }
  /** Do everything that is due; returns when to be woken next (ms). */
  tick() {
    const m = this.m, now = this.now();
    if (m.phase === 'ipo' && now >= S.ipoEnd && m.stocks.size) this.#do(() => closeIpo(m));
    if (m.phase === 'closed' && now >= S.open) this.#do(() => openTrading(m), () => ({ [`baseline:${S.checkpoints[0].id}`]: [...sampleValues(m)] }));
    if (m.phase === 'live') {
      for (const id of dueSwaps(m, now)) while (m.swaps.get(id)?.status === 'running' && m.swaps.get(id).slices[m.swaps.get(id).done] <= now) this.#do(() => runSlice(m, id, now));
      if ([...m.stocks.values()].some((s) => s.closesAt && s.closesAt <= now)) this.#do(() => closeListings(m, now));
      const hour = Math.floor(now / HOUR) * HOUR;
      if (hour > this.lastHour) {
        this.store.addHour(hour, { prices: Object.fromEntries([...m.stocks.values()].filter((s) => s.status === 'live').map((s) => [s.id, this.#price(s)])), teams: Object.fromEntries([...m.teams.keys()].map((t) => [t, indexLevel(m, t)])) });
        this.store.addSample(hour, sampleValues(m)); this.store.dropSamples(hour - 120 * HOUR);
        this.store.set('lastHour', hour); this.lastHour = hour; this.memo.clear();
      }
      for (const [i, c] of S.checkpoints.entries()) if (now >= c.closesAt && !this.closed.some((x) => x.id === c.id)) this.#closeCheckpoint(i, c);
      if (now >= S.checkpoints.at(-1).closesAt) this.#do(() => { m.phase = 'ended'; });
    }
    const due = m.phase === 'ipo' ? [S.ipoEnd] : m.phase === 'closed' ? [S.open] : m.phase === 'live' ? [(Math.floor(now / HOUR) + 1) * HOUR, ...S.checkpoints.map((c) => c.closesAt), ...[...m.stocks.values()].map((s) => s.closesAt || Infinity), ...[...m.swaps.values()].filter((w) => w.status === 'running').map((w) => w.slices[w.done] ?? Infinity)] : [];
    const next = Math.min(Infinity, ...due.filter((t) => t > now));
    return Number.isFinite(next) ? next : null;
  }
  #excluded() { return new Set([...this.m.accounts.values()].filter((a) => a.excluded).map((a) => a.id)); }
  #closeCheckpoint(i, c) {
    const P = this.m.params, inWindow = this.store.samples(c.closesAt - P.scoreHours * HOUR, c.closesAt), samples = inWindow.length ? inWindow : [sampleValues(this.m)];
    const base = this.store.get(`baseline:${c.id}`), opts = { exclude: this.#excluded(), start: P.startCash * U };
    const done = { id: c.id, name: c.name, closedAt: c.closesAt, rows: this.#rows(board(samples, { ...opts, baseline: new Map(base || []) })) };
    if (i === S.checkpoints.length - 1) done.season = this.#rows(board(samples, opts));
    this.closed = [...this.closed, done];
    this.#do(() => {}, () => ({ closed: this.closed, ...(S.checkpoints[i + 1] ? { [`baseline:${S.checkpoints[i + 1].id}`]: [...sampleValues(this.m)] } : {}) }));
  }

  // ---- reading
  #price(s) { return price(s.R, this.m.k || this.m.params.minDepth, this.m.params.floor); }
  #who(id) { if (id.startsWith('team:')) return { id: null, name: `${id.slice(5)} roster change`, avatar: null }; const a = this.m.accounts.get(id); return { id, name: a?.name ?? 'someone', avatar: a?.avatar ?? null }; }
  #rows(b) { return b.slice(0, TOP).map((r) => ({ rank: r.rank, ...this.#who(r.accountId), value: coins(r.value), gain: r.gain })); }
  #trade(t) { return { at: t.at, who: this.#who(t.accountId), stockId: t.stockId, teamId: t.teamId, side: t.side, shares: t.n / U, coins: coins(t.coins), price: t.priceAfter, reason: t.reason }; }

  market() {
    return this.#memo(`market:${this.phase}`, 5000, () => {
      const m = this.m, day = this.store.hour(this.now() - DAY) || { prices: {}, teams: {} }, pledged = new Map(), fans = new Map(), holders = new Map(), backers = new Map();
      const add = (map, k, who) => { if (!map.has(k)) map.set(k, new Set()); map.get(k).add(who); };
      for (const p of m.pledges.values()) { for (const [s, c] of p.split) { pledged.set(s, (pledged.get(s) || 0) + c); add(fans, s, p.accountId); } if (p.teamId) add(backers, p.teamId, p.accountId); }
      for (const l of m.legs.values()) if (l.side === 'long') { add(holders, l.stockId, l.accountId); if (l.teamId) add(backers, l.teamId, l.accountId); }
      const stocks = [...m.stocks.values()].map((s) => {
        const p = this.#price(s), was = day.prices[s.id] ?? s.openPrice;
        return { id: s.id, name: s.label || s.name, team: s.teamId, region: m.teams.get(s.teamId)?.region ?? null, status: s.status, frozen: s.frozen, price: s.status === 'live' ? p : null, openPrice: s.openPrice || null, change24h: s.status === 'live' && was ? p / was - 1 : null,
          holders: (s.status === 'live' ? holders : fans).get(s.id)?.size || 0, shorted: s.longs ? s.shorts / s.longs : 0, pledged: coins(pledged.get(s.id) || 0), closesAt: s.closesAt };
      });
      const teams = [...m.teams.values()].map((t) => {
        const level = m.phase === 'ipo' ? null : indexLevel(m, t.id);
        return { id: t.id, name: t.name, region: t.region, players: t.members, level, change24h: level ? level / (day.teams[t.id] ?? 100) - 1 : null, holders: backers.get(t.id)?.size || 0, pledged: coins(t.members.reduce((x, s) => x + (pledged.get(s) || 0), 0)) };
      });
      const P = m.params;
      return { season: S.id, now: this.now(), phase: this.phase, dates: { ipoStart: S.ipoStart, pledgesLock: S.ipoEnd - P.ipoLockHours * HOUR, ipoEnd: S.ipoEnd, open: S.open, end: S.checkpoints.at(-1).closesAt },
        checkpoints: S.checkpoints.map((c) => ({ ...c, closed: this.closed.some((x) => x.id === c.id) })), accounts: m.accounts.size,
        rules: { startCash: P.startCash, fee: P.fee, maxOnePlayer: P.capValue, maxMove: P.maxMove, minOrder: P.minOrder, floor: P.floor }, stocks, teams,
        swaps: [...m.swaps.values()].filter((w) => w.status === 'running').map((w) => ({ team: w.teamId, out: w.outId, in: w.inId, done: w.done / w.slices.length })) };
    });
  }
  #points(kind, id) { return this.#memo(`${kind}:${id}`, 60_000, () => this.store.points(kind, id, this.now() - 14 * DAY)); }
  stock(id) {
    const s = this.market().stocks.find((x) => x.id === id) || bad('No such player.');
    return { stock: s, points: [...this.#points('prices', id), ...(s.price ? [[this.now(), s.price]] : [])], trades: this.log.filter((t) => t.stockId === id).slice(-20).reverse().map((t) => this.#trade(t)) };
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
      const p = by.get(key), value = short ? l.locked - coverCost(s.R, m.k, m.params.floor, l.n) : sellQuote(s.R, m.k, m.params.floor, l.n).coins;
      p.value += value; p.cost += l.cost; p.locked += l.locked;
      let row = p.players.find((x) => x.id === l.stockId);
      if (!row) p.players.push((row = { id: l.stockId, name: s.label || s.name, shares: 0, value: 0, closesAtPrice: null }));
      row.shares += l.n / U; row.value += value;
      if (short) row.closesAtPrice = Math.min(row.closesAtPrice ?? Infinity, liquidationPrice(m, l));
    }
    return [...by.values()].map((p) => ({ ...p, profit: coins(p.value - p.cost), value: coins(p.value), cost: coins(p.cost), locked: coins(p.locked), closesAtPrice: p.target === 'stock' ? p.players[0].closesAtPrice : null, players: p.players.map((x) => ({ ...x, value: coins(x.value) })) }));
  }
  me(id) {
    const a = this.m.accounts.get(id) || bad('No such account.'), value = accountValue(this.m, id);
    return { ...this.#who(id), cash: coins(a.cash), value: coins(value), frozen: a.frozen, rank: this.#live().season.find((r) => r.accountId === id)?.rank ?? null, positions: this.#positions(id),
      pledges: [...this.m.pledges.values()].filter((p) => p.accountId === id).map((p) => ({ target: p.target, id: p.targetId, coins: coins(p.coins) })), trades: this.log.filter((t) => t.accountId === id).slice(-30).reverse().map((t) => this.#trade(t)) };
  }
  #live() {
    return this.#memo('live', 120_000, () => {
      const now = [sampleValues(this.m)], c = S.checkpoints.find((x) => !this.closed.some((y) => y.id === x.id)), exclude = this.#excluded();
      const base = c && this.store.get(`baseline:${c.id}`);
      return { season: board(now, { exclude }), checkpoint: base && { id: c.id, name: c.name, closesAt: c.closesAt, rows: board(now, { exclude, baseline: new Map(base) }) } };
    });
  }
  boards() { const l = this.#live(); return { season: this.#rows(l.season), checkpoint: l.checkpoint ? { ...l.checkpoint, rows: this.#rows(l.checkpoint.rows) } : null, closed: this.closed }; }
  profile(id) {
    const a = this.m.accounts.get(id) || bad('No such account.');
    return { ...this.#who(id), joined: a.createdAt, value: coins(accountValue(this.m, id)), rank: this.#live().season.find((r) => r.accountId === id)?.rank ?? null,
      holds: this.#positions(id).sort((x, y) => y.value - x.value).slice(0, 10).map(({ target, id: x, side, profit, cost }) => ({ target, id: x, side, gain: cost ? profit / cost : 0 })),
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
    if (o.side === 'short') closes = r.fills.map((f) => ({ stockId: f.stockId, price: (2 * f.coins) / U / (this.m.params.maintenance * this.m.k * Math.expm1(f.n / U / this.m.k)) }));
    return { ...out, closesAt: closes };
  }
  /** clientId makes a retry safe: the same one again returns the first answer and trades nothing. */
  order(id, body) {
    if (typeof body?.clientId !== 'string' || !body.clientId || body.clientId.length > 64) bad('Missing clientId.');
    const before = this.m.accounts.get(id)?.recent?.find((x) => x.c === body.clientId);
    if (before) return before.r;
    const o = this.#parse(id, body); let out;
    this.#do(() => {
      const r = trade(this.m, o, this.now()); out = JSON.parse(JSON.stringify(this.#result(r)));
      const a = edit(this.m, 'accounts', id); a.recent = [...(a.recent || []), { c: body.clientId, r: out }].slice(-5);
      return r;
    });
    return out;
  }
  pledge(id, body) {
    if (!body || typeof body.id !== 'string') bad('That pledge makes no sense.');
    this.#do(() => setPledge(this.m, { accountId: id, target: body.target, id: body.id, coins: Math.round(Number(body.coins) * U) }, this.now()));
    const a = this.m.accounts.get(id);
    return { cash: coins(a.cash), pledges: this.me(id).pledges };
  }
  /** Send the prices that changed since the last flush to everyone watching. */
  flush() {
    if (!this.dirty.size) return;
    const m = this.m, live = [...this.dirty].map((id) => m.stocks.get(id)).filter((s) => s?.status === 'live'); this.dirty.clear();
    if (!live.length || m.phase === 'ipo') return;
    const changed = new Set(live.map((s) => s.id));
    this.send({ type: 'prices', at: this.now(), prices: Object.fromEntries(live.map((s) => [s.id, this.#price(s)])), teams: Object.fromEntries([...m.teams.values()].filter((t) => t.members.some((x) => changed.has(x))).map((t) => [t.id, indexLevel(m, t.id)])) });
  }
}
