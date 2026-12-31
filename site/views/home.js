// Home: the IPO board while pledging, a countdown before and after it, the market once trading opens, the podium at the end.
import { h, fill, link, api, coins, cash, price, change, search, day, dayTime, percent } from '../lib.js';
import { state, now, nameOf, playersOf } from '../store.js';
import { playerCard, teamCard, block, clock, coin, money, moveChip, loginButton, pills, repaint, badge, openFor, actButton, face, livePrice, teamName, emptyState } from '../ui.js';
import { get } from '../api.js';
import { openTicket } from '../ticket.js';

const REGIONS = [['', 'All'], ['Americas', 'Americas'], ['EMEA', 'EMEA'], ['Pacific', 'Pacific'], ['China', 'China']];
const SORTS = { backed: 'Most held', up: 'Climbing', down: 'Falling', hated: 'Most shorted', high: 'Highest price', low: 'Lowest price', name: 'A to Z' };
const PAGE = 24;
const f = { kind: 'players', region: '', q: '', sort: 'backed', shown: PAGE, mine: false }; // kept while you look at a player and come back

export default function home(root) {
  const top = h('div'), spots = h('div'), tools = h('div.tools'), list = h('div'), phase = state.market.phase;
  const board = phase === 'ipo' || phase === 'soon';
  root.append(top, spots, h('section', h('h2.section', { id: 'all' }, phase === 'soon' ? 'Scout the rosters' : phase === 'ipo' ? 'Pick your players' : phase === 'ended' ? 'Final prices' : phase === 'closed' ? 'Opening prices' : 'The whole server'), tools, list));

  const input = h('input', { type: 'search', placeholder: 'Find a player or team', 'aria-label': 'Find a player or team', value: f.q, oninput: (e) => { f.q = e.target.value; f.shown = PAGE; paintList(); } });
  const sort = h('select', { 'aria-label': 'Sort by', onchange: (e) => { f.sort = e.target.value; f.shown = PAGE; paintList(); } }, Object.entries(SORTS).filter(([v]) => phase === 'live' || !['up', 'down', 'hated'].includes(v)).map(([v, t]) => h('option', { value: v, selected: v === f.sort }, t)));
  function paintTools() {
    const row = h('div.toolrow');
    if (!board) row.append(pills('Show', [['players', 'Players'], ['teams', 'Teams']], f.kind, (v) => { f.kind = v; f.shown = PAGE; paintTools(); paintList(); }));
    row.append(pills('Region', REGIONS, f.region, (v) => { f.region = v; f.shown = PAGE; paintTools(); paintList(); }));
    if (phase === 'ipo' && state.me?.pledges.length) row.append(pills('Investments', [[!f.mine, 'My investments']], f.mine ? !f.mine : null, () => { f.mine = !f.mine; paintTools(); paintList(); }));
    const typing = document.activeElement === input;
    repaint(tools, row, h('div.toolrow', input, board ? null : h('label.sort', h('span', 'Sort'), sort)));
    if (typing) input.focus();
  }
  function paintList() { repaint(list, board ? ipoBoard(phase) : marketList(paintList)); }
  function paintTop() { fill(top, { soon, ipo: ipoTop, closed, live: liveTop, ended }[phase]()); if (phase === 'live') repaint(spots, spotlights()); }
  paintTop(); paintTools(); paintList();
  return { update(what) { if (what === 'market' || what === 'me') { paintTop(); if (what === 'me') paintTools(); paintList(); } } };
}

/* ---------- the top of the page, one per phase ---------- */
const hero = (title, text, actions, side) => h('section.hero', h('div.say', h('h1', title), h('p', text), actions && h('div.actions', actions)), side);
const until = (title, when, text) => h('div.until', h('h2', title), clock(when, title), h('p', text));
const pitch = () => (state.me || !state.meKnown ? null : loginButton());
const howLink = () => h('a.btn.ghost', { href: link('how') }, 'How it works');

function soon() {
  const d = state.market.dates;
  return hero('Buy phase is coming', 'Get 10,000 free coins. Buy the pros you believe in, short the ones you don’t, and climb the leaderboard all season.', [pitch(), howLink()], until('IPO opens in', d.ipoStart, `The IPO opens ${dayTime(d.ipoStart)}. No rush: early or late, everyone pays the same.`));
}
function ipoTop() {
  const m = state.market, d = m.dates, locked = now() >= d.pledgesLock, me = state.me;
  const side = until('IPO closes in', d.ipoEnd, locked ? 'Final hours: you can only add coins now.' : `You can change your mind until ${dayTime(d.pledgesLock)}. After that, you can only add coins.`);
  if (locked) side.classList.add('hot');
  if (!me) return hero('Buy phase', 'Put coins on the players you believe in. When the IPO ends, coins turn into shares. The more a player gets, the higher their price starts.', [pitch(), howLink()], side);
  const spent = me.pledges.reduce((t, p) => t + p.coins, 0);
  return [hero('Buy phase', spent ? 'Coins you leave here can still be used once trading opens.' : 'Put coins on players or whole teams below. The more a player gets, the higher their price starts.', null, side),
    h('section.wallet', h('div', h('span.quiet', 'Coins left'), h('b.big', coin(), cash(me.cash))), h('div.bar', { role: 'img', 'aria-label': `${coins(spent)} of ${coins(spent + me.cash)} coins invested` }, h('i', { vars: { '--w': `${(100 * spent) / (spent + me.cash || 1)}%` } })),
      h('div.pledges', me.pledges.length ? me.pledges.map((p) => h('button', { type: 'button', 'data-k': `my:${p.target}:${p.id}`, onclick: () => openTicket(p), 'aria-label': `Change investment in ${nameOf(p.target, p.id)}, ${coins(p.coins)} coins` }, badge(p.target === 'team' ? nameOf('team', p.id) : teamName(state.stocks.get(p.id) || {})), nameOf(p.target, p.id), h('b', coins(p.coins)))) : h('span.quiet', 'Nothing invested yet. Who’s your first pick?')))];
}
function closed() {
  const d = state.market.dates;
  return hero('Weapons down', 'The IPO is over and shares are handed out. These are the opening prices. Buying, selling and shorting start soon.', state.me ? h('a.btn.big', { href: link('portfolio') }, 'See what I got') : [pitch(), howLink()], until('Trading opens in', d.open, dayTime(d.open)));
}
function liveTop() {
  const m = state.market, c = m.checkpoints.find((x) => !x.closed), me = state.me, i = m.checkpoints.indexOf(c);
  const side = c && until(`${c.name} ends in`, c.closesAt, [`Biggest gain ${i ? `since ${m.checkpoints[i - 1].name}` : 'since the start'} wins it. `, h('a', { href: link('boards') }, 'See the leaderboard')]);
  if (!me) return hero('Buy your pros. Short the hype.', 'The stock market for Valorant esports, played with 10,000 free coins. Prices move only when fans buy and sell.', [pitch(), howLink()], side);
  return hero(['You’re worth ', h('span.nowrap', coins(me.value))], [`${cash(me.cash)} coins ready to spend.`, me.rank ? ` You’re #${me.rank} of ${coins(m.accounts)} this season.` : ''], [h('a.btn.big', { href: link('portfolio') }, 'Portfolio'), me.positions.length ? null : howLink()], side);
}
let finale = null;
function ended() {
  if (finale && finale.me === state.me?.id) return finale.el;
  const side = h('div.until'), el = hero('GG. Season over', 'Trading is closed for good. Thanks for playing. Everyone starts fresh next season.', [h('a.btn.big', { href: link('boards') }, 'Final leaderboard'), state.me ? h('a.btn.ghost', { href: link('portfolio') }, 'My season') : null], side);
  fill(side, h('h2', 'Season champion'), h('div.skeleton.short'));
  get(api('boards')).then((b) => { const r = b.closed.find((c) => c.season)?.season[0]; if (r) fill(side, h('h2', 'Season champion'), h('a.champ', { href: link('profile', r.id) }, face(r), h('b', r.name)), h('p', 'Finished with ', money(coins(r.value)), '. Respect.')); else side.remove(); }).catch(() => side.remove());
  finale = { me: state.me?.id, el };
  return el;
}

/* ---------- four fun facts ---------- */
export const spot = (title, s, fact, none) => (s
  ? h('a.spot', { href: link('player', s.id), 'data-k': `spot:${title}:${s.id}` }, block('div.top', teamName(s), h('span.team', title), h('h3', { class: s.name.length > 9 ? 'long' : '' }, s.name)), h('div.fact', fact))
  : h('div.spot.none', h('span.team', title), h('p', none)));
function spotlights() {
  const on = state.market.stocks.filter((s) => s.status === 'live' && s.price), best = (key) => on.reduce((a, b) => (key(b) > (a ? key(a) : 0) ? b : a), null);
  const up = best((s) => s.change24h || 0), down = best((s) => -(s.change24h || 0)), hated = best((s) => s.shorted), loved = best((s) => s.holders);
  return h('div.spots',
    spot('Popping off', up, up && [moveChip(up.change24h), h('small', 'biggest climb today')], 'Nobody has climbed today. Yet.'),
    spot('Eco round', down, down && [moveChip(down.change24h), h('small', 'biggest drop today')], 'Nobody has dropped today.'),
    spot('Most hated', hated, hated && [h('b', percent(hated.shorted)), h('small', 'of shares shorted')], 'No haters yet. Be the first.'),
    spot('Most held', loved, loved && [h('b', coins(loved.holders)), h('small', 'holders')], 'Nobody holds anything yet.'));
}

/* ---------- lists ---------- */
function marketList(repaintAll) {
  const has = search(f.q), team = f.kind === 'teams', v = (x) => (team ? x.level : x.price) ?? -1;
  const by = { backed: (a, b) => b.holders - a.holders, up: (a, b) => (b.change24h ?? -9) - (a.change24h ?? -9), down: (a, b) => (a.change24h ?? 9) - (b.change24h ?? 9), high: (a, b) => v(b) - v(a), low: (a, b) => v(a) - v(b), name: (a, b) => a.name.localeCompare(b.name), hated: (a, b) => hate(b) - hate(a) }[f.sort];
  const hate = (x) => (team ? x.players.reduce((t, id) => t + (state.stocks.get(id)?.shorted || 0), 0) / (x.players.length || 1) : x.shorted);
  const all = (team ? state.market.teams.filter((t) => (!f.region || t.region === f.region) && has(t.name, ...t.players.map((id) => nameOf('stock', id)))) : state.market.stocks.filter((s) => (!f.region || s.region === f.region) && has(s.name, teamName(s)))).sort((a, b) => (a.status === 'ipo' ? -1 : 0) - (b.status === 'ipo' ? -1 : 0) || by(a, b) || a.name.localeCompare(b.name));
  if (!all.length) return emptyState('Nobody by that name', 'Try fewer letters, or another region.');
  return [h('div.grid', { class: team ? 'teams' : '' }, all.slice(0, f.shown).map(team ? teamCard : playerCard)),
    all.length > f.shown && h('div.actions.center', h('button.btn.ghost', { type: 'button', 'data-k': 'more', onclick: () => { f.shown += PAGE * 2; repaintAll(); } }, `Show more (${all.length - f.shown} left)`))];
}

function ipoBoard(phase) {
  const has = search(f.q), pledges = state.me?.pledges || [], onTeam = (id) => pledges.find((p) => p.target === 'team' && p.id === id), onStock = (id) => pledges.find((p) => p.target === 'stock' && p.id === id);
  const loose = state.market.stocks.filter((s) => !state.teams.has(s.team));
  const groups = state.market.teams.map((t) => ({ t, players: t.players.map((id) => state.stocks.get(id)).filter(Boolean) })).concat(loose.length ? [{ t: { id: null, name: 'No team', region: '', pledged: 0 }, players: loose }] : [])
    .map((g) => ({ ...g, players: has(g.t.name) ? g.players : g.players.filter((s) => has(s.name)) }))
    .filter(({ t, players }) => players.length && (!f.region || t.region === f.region) && (!f.mine || !pledges.length || onTeam(t.id) || players.some((s) => onStock(s.id))))
    .sort((a, b) => a.t.name.localeCompare(b.t.name));
  if (!groups.length) return emptyState('Nobody by that name', 'Try fewer letters, or another region.');
  return h('div.rosters', groups.map(({ t, players }) => {
    const mine = t.id && onTeam(t.id);
    return h('article.roster',
      block('header.top', t.name, h('h3', { class: t.name.length > 14 ? 'long' : '' }, t.id ? h('a', { href: link('team', t.id), 'data-k': `t:${t.id}` }, t.name) : t.name), phase === 'ipo' && h('p', `${coins(t.pledged)} coins invested`)),
      h('ul', players.map((s) => {
        const p = onStock(s.id);
        return h('li', h('a.name', { href: link('player', s.id), 'data-k': `p:${s.id}` }, s.name), phase === 'ipo' && h('span.sum', { 'aria-label': `${coins(s.pledged)} coins invested` }, coin(), coins(s.pledged)),
          openFor('stock', s) && actButton('stock', s, p ? `You: ${coins(p.coins)}` : 'Invest', { cls: p ? 'mini on' : 'mini', label: p ? `Change your investment in ${s.name}, now ${coins(p.coins)} coins` : `Invest in ${s.name}` }));
      })),
      t.id && openFor('team', t) && actButton('team', t, mine ? `Whole team: ${coins(mine.coins)} coins` : 'Invest in team', { cls: mine ? 'btn teamgo on' : 'btn teamgo', label: mine ? `Change your investment in ${t.name}, now ${coins(mine.coins)} coins` : `Invest in all of ${t.name}` }));
  }));
}
