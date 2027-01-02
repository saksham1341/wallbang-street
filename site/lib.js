// Small shared pieces with no page state: building DOM, addresses, numbers, team colours, words.
import { GAME } from './config.js';

/* ---------- DOM ----------
   h('a.card', { href }, 'text', node): text always becomes a text node, so names from strangers can never be markup. */
const SVG = 'http://www.w3.org/2000/svg';
const SAFE_URL = /^(#|\/(?!\/)|https:\/\/)/;
export function h(spec, props, ...kids) {
  if (props == null || typeof props !== 'object' || props.nodeType || Array.isArray(props)) { kids.unshift(props); props = {}; }
  const [name, ...classes] = spec.split('.'), svg = name.startsWith('svg:');
  const el = svg ? document.createElementNS(SVG, name.slice(4)) : document.createElement(name || 'div');
  if (classes.length) el.setAttribute('class', classes.join(' '));
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) { if (typeof v !== 'function') throw new TypeError('handlers must be functions'); el.addEventListener(k.slice(2), v); }
    else if (k === 'class') { if (v) el.setAttribute('class', [...classes, v].join(' ')); }
    else if (k === 'vars') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else if (k === 'innerHTML' || k === 'outerHTML' || k === 'srcdoc') throw new TypeError(`${k} is not allowed`);
    else if ((k === 'href' || k === 'src' || k === 'action') && !SAFE_URL.test(v)) throw new TypeError('unsafe address');
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, kids);
  return el;
}
export function add(el, kids) {
  for (const kid of [kids].flat(Infinity)) if (kid != null && kid !== false && kid !== true) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
export const fill = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };

/* ---------- addresses ---------- */
/** link() is Valorant's market, link('player', id) a page in it. */
export const link = (kind, id) => `${GAME}${kind ? `/${kind}` : ''}${id == null ? '' : `/${encodeURIComponent(id)}`}`;
const PAGES = new Set(['portfolio', 'boards', 'how']), WITH_ID = new Set(['player', 'team', 'profile', 'recap']), LOST = { page: 'lost', id: null };
/** '/valorant/player/a%2Fb' -> { page: 'player', id: 'a/b' }; '/' is the front page; anything odd -> { page: 'lost' }. The server uses this too. */
export function parseRoute(path) {
  if (path === '/') return { page: 'front', id: null };
  if (path === GAME) return { page: 'home', id: null };
  if (!String(path).startsWith(`${GAME}/`)) return LOST;
  const [page, ...rest] = path.slice(GAME.length + 1).split('/');
  if (PAGES.has(page) && !rest.length) return { page, id: null };
  if (!WITH_ID.has(page)) return LOST;
  let id; try { id = decodeURIComponent(rest.join('/')); } catch { id = ''; }
  return id ? { page, id } : LOST;
}
/** The one proper address of a route. */
export const pathOf = ({ page, id }) => (page === 'front' ? '/' : page === 'home' ? link() : link(page, id));
/** Links from before the site had real addresses: '#/player/x' -> '/valorant/player/x'; null for anything else. */
export const oldHash = (hash) => (/^#\/(?!\/)/.test(hash) ? `${GAME}${hash.slice(1)}`.replace(/\/$/, '') : null);
export const api = (path, id) => `/api/${path}${id == null ? '' : `?id=${encodeURIComponent(id)}`}`;
export const calendarTeam = (season, name) => `https://vct.sxm.li/#${season}/team/${encodeURIComponent(name)}`;
export const avatarUrl = (who) => (who?.avatar && /^\d+$/.test(who.id) && /^\w+$/.test(who.avatar) ? `https://cdn.discordapp.com/avatars/${who.id}/${who.avatar}.png?size=64` : null);

/* ---------- numbers ---------- */
const num = (x, digits, min = digits) => new Intl.NumberFormat('en-US', { maximumFractionDigits: digits, minimumFractionDigits: min }).format(x);
const ok = (x) => typeof x === 'number' && Number.isFinite(x);
/** Whole coins, cents only for small amounts: 9,950 · 12.5 */
export const coins = (x) => { if (!ok(x)) return '–'; const n = num(x, Math.abs(x) < 100 ? 2 : 0, 0); return n === '-0' ? '0' : n.replace('-', '−'); };
/** Coins someone can spend: rounded down, so the number shown can really be spent. */
export const cash = (x) => coins(ok(x) ? Math.floor(x) : x);
export const price = (x) => (ok(x) ? num(x, x < 1000 ? 2 : 0) : '–');
export const shares = (x) => (ok(x) ? num(x, x < 10 ? 2 : x < 100 ? 1 : 0, 0) : '–');
export const count = (x, one, many = `${one}s`) => `${num(x, 0)} ${x === 1 ? one : many}`;
/** { text: '▲ 3.2%', dir: 'up' | 'down' | 'flat', words: 'up 3.2%' }: an arrow and words, never colour alone. */
export function change(x) {
  if (!ok(x)) return { text: '–', dir: 'flat', words: 'no change yet' };
  const p = Math.abs(x * 100), n = p >= 100 ? num(p, 0) : num(p, 1);
  if (Number(n.replace(/,/g, '')) === 0) return { text: '0%', dir: 'flat', words: 'no change' };
  return x > 0 ? { text: `▲ ${n}%`, dir: 'up', words: `up ${n}%` } : { text: `▼ ${n}%`, dir: 'down', words: `down ${n}%` };
}
export const signed = (x) => (!ok(x) ? '–' : Math.abs(x) < 0.005 ? '0' : `${x > 0 ? '+' : '−'}${coins(Math.abs(x))}`);
export const percent = (x) => `${num(x * 100, x < 0.1 && x > 0 ? 1 : 0, 0)}%`;
/** What a person typed, as a number: '1,500' -> 1500; anything unclear -> NaN. */
export const typed = (s) => { const t = String(s).replace(/[,\s]/g, ''); return /^\d*\.?\d*$/.test(t) && /\d/.test(t) ? Math.floor(Number(t) * 100 + 1e-6) / 100 : NaN; };

/* ---------- time ---------- */
export function countdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), hr = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  return d ? [[d, d === 1 ? 'day' : 'days'], [hr, 'hrs'], [m, 'min']] : [[hr, 'hrs'], [m, 'min'], [s % 60, 'sec']];
}
export const inWords = (ms) => { const s = Math.max(0, ms / 1000); return s >= 172800 ? `${Math.floor(s / 86400)} days` : s >= 7200 ? `${Math.floor(s / 3600)} hours` : s >= 120 ? `${Math.floor(s / 60)} minutes` : 'a minute'; };
export const ago = (ms) => (ms < 6e4 ? 'just now' : ms < 36e5 ? `${Math.floor(ms / 6e4)} min ago` : ms < 864e5 ? `${Math.floor(ms / 36e5)} h ago` : `${Math.floor(ms / 864e5)} d ago`);
export const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const dayTime = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/* ---------- team colours: the main colours of the team's logo, or one made from the name ---------- */
const COLOURS = ['#FF8A66', '#FFC24B', '#E3DC5B', '#97DE7C', '#55DDB2', '#5AD0EA', '#7DB8FF', '#A9A6FF', '#CB97FF', '#F48FD6', '#FF93A6', '#DDB992'];
// 18351: the seed that spreads the 2027 teams most evenly over the colours and patterns
export const hash = (s) => { let x = 18351; for (const c of String(s)) x = Math.imul(x ^ c.codePointAt(0), 16777619) >>> 0; return (x ^ (x >>> 15)) >>> 0; };
/** How well two colours can be told apart, 1 to 21; text needs 4.5. */
export function contrast(a, b) {
  const light = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** [colour, text colour]: the colour as it is, or moved just far enough for its text to be readable. */
function readable(c) {
  const on = contrast(c, '#0F1923') >= contrast(c, '#FFFFFF') ? '#0F1923' : '#FFFFFF', to = on === '#FFFFFF' ? 0 : 255;
  for (let i = 0; i < 20 && contrast(c, on) < 4.6; i++) c = `#${[1, 3, 5].map((k) => { const v = parseInt(c.slice(k, k + 2), 16); return Math.round(v + (to - v) * 0.04).toString(16).padStart(2, '0'); }).join('')}`.toUpperCase();
  return [c, on];
}
/** A colour for a person, from their name. */
export const nameColour = (name) => COLOURS[hash(name) % COLOURS.length];
const learned = new Map();
/** The market's teams come with their logo colours and official short names; without them, both are made from the name. */
export function learnColours(teams) { learned.clear(); for (const t of teams) if (t.colours || t.tag) learned.set(t.name, t); }
/** { colour, second: trim colour or null, on: text colour, pattern, mono: letters } */
export function teamLook(name) {
  if (!name) return { colour: '#B9BDB8', second: null, on: '#0F1923', pattern: 0, mono: '?' };
  const x = hash(name), words = name.split(/[\s.]+/).filter((w) => w && !/^(esports|gaming|team|club)$/i.test(w)), use = words.length ? words : [name];
  const first = [...use[0]], known = learned.get(name), mono = known?.tag ?? (use.length > 1 ? use.map((w) => [...w][0]).join('').slice(0, 3) : first.slice(0, first.length <= 4 ? 4 : 3).join(''));
  const [main, second = null] = known?.colours ?? [COLOURS[x % COLOURS.length]];
  const [colour, on] = readable(main);
  return { colour, second, on, pattern: Math.floor(x / 97) % 4, mono: mono.toUpperCase() };
}

/* ---------- the market in words ---------- */
export const THIN = 10;
export const isThin = (x) => x.holders < THIN;
const VERB = { buy: 'bought', sell: 'sold', short: 'shorted', cover: 'closed a short on' };
/** A team order arrives as one trade per player; show it as one line. */
export function groupTrades(trades) {
  const out = [];
  for (const t of trades) {
    const last = out.at(-1), key = `${t.at}|${t.who?.id ?? t.who?.name}|${t.side}|${t.teamId || t.stockId}|${t.reason}`;
    if (last?.key === key && t.teamId) { last.coins += t.coins; last.players += 1; } else out.push({ ...t, key, players: 1 });
  }
  return out;
}
export function tradeWords(t) {
  if (t.reason === 'liquidated') return { verb: 'had a short closed on', note: 'the price climbed too high' };
  if (t.reason === 'recalled') return { verb: 'had a short closed on', note: 'too few shares left to borrow' };
  if (t.reason === 'swap') return { verb: t.side === 'sell' || t.side === 'cover' ? 'moved out of' : 'moved into', note: 'roster change' };
  if (t.reason === 'buyback') return { verb: 'bought back shares of', note: 'match result' };
  if (t.reason === 'new-shares') return { verb: 'sold new shares of', note: 'match result' };
  return { verb: VERB[t.side] || t.side, note: '' };
}
const flat = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const search = (q) => { const want = flat(q).trim(); return (...texts) => !want || texts.some((t) => flat(t).includes(want)); };
/** The letters on a team's card, to search by. */
export const lettersOf = (team) => (team ? teamLook(team).mono : '');
/** Orders teams whose letters are exactly what was typed before the rest: TH is Team Heretics, not everyone with a "th". */
export const lettersFirst = (q) => { const want = flat(q).trim(), is = (team) => Boolean(want) && flat(lettersOf(team)) === want; return (a, b) => is(b) - is(a); };
/** What a match does, in parts of the price: the player's own game and the team's win added up, as in src/engine/company.mjs. */
export function matchEffect({ result, won }, r) {
  const pays = (won ? r.earnWin : 0) + ({ star: r.earnStar, quiet: won ? r.earnNormal : 0 }[result] || 0), moves = pays - ({ flop: r.dropFlop, disaster: r.dropDisaster }[result] || 0);
  return { pays, moves: Math.abs(moves) < 1e-9 ? 0 : moves };
}
export const effectText = (pays, moves) => [moves && `Price ${moves > 0 ? '+' : '−'}${percent(Math.abs(moves))}`, pays > 0 && `${moves ? 'wallet' : 'Wallet'} +${percent(pays)}`].filter(Boolean).join(', ');
/** How a match went for a player, and what that did. */
export function resultWords({ result, won }, r) {
  const { pays, moves } = matchEffect({ result, won }, r);
  return [{ star: 'Popped off', quiet: 'Normal game', flop: 'Flop', disaster: 'Disaster' }[result] ?? (won ? 'Won' : 'No stats'), effectText(pays, moves)];
}
/** The most one pledge may be set to. */
export function pledgeMax({ cash, pledges, target, id }) {
  const was = pledges.find((p) => p.target === target && p.id === id)?.coins || 0;
  return Math.max(0, Math.floor(cash + was));
}
/** What an IPO comes to with this many coins in it: everyone pays `pay`, the average on the way up, and it lists at `lists`. */
export function ipoPrices(pledged, { depth, rules: { floor } }) {
  const x = pledged / depth / floor;
  return { pay: x > 1e-6 ? pledged / depth / Math.log1p(x) : floor, lists: floor * (1 + Math.max(0, x)) };
}
/**
 * What the investors holding `stakes` of a player's `pledged` coins gain when it lists: each sells only their own shares, and that pushes
 * the price back down. So someone alone in a player gains nothing, and a small part of a big crowd nearly the whole step up to the listing price.
 * Stakes are whole; returns the coins they would come to.
 */
export function soldFor(pledged, stakes, m) {
  const { lists } = ipoPrices(pledged, m), all = m.depth * lists, floor = m.rules.floor;
  return pledged > 0 ? stakes.reduce((t, c) => t + all * -Math.expm1(Math.log(floor / lists) * (c / pledged)), 0) : 0;
}
/** Your own gain: `parts` is [[all coins in the player, yours among them], ...], one for each player you would be in. */
export function ownGain(parts, m) {
  const put = parts.reduce((t, [, c]) => t + c, 0);
  return put > 0 ? Math.max(0, parts.reduce((t, [all, c]) => t + (c > 0 ? soldFor(all, [c], m) : 0), 0) / put - 1) : 0;
}
const gained = (gain) => gain >= 0.005 && h('span.up', `▲ ${percent(gain)}`);
export const projected = ({ pay, lists }, gain) => [h('span', 'Projected'), h('span', 'IPO ', h('b', price(pay))), h('span', 'Listing ', h('b', price(lists))), gained(gain)];
export const projectedTeam = (gain) => [h('span', 'Projected'), gained(gain)];

/* ---------- what you own, at live prices ---------- */
/** What closing a holding of this size would give at this price, its own push on the price included, as the server works it out. */
function closing({ shares: n, price: p, line: [k, F] }, short) { return short ? k * p * Math.expm1(n / k) : Math.min(k * (p - F), -k * p * Math.expm1(-n / k)); }
/**
 * Puts new prices ({ stockId: price }) into `me`: each holding's worth and profit, and the total. False when none of them is theirs.
 * Shares held in one player alone and through teams count together in the total, because they would all be sold into the same price.
 */
export function revalue(me, prices) {
  let mine = false;
  for (const p of me.positions) for (const q of p.players) if (prices[q.id] != null && prices[q.id] !== q.price) { q.price = prices[q.id]; mine = true; }
  if (!mine) return false;
  const all = new Map();
  me.value = me.cash + me.swapping + me.pledges.reduce((t, p) => t + p.coins, 0);
  for (const p of me.positions) {
    const short = p.side === 'short'; p.value = 0;
    for (const q of p.players) {
      const cost = q.value - q.profit, key = `${p.side}:${q.id}`;
      q.value = short ? q.locked - closing(q, true) : closing(q, false); q.profit = q.value - cost;
      p.value += q.value; me.value += q.locked;
      if (all.has(key)) all.get(key).shares += q.shares; else all.set(key, { ...q, short });
    }
    p.profit = p.value - p.cost;
  }
  for (const q of all.values()) me.value += closing(q, q.short) * (q.short ? -1 : 1);
  return true;
}
