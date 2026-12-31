// A made-up season on the real engine: `node sim/season.mjs [fans] [seed] > season.json`. Real teams, players and event
// dates; every result, transfer and fan is invented. sim/season-page.mjs turns it into a page to watch.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { newMarket, addStock, addTeam, addAccount, transact, checkInvariants, accountLegs } from '../src/engine/state.mjs';
import { U, price } from '../src/engine/curve.mjs';
import { setPledge, closeIpo, openTrading } from '../src/engine/ipo.mjs';
import { trade } from '../src/engine/trade.mjs';
import { sampleValues, board } from '../src/engine/value.mjs';
import { startSwap, dueSwaps, runSlice } from '../src/engine/swap.mjs';
import { season as S } from '../src/engine/params.mjs';

const DAY = 864e5, HOUR = 36e5, D = (s) => Date.parse(`${s}T00:00Z`);
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const attempt = (fn) => { try { return fn(); } catch (e) { if (!e.code) throw e; return null; } };

// how much fans talk about a team before the season, 0 to 3 (a guess); everyone else is 0.6
const FAME = { Sentinels: 3, FNATIC: 3, 'Paper Rex': 3, 'G2 Esports': 2.6, T1: 2.4, NRG: 2.4, 'Team Heretics': 2.4, 'Team Vitality': 2.3, 'Team Liquid': 2.2, LOUD: 2.2, 'EDward Gaming': 2.2, 'Gen.G Esports': 2, 'Karmine Corp': 2, '100 Thieves': 2, 'KRÜ Esports': 1.6, 'Leviatán': 1.6, 'ZETA DIVISION': 1.6, 'BBL Esports': 1.5, 'FUT Esports': 1.4, MIBR: 1.4, 'Gentle Mates': 1.4, 'Rex Regum Qeon': 1.4, 'Bilibili Gaming': 1.4, 'XLG Esports': 1.4, 'Barça Esports': 1.3, 'Trace Esports': 1.2 };
export const EVENTS = [
  { id: 'kickoff', name: 'Kickoff', from: D('2027-01-14'), to: D('2027-02-08') }, { id: 'seoul', name: 'Masters Seoul', from: D('2027-02-20'), to: D('2027-03-07'), top: 12 },
  { id: 'cup1', name: 'Cup 1', from: D('2027-04-29'), to: D('2027-05-23') }, { id: 'valencia', name: 'Masters València', from: D('2027-06-05'), to: D('2027-06-20'), top: 12 },
  { id: 'cup2', name: 'Cup 2', from: D('2027-08-05'), to: D('2027-08-29') }, { id: 'champions', name: 'Champions', from: D('2027-09-16'), to: D('2027-10-10'), top: 16 },
];
/** Kinds of fans: share of the crowd, visits a day during events, how much of their coins they put in at the IPO. */
export const KINDS = {
  loyal: { name: 'Loyal fans', share: 0.34, visits: 0.35, ipo: 0.95 }, hype: { name: 'Hype chasers', share: 0.26, visits: 0.9, ipo: 0.8 },
  casual: { name: 'Casuals', share: 0.2, visits: 0.18, ipo: 0.75 }, analyst: { name: 'Analysts', share: 0.12, visits: 0.8, ipo: 0.7 }, hater: { name: 'Haters', share: 0.08, visits: 0.6, ipo: 0.4 },
};
const HANDLES = ['jett diff', 'eco frag', 'sage main btw', 'one tap andy', 'whiffmaster', 'spike rusher', 'lurk or feed', 'no comms', 'ace dreamer', 'silver forever', 'op crutch', 'util dump', 'flash myself', 'bait n switch', 'crouch spray', 'drop me op', 'rotate late', 'plant for me', 'wide swing', 'judge enjoyer', 'save pls', 'cypher cam', 'half buy hero', 'ult economy', 'ff at 13', 'mid diff'];

export function playSeason({ fans = 500, seed = 7, late = 0.3 } = {}) {
  const r = rng(seed), normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()), any = (a) => a[Math.floor(r() * a.length)];
  const weighted = (items, w) => { let t = 0; const c = items.map((x) => (t += Math.max(0, w(x)))); const x = r() * t; return items[Math.min(items.length - 1, Math.max(0, c.findIndex((y) => y > x)))]; };
  const rosters = JSON.parse(fs.readFileSync(new URL('../test/fixtures/rosters-2026-12-31.json', import.meta.url))).teams, m = newMarket({ season: 2027 }), P = m.params;
  const teams = new Map(rosters.map((t) => { const fame = FAME[t.team] ?? 0.6; return [t.team, { id: t.team, region: t.region, fame, strength: 0.45 * fame + 0.75 * normal() }]; }));
  const players = new Map(rosters.flatMap((t) => { const star = Math.floor(r() * t.players.length); return t.players.map((p, i) => [p.id, { id: p.id, team: t.team, skill: 0.6 * normal(), form: 0, fame: 0.35 + teams.get(t.team).fame ** 1.6 * (i === star ? 1.9 : 0.35 + 0.6 * r()) }]); })), ids = [...players.keys()];
  const members = (t) => m.teams.get(t).members, called = (id) => m.stocks.get(id).name, at = (id) => price(m.stocks.get(id).R, m.k, P.floor), out = { days: [], news: [], boards: [], counts: { orders: 0, liquidated: 0, recalled: 0 } };

  transact(m, () => {
    for (const t of rosters) for (const p of t.players) addStock(m, { id: p.id, name: p.name, teamId: t.team });
    for (const t of rosters) addTeam(m, { id: t.team, name: t.team, region: t.region, members: t.players.map((p) => p.id) });
  });
  const crowd = [], join = (i, when) => {
    let x = r(), kind = 'loyal'; for (const [k, v] of Object.entries(KINDS)) { if (x < v.share) { kind = k; break; } x -= v.share; }
    const a = { id: `u${i}`, name: `${HANDLES[i % HANDLES.length]}${i >= HANDLES.length ? ` ${1 + Math.floor(i / HANDLES.length)}` : ''}`, kind, eager: 0.3 + 1.4 * r() ** 2, quits: r() < 0.35 ? when + (20 + 200 * r()) * DAY : Infinity, region: any(['EMEA', 'Americas', 'Pacific', 'China']), noise: kind === 'analyst' ? 0.35 : 0.9, taste: new Map() };
    a.team = weighted([...teams.values()], (t) => (t.region === a.region ? 3 : 1) * (0.2 + t.fame)).id; crowd.push(a);
    transact(m, () => addAccount(m, { id: a.id, name: a.name, createdAt: when })); return a;
  };
  /** What someone thinks a player deserves: skill and team strength, seen through their own error. */
  const opinion = (a, p) => { if (!a.taste.has(p.id)) a.taste.set(p.id, a.noise * normal()); return p.skill + 0.5 * teams.get(p.team).strength + 0.9 * p.form + a.taste.get(p.id); };

  // ---- the IPO: hype, favourite teams, and a few who look for bargains
  for (let i = 0; i < fans; i++) {
    const a = join(i, S.ipoStart + 1), n = 5 + Math.floor(r() * 6), put = P.startCash * KINDS[a.kind].ipo * (0.8 + 0.2 * r());
    const picks = Array.from({ length: n }, (_, j) => (a.kind === 'loyal' && j === 0 ? { target: 'team', id: a.team } : r() < 0.12 ? { target: 'team', id: weighted([...teams.values()], (t) => t.fame ** 1.5).id } : { target: 'stock', id: a.kind === 'analyst' ? Array.from({ length: 12 }, () => players.get(any(ids))).sort((p, q) => opinion(a, q) - opinion(a, p))[0].id : a.kind === 'loyal' && r() < 0.4 ? any(members(a.team)) : weighted(ids, (id) => players.get(id).fame) }));
    const w = picks.map(() => 0.4 + r()), sum = w.reduce((x, y) => x + y);
    picks.forEach((p, j) => attempt(() => setPledge(m, { accountId: a.id, ...p, coins: Math.floor((put * w[j]) / sum) * U }, S.ipoStart + 2)));
  }
  closeIpo(m); openTrading(m); checkInvariants(m);
  const openPrice = Object.fromEntries(ids.map((id) => [id, at(id)]));

  // ---- one visit: look at what is hot, and act in character
  let now = S.open, hot = []; // hot: [{ id, mood: -1..1, until }]
  const note = (text, big = 0) => out.news.push({ at: now, text, big });
  function visit(a) {
    const legs = accountLegs(m, a.id), cash = () => m.accounts.get(a.id).cash / U, held = new Set(legs.map((l) => l.stockId));
    const go = (o) => { for (const f of [1, 0.5, 0.2]) { const x = attempt(() => trade(m, { accountId: a.id, target: 'stock', ...o, ...(o.coins ? { coins: Math.floor(o.coins * f) * U } : { fraction: Math.max(0.01, o.fraction * f) }) }, now)); if (x) { out.counts.orders++; today.orders++; for (const y of x.forced) { out.counts[y.reason]++; if (y.coins > 300 * U) note(`${crowd[Number(y.accountId.slice(1))].name}'s short on ${called(y.stockId)} got closed: the price ran away`); } return true; } } return false; };
    const sellOne = (l, f = 1) => go({ target: l.teamId ? 'team' : 'stock', id: l.teamId || l.stockId, side: l.side === 'long' ? 'sell' : 'cover', fraction: f });
    const longs = legs.filter((l) => l.side === 'long'), shorts = legs.filter((l) => l.side === 'short'), gain = (l) => (at(l.stockId) * l.n) / l.cost - 1, news = hot.length ? any(hot) : null, stake = () => Math.max(20, cash() * (0.1 + 0.3 * r()));
    if (a.kind === 'loyal') {
      const mine = members(a.team);
      if (cash() > 60 && r() < 0.6) return go(r() < 0.5 ? { target: 'team', id: a.team, side: 'buy', coins: stake() } : { id: any(mine), side: 'buy', coins: stake() });
      const l = longs.filter((x) => !mine.includes(x.stockId) && !x.teamId).sort((x, y) => gain(x) - gain(y))[0]; return l && r() < 0.35 && sellOne(l, 0.5 + 0.5 * r());
    }
    if (a.kind === 'hype' || a.kind === 'casual') {
      if (shorts.length && r() < 0.4) return sellOne(shorts[0]);
      if (news?.mood > 0 && r() < 0.8) { if (cash() < 150 && longs.length) { const l = longs.sort((x, y) => gain(x) - gain(y))[0]; sellOne(l); } return cash() > 20 && go({ id: news.id, side: 'buy', coins: stake() * 1.5 }); }
      if (news && held.has(news.id)) { const l = longs.find((x) => x.stockId === news.id); return l && sellOne(l, r() < 0.6 ? 1 : 0.5); }
      const l = longs.filter((x) => gain(x) > 0.35)[0]; if (l && r() < 0.4) return sellOne(l, 0.5); // takes the win
      return cash() > 100 && r() < 0.4 && go({ id: weighted(ids, (id) => players.get(id).fame), side: 'buy', coins: stake() });
    }
    // analysts and haters compare price with what they think is fair
    const look = [...new Set([...(news ? [news.id] : []), ...held, ...Array.from({ length: 8 }, () => weighted(ids, (id) => 0.3 + players.get(id).fame))])], fair = (id) => P.floor + (level - P.floor) * Math.exp(0.75 * opinion(a, players.get(id)) - 0.35), value = new Map(look.map((id) => [id, fair(id) / at(id) - 1]));
    if (a.kind === 'hater') { const bad = look.filter((id) => at(id) > level && !longs.some((l) => l.stockId === id)).sort((x, y) => value.get(x) - value.get(y))[0]; const s = shorts.find((l) => gain(l) < -0.3 || value.get(l.stockId) > 0.1); if (s && r() < 0.5) return sellOne(s); if (bad && value.get(bad) < 0.1 && cash() > 60) return go({ id: bad, side: 'short', coins: stake() }); return; }
    const exit = legs.find((l) => (l.side === 'long' ? value.get(l.stockId) < -0.15 : value.get(l.stockId) > 0.1)); if (exit && r() < 0.6) return sellOne(exit, 0.5 + 0.5 * r());
    const best = look.filter((id) => !shorts.some((l) => l.stockId === id)).sort((x, y) => value.get(y) - value.get(x))[0], worst = look.filter((id) => !longs.some((l) => l.stockId === id)).sort((x, y) => value.get(x) - value.get(y))[0];
    if (cash() > 60) return r() < 0.8 || value.get(worst) > -0.35 ? value.get(best) > 0.15 && go({ id: best, side: 'buy', coins: stake() }) : go({ id: worst, side: 'short', coins: stake() * 0.6 });
  }

  // ---- matches: results lift or sink players; surprises most of all
  const rating = new Map([...teams.values()].map((t) => [t.id, 0.45 * t.fame])); // what everyone expects
  function match(A, B, ev) {
    const [a, b] = [teams.get(A), teams.get(B)], win = r() < 1 / (1 + Math.exp(-1.3 * (a.strength - b.strength))), [w, l] = win ? [a, b] : [b, a], shock = 1 / (1 + Math.exp(-1.3 * (rating.get(l.id) - rating.get(w.id)))); // 0.5: even, 1: huge upset
    rating.set(w.id, rating.get(w.id) + 0.3 * shock); rating.set(l.id, rating.get(l.id) - 0.3 * shock);
    const play = (t, base) => members(t).map((id) => { const p = players.get(id), g = 0.6 * p.skill + base + 0.8 * normal(); p.form = 0.75 * p.form + 0.25 * g; return [p, g]; });
    const up = play(w.id, 0.5 * shock).sort((x, y) => y[1] - x[1]), down = play(l.id, -0.5 * shock).sort((x, y) => x[1] - y[1]), size = ev.top ? 1.6 : 1;
    hot.push({ id: up[0][0].id, mood: 1, until: now + 2.5 * DAY }); if (up[0][1] > 1.2 || shock > 0.6) hot.push({ id: up[0][0].id, mood: 1, until: now + 2.5 * DAY }, { id: up[1][0].id, mood: 0.6, until: now + 2 * DAY });
    if (down[0][1] < -0.9 || shock > 0.6) hot.push({ id: down[0][0].id, mood: -1, until: now + 2 * DAY });
    for (const [p, g] of up) p.fame = Math.max(0.2, p.fame * (1 + 0.05 * size * g)); for (const [p, g] of down) p.fame = Math.max(0.2, p.fame * (1 + 0.04 * size * g));
    if (shock > 0.68) note(`Upset at ${ev.name}: ${w.id} beat ${l.id}, ${called(up[0][0].id)} on top`, 1); else if (up[0][1] > 2) note(`${called(up[0][0].id)} went off for ${w.id} against ${l.id}`);
    return w.id;
  }
  const plan = []; // [{ at, run }]
  for (const ev of EVENTS) {
    const days = Math.round((ev.to - ev.from) / DAY);
    plan.push({ at: ev.from, run: () => {
      note(`${ev.name} begins`, 2);
      let alive = [...teams.keys()].filter((t) => members(t).length); if (ev.top) alive = alive.sort((x, y) => rating.get(y) - rating.get(x)).slice(0, ev.top);
      const wins = new Map(alive.map((t) => [t, 0])), groups = ev.top ? [alive] : ['EMEA', 'Americas', 'Pacific', 'China'].map((g) => alive.filter((t) => teams.get(t).region === g));
      const rounds = 5; for (let k = 0; k < rounds; k++) for (const g of groups) {
        const day0 = ev.from + (k * (days - 5) / rounds) * DAY;
        plan.push({ at: day0, run: () => { const order = [...g].sort((x, y) => wins.get(y) - wins.get(x) || r() - 0.5); for (let i = 0; i + 1 < order.length; i += 2) plan.push({ at: now + (r() * (days - 5) / rounds) * DAY, run: () => { const w = match(order[i], order[i + 1], ev); wins.set(w, wins.get(w) + 1); } }); } });
      }
      for (const g of groups) plan.push({ at: ev.to - 4 * DAY, run: () => { const four = [...g].sort((x, y) => wins.get(y) - wins.get(x) || rating.get(y) - rating.get(x)).slice(0, 4); if (four.length < 4) return; const f1 = match(four[0], four[3], ev), f2 = match(four[1], four[2], ev); plan.push({ at: ev.to, run: () => { const w = match(f1, f2, ev); note(ev.top ? `${w} win ${ev.name}!` : `${w} win ${ev.name} ${teams.get(w).region}`, ev.top ? 3 : 1); if (ev.top) for (const id of members(w)) { hot.push({ id, mood: 1, until: now + 4 * DAY }); players.get(id).fame *= 1.25; } } }); } });
    } });
  }
  // two made-up trades between seasons: a strong team swaps with a weaker one
  for (const when of ['2027-04-02', '2027-07-08']) plan.push({ at: D(when), run: () => {
    const rich = [...rating].filter(([t]) => members(t).length === 5).sort((x, y) => y[1] - x[1]), A = rich[Math.floor(r() * 6)][0], B = rich.filter(([t]) => t !== A && teams.get(t).region === teams.get(A).region).at(-1 - Math.floor(r() * 4))[0];
    const x = [...members(A)].sort((p, q) => players.get(p).form - players.get(q).form)[0], y = [...members(B)].sort((p, q) => players.get(q).form - players.get(p).form)[0];
    for (const [t, o, i] of [[A, x, y], [B, y, x]]) startSwap(m, { teamId: t, outId: o, inPlayer: { id: i, name: i } }, now, r);
    players.get(x).team = B; players.get(y).team = A; note(`Transfer: ${called(y)} joins ${A}, ${called(x)} goes to ${B}`, 2); hot.push({ id: y, mood: 1, until: now + 4 * DAY }, { id: y, mood: 1, until: now + 4 * DAY }, { id: x, mood: -1, until: now + 3 * DAY });
  } });

  // ---- hour by hour
  let level = 30, today, base = sampleValues(m), samples = []; const newcomers = Array.from({ length: Math.round(fans * late) }, () => S.open + r() ** 1.5 * 230 * DAY).sort((a, b) => a - b), closes = S.checkpoints.map((c) => ({ ...c }));
  const names = (rows) => rows.map((x) => { const a = crowd[Number(x.accountId.slice(1))]; return { name: a.name, kind: a.kind, value: Math.round(x.value / U), gain: x.gain }; });
  const snapshot = (vals) => { const live = [...vals].sort((x, y) => y[1] - x[1]), med = {}; for (const k of Object.keys(KINDS)) { const v = live.filter(([id]) => crowd[Number(id.slice(1))].kind === k && Number(id.slice(1)) < fans).map(([, x]) => x); med[k] = Math.round(v[v.length >> 1] / U); }
    out.days.push({ at: now, p: ids.map((id) => Math.round(at(id) * 100) / 100), s: ids.map((id) => { const s = m.stocks.get(id); return s.longs ? Math.round((100 * s.shorts) / s.longs) : 0; }), top: live.slice(0, 10).map(([id, v]) => [Number(id.slice(1)), Math.round(v / U)]), med, orders: today.orders, people: crowd.length }); };
  today = { orders: 0 }; snapshot(base);
  const end = closes.at(-1).closesAt;
  for (now = S.open; now < end;) {
    now += HOUR; const live = EVENTS.some((e) => now > e.from - 2 * DAY && now < e.to + 2 * DAY);
    for (const id of dueSwaps(m, now)) while (m.swaps.get(id)?.slices[m.swaps.get(id).done] <= now) runSlice(m, id, now);
    for (;;) { const i = plan.findIndex((x) => x.at <= now); if (i < 0) break; plan.splice(i, 1)[0].run(); }
    hot = hot.filter((x) => x.until > now);
    while (newcomers[0] <= now) { newcomers.shift(); join(crowd.length, now); }
    if (Math.floor(now / HOUR) % 24 === 0) level = ids.reduce((t, id) => t + at(id), 0) / ids.length;
    for (const a of crowd) if (a.quits > now && r() < (KINDS[a.kind].visits * a.eager * (live ? 1 : 0.3)) / 24) visit(a);
    const c = closes[0];
    if (now > c.closesAt - P.scoreHours * HOUR) samples.push(sampleValues(m));
    if (now >= c.closesAt) {
      const rows = board(samples, { baseline: base }); out.boards.push({ id: c.id, name: c.name, at: now, rows: names(rows.slice(0, 10)) }); note(`${c.name} closes: ${names(rows.slice(0, 1))[0].name} wins with +${Math.round(rows[0].gain * 100)}%`, 2);
      if (closes.length === 1) out.season = names(board(samples, { start: P.startCash * U }).slice(0, 10)); base = sampleValues(m); samples = []; closes.shift(); if (!closes.length) { snapshot(base); break; }
    }
    if (Math.floor(now / HOUR) % 24 === 0) { snapshot(sampleValues(m)); today = { orders: 0 }; checkInvariants(m); }
  }
  checkInvariants(m);
  return { ...out, minted: m.minted, k: m.k, fee: P.fee, floor: P.floor, fans, openPrice, players: ids.map((id) => ({ id, name: m.stocks.get(id).name, team: rosters.find((t) => t.players.some((p) => p.id === id)).team })), people: crowd.map((a) => [a.name, a.kind]), kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.name])), events: EVENTS, checkpoints: S.checkpoints };
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) console.log(JSON.stringify(playSeason({ fans: Number(process.argv[2]) || 500, seed: Number(process.argv[3]) || 7 })));
