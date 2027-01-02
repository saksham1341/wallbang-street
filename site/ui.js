// The pieces every page shares: cards, chips, countdowns, faces, trade lines.
import { h, fill, link, coins, price, change, count, countdown, teamLook, nameColour, avatarUrl, isThin, groupTrades, tradeWords, ago, ipoPrices, percent, signed } from './lib.js';
import { state, now, nameOf, thing, matchFor } from './store.js';
import { openTicket } from './ticket.js';

export const coin = () => h('svg:svg.coin', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, h('svg:path', { d: 'M8 .8 15.2 8 8 15.2.8 8Z' }), h('svg:path.cut', { d: 'M8 4.6 11.4 8 8 11.4 4.6 8Z' }));
export const money = (x) => h('span.money', coin(), x);
const CUP = 'M3 1h10v2h3v3c0 2-1.500 3.500-3.500 3.800A5 5 0 0 1 9 12v2h3v2H4v-2h3v-2a5 5 0 0 1-3.500-2.200C1.500 9.500 0 8 0 6V3h3Zm0 4H2v1c0 .8.4 1.400 1.100 1.700Zm10 0v2.700c.7-.3 1.100-.9 1.100-1.700V5Z';
/** One cup per checkpoint won. */
export const cups = (won) => won?.length > 0 && h('span.cups', { role: 'img', 'aria-label': `Won ${won.join(', ')}`, title: `Won ${won.join(', ')}` }, won.map(() => h('svg:svg', { viewBox: '0 0 16 16' }, h('svg:path', { d: CUP }))));
export const skewed = (text) => h('h2.section', text);

/** An element that repaints itself when a new price for its player or team arrives. */
export function live(spec, target, id, paint) {
  const el = h(spec, { class: 'live' }), draw = () => { const x = thing(target, id); if (x) paint(el, x); };
  el.live = { target, id, draw }; draw();
  return el;
}
/** An element with something of yours in it, which repaints itself when prices change what that is worth. */
export function yours(spec, paint) { const el = h(spec, { class: 'yours' }); el.yours = () => paint(el); el.yours(); return el; }
export function onPrices(changed) {
  if (changed.mine) for (const el of document.querySelectorAll('.yours')) el.yours();
  for (const el of document.querySelectorAll('.live')) {
    const { target, id, draw } = el.live, dir = changed[target].get(id);
    if (dir === undefined) continue;
    draw();
    if (dir && el.classList.contains('tick')) { el.classList.remove('rose', 'fell'); void el.offsetWidth; el.classList.add(dir > 0 ? 'rose' : 'fell'); }
  }
}
export const amount = (target, x) => (target === 'team' ? x.level : x.price);
export const livePrice = (target, id, spec = 'span.price') => live(`${spec}.tick`, target, id, (el, x) => fill(el, target === 'team' ? null : coin(), price(amount(target, x))));
export const moveChip = (x, extra = '') => { const c = change(x); return h('span.move', { class: c.dir }, h('span', { 'aria-hidden': 'true' }, c.text), h('span.sr', c.words), extra && h('small', ` ${extra}`)); };
/** Today's change; before trading there is no today. */
export const liveMove = (target, id, extra) => state.market.phase === 'live' && live('span', target, id, (el, x) => fill(el, moveChip(x.change24h, extra)));

/** The coloured block that stands in for a team: a colour, a pattern and letters made from its name. */
export function block(spec, teamName, ...kids) {
  const look = teamLook(teamName);
  return h(`${spec}.block`, { class: `pat${look.pattern}`, vars: { '--team': look.colour, '--on': look.on, '--trim': look.second || 'transparent' } }, h('span.mono', { 'aria-hidden': 'true' }, look.mono), kids);
}
export const badge = (teamName) => { const l = teamLook(teamName); return h('span.badge', { vars: { '--team': l.colour, '--on': l.on }, 'aria-hidden': 'true' }, l.mono); };
export const thin = (x) => (isThin(x) ? h('span.thin', 'Thinly held') : null);
const PERSON = 'M8 1.200a3.400 3.400 0 1 1 0 6.800 3.400 3.400 0 0 1 0-6.800ZM1.500 15c0-3.600 2.800-5.600 6.500-5.600s6.500 2 6.500 5.600Z';
/** How many people are in: a small figure and the number. */
export const investors = (n) => h('span.people', { title: count(n, 'investor') }, h('svg:svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, h('svg:path', { d: PERSON })), coins(n), h('span.sr', n === 1 ? ' investor' : ' investors'));
/** The projected listing gain while an IPO runs; nothing where there is none. */
export const gainChip = (gain) => gain >= 0.005 && h('span.proj', { title: 'Projected listing gain' }, h('span.sr', 'projected listing gain '), `▲ ${percent(gain)}`);
/** Your own gain or loss in this player (on their own and through teams) or team; null without a stake. */
function stake(target, id) {
  const mine = (state.me?.positions || []).flatMap((p) => (target === 'team' ? (p.target === 'team' && p.id === id ? [p] : []) : p.players.filter((q) => q.id === id)));
  return mine.length ? mine.reduce((t, p) => t + p.profit, 0) : null;
}
const way = (gain) => (gain > 0.005 ? 'up' : gain < -0.005 ? 'down' : 'flat'), ARROW = { up: '▲ ', down: '▼ ', flat: '' };
const stakeLine = (target, id) => stake(target, id) != null && h('p.stake', h('span', 'You'), yours('b', (el) => { const gain = stake(target, id) ?? 0, dir = way(gain); el.className = `yours ${dir}`; fill(el, ARROW[dir], signed(gain), h('span.sr', ' coins')); }));
/** A holding's gain or loss so far. */
export const gainLine = (p) => yours('span', (el) => { const dir = way(p.profit); el.className = `yours move ${dir}`; fill(el, ARROW[dir], signed(p.profit), ' coins'); });
const listing = (x) => { const at = state.market.depth ? ipoPrices(x.pledged, state.market) : null; return at && [h('span.quiet', 'Projected listing'), h('div.pair', h('span.price', coin(), price(at.lists)), gainChip(x.gain)), h('div.pair.quiet', h('span', 'IPO price'), h('b', price(at.pay)))]; };
const invested = (x) => h('div.pair.sums', h('span.money', { title: 'Coins invested' }, coin(), coins(x.pledged), h('span.sr', ' coins invested')), investors(x.holders));

const long = (name) => (name.length > 12 ? 'xlong' : name.length > 9 ? 'long' : '');
export const teamName = (s) => state.teams.get(s.team)?.name ?? s.team;

/** May this be traded or pledged to right now? 'trade', 'pledge' or null. */
export function openFor(target, x) {
  const phase = state.market.phase, stocks = target === 'team' ? x.players.map((id) => state.stocks.get(id)).filter(Boolean) : [x];
  if (!stocks.length || state.me?.frozen || stocks.some((s) => s.frozen)) return null;
  const { trading, investing } = state.market.paused ?? {};
  if (phase === 'ipo') return investing ? null : 'pledge';
  if (phase !== 'live') return null;
  if (stocks.some((s) => matchFor(s.team)?.on)) return null;
  if (stocks.every((s) => s.status === 'live')) return trading ? null : 'trade';
  return !investing && stocks.every((s) => s.status === 'ipo') ? 'pledge' : null;
}
export const actButton = (target, x, text, { side, cls = 'btn', label } = {}) => h('button', { type: 'button', class: cls, 'aria-label': label, 'data-k': `${side || 'buy'}:${target}:${x.id}`, onclick: () => openTicket({ target, id: x.id, side }) }, text);

/** Buy, invest, or what you already invested. */
function goButton(target, x, can) {
  const mine = can === 'pledge' && state.me?.pledges.find((p) => p.target === target && p.id === x.id), team = target === 'team' ? ' team' : '';
  if (mine) return actButton(target, x, `You: ${coins(mine.coins)}${team && ' in team'}`, { cls: 'btn on', label: `Change your investment in ${x.name}, now ${coins(mine.coins)} coins` });
  return actButton(target, x, can === 'trade' ? `Buy${team}` : team ? 'Invest in team' : 'Invest', { label: `${can === 'trade' ? 'Buy' : 'Invest in'} ${x.name}` });
}
export function playerCard(s) {
  const can = openFor('stock', s);
  return h('article.card',
    h('a.cover', { href: link('player', s.id), 'data-k': `p:${s.id}` }, block('div.top', teamName(s), h('span.team', teamName(s) || 'No team'), h('h3', { class: long(s.name) }, s.name))),
    h('div.body',
      s.status === 'ipo'
        ? [listing(s), invested(s)]
        : [h('div.pair', livePrice('stock', s.id), liveMove('stock', s.id, 'today')), stakeLine('stock', s.id)],
      matchFor(s.team)?.on ? h('p.foot', h('span.playing', 'In a match')) : s.frozen ? h('p.foot', h('span.thin', 'Trading paused')) : s.status !== 'ipo' && isThin(s) ? h('p.foot', thin(s)) : null,
      can && goButton('stock', s, can)));
}
export function teamCard(t) {
  const can = openFor('team', t);
  return h('article.card.wide',
    h('a.cover', { href: link('team', t.id), 'data-k': `t:${t.id}` }, block('div.top', t.name, h('span.team', t.region), h('h3', { class: long(t.name) }, t.name))),
    h('div.body',
      t.level == null ? [t.gain >= 0.005 && h('div.pair', h('span.quiet', 'Projected listing gain'), gainChip(t.gain)), invested(t)] : [h('div.pair', livePrice('team', t.id), liveMove('team', t.id, 'today')), stakeLine('team', t.id)],
      h('p.names', t.players.map((id) => nameOf('stock', id)).join(' · ')),
      matchFor(t.id)?.on ? h('p.foot', h('span.playing', 'In a match')) : t.level != null && isThin(t) ? h('p.foot', thin(t)) : null,
      can && goButton('team', t, can)));
}

export function face(who, spec = 'span.face') {
  const url = avatarUrl(who), el = h(spec, { vars: { '--team': nameColour(who?.name || '?') }, 'aria-hidden': 'true' }, [...(who?.name || '?')][0].toUpperCase());
  if (url) el.append(h('img', { src: url, alt: '', width: 40, height: 40, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }));
  return el;
}

/** Counts down by itself: one shared second hand for the whole page. */
export function clock(until, label) {
  const el = h('div.clock', { role: 'timer', 'aria-label': label });
  el.tickTo = () => { const parts = countdown(until - now()), key = parts.map((p) => p[0]).join(); if (key !== el.key) { el.key = key; fill(el, parts.map(([n, unit]) => h('span', h('b', String(n).padStart(2, '0')), h('i', unit)))); } };
  el.tickTo();
  return el;
}
setInterval(() => { if (!document.hidden) for (const el of document.querySelectorAll('.clock')) el.tickTo(); }, 1000);

export function feed(trades, { hideWhat = false, you = false } = {}) {
  const rows = groupTrades(trades);
  if (!rows.length) return h('p.quiet', you ? 'Nothing yet. Your moves will show up here.' : 'Quiet lately. Be the one to move it.');
  return h('ul.feed', rows.slice(0, 12).map((t) => {
    const w = tradeWords(t), target = t.teamId ? 'team' : 'stock', id = t.teamId || t.stockId;
    return h('li', { class: t.side },
      h('p', you ? h('b', 'You') : t.who?.name ?? 'Someone', ` ${w.verb} `,
        hideWhat && target === hideWhat ? 'this' : h('a', { href: link(target === 'team' ? 'team' : 'player', id) }, nameOf(target, id)),
        w.note && h('small', ` (${w.note})`)),
      h('span.when', t.moved === undefined ? money(coins(t.coins)) : `${t.moved < 0 ? '−' : '+'}${percent(Math.abs(t.moved))}`, h('small', ago(now() - t.at))));
  }));
}

const remember = () => { try { sessionStorage.setItem('back', location.pathname); } catch { /* private mode */ } };
/** The ways to log in, with what each one shows us. Google only where it is set up. */
export const loginButton = () => { const google = state.market?.google; return h('div.login', h('div.ways', h('a.btn.big', { href: '/auth/login', rel: 'nofollow', onclick: remember }, 'Log in with Discord'), google && h('a.btn.big.calm', { href: '/auth/google', rel: 'nofollow', onclick: remember }, 'Log in with Google')),
  h('p', google ? 'Discord shows us your name and picture, Google neither. Your trades go public when the season ends.' : 'We only see your Discord name and picture. Your trades go public when the season ends.')); };
export const note = (cls, ...kids) => h('p.note', { class: cls }, kids);
export const emptyState = (title, text, ...actions) => h('div.empty', h('h2', title), text && h('p', text), h('div.actions', actions));
export const loadingState = (n = 8) => h('div.grid.loading', { 'aria-label': 'Loading', role: 'status' }, Array.from({ length: n }, () => h('div.skeleton')));

/** Replace a list's content without dropping keyboard focus. */
/** All the money in the market. Counts up when it first shows and whenever it changes. */
let shown = 0, rolling = 0;
export function pot() {
  const to = state.market.money ?? 0, out = h('b', { 'aria-hidden': 'true' }), el = h('p.pot', coin(), out, h('span.sr', coins(to)), h('span', 'coins in the market'));
  const from = shown, start = performance.now(), run = ++rolling, still = from === to || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const step = (t) => { const k = still ? 1 : Math.min(1, Math.max(0, (t - start) / 900)); shown = Math.round(from + (to - from) * (1 - (1 - k) ** 3)); fill(out, coins(shown)); if (k < 1 && run === rolling) requestAnimationFrame(step); else if (k < 1) fill(out, coins(to)); };
  step(start); return el;
}
export function repaint(el, ...kids) {
  const k = el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  fill(el, ...kids);
  if (k) [...el.querySelectorAll('[data-k]')].find((x) => x.dataset.k === k)?.focus({ preventScroll: true });
}
export const pills = (label, options, current, pick) => h('div.pills', { role: 'group', 'aria-label': label }, options.map(([value, text]) => h('button', { type: 'button', 'aria-pressed': String(value === current), 'data-k': `${label}:${value}`, onclick: () => pick(value) }, text)));
