// Home: the IPO board while pledging, a countdown before and after it, the market once trading opens, the podium at the end.
import { h, fill, link, api, coins, count, cash, price, change, search, lettersOf, lettersFirst, day, dayTime, percent, isThin } from '../lib.js';
import { state, now, nameOf, playersOf, thing, mineMoved } from '../store.js';
import { playerCard, teamCard, block, clock, coin, moveChip, loginButton, pills, repaint, badge, openFor, actButton, face, livePrice, teamName, emptyState, pot, investors, gainOf, gainChip } from '../ui.js';
import { get } from '../api.js';
import { openTicket } from '../ticket.js';
import { sortsFor, sorter, emptyOnes } from '../sorts.js';

const REGIONS = [['', 'All'], ['Americas', 'Americas'], ['EMEA', 'EMEA'], ['Pacific', 'Pacific'], ['China', 'China']];
const TIERS = [['', 'All'], ['vct', 'VCT'], ['qualifier', 'Underdogs']];
const PAGE = 24;
const f = { kind: null, tier: '', region: '', q: '', sorts: {}, empty: false, shown: PAGE, mine: false }; // kept while you look at a player and come back
const isBoard = (phase) => phase === 'ipo' || phase === 'soon', kindOf = (phase) => f.kind || (isBoard(phase) ? 'teams' : 'players'), sortOf = (phase) => f.sorts[`${phase}:${kindOf(phase)}`] || sortsFor(phase, kindOf(phase))[0][0];

export default function home(root) {
  const top = h('div'), money = h('div'), spots = h('div'), tools = h('div.tools'), list = h('div'), phase = state.market.phase;
  root.append(top, money, spots, h('section', h('h2.section', { id: 'all' }, phase === 'soon' ? 'Scout the rosters' : phase === 'ipo' ? 'Pick your players' : phase === 'ended' ? 'Final prices' : phase === 'closed' ? 'Opening prices' : 'The whole server'), tools, list));

  const input = h('input', { type: 'search', placeholder: 'Find a player or team', 'aria-label': 'Find a player or team', value: f.q, oninput: (e) => { f.q = e.target.value; f.shown = PAGE; paintList(); } });
  let sort, offered;
  function sortBox() { // the same box for as long as it offers the same, so that it isn't closed under someone's finger
    const kind = kindOf(phase), now = sortOf(phase), list = sortsFor(phase, kind);
    if (offered !== `${phase}:${kind}`) { offered = `${phase}:${kind}`; sort = h('select', { 'aria-label': 'Sort by', onchange: (e) => { f.sorts[offered] = e.target.value; f.shown = PAGE; paintList(); } }, list.map(([v, t]) => h('option', { value: v, selected: v === now }, t))); }
    return list.length > 1 && h('label.sort', h('span', 'Sort'), sort);
  }
  function paintTools() {
    const row = h('div.toolrow');
    row.append(pills('Show', isBoard(phase) ? [['teams', 'Teams'], ['players', 'Players']] : [['players', 'Players'], ['teams', 'Teams']], kindOf(phase), (v) => { f.kind = v; f.shown = PAGE; paintTools(); paintList(); }));
    if (state.market.teams.some((t) => t.tier === 'qualifier')) row.append(pills('Tier', TIERS, f.tier, (v) => { f.tier = v; f.shown = PAGE; paintTools(); paintList(); }));
    row.append(pills('Region', REGIONS, f.region, (v) => { f.region = v; f.shown = PAGE; paintTools(); paintList(); }));
    if (phase === 'ipo' && state.me?.pledges.length) row.append(pills('Investments', [[!f.mine, 'My investments']], f.mine ? !f.mine : null, () => { f.mine = !f.mine; paintTools(); paintList(); }));
    const typing = document.activeElement === input;
    repaint(tools, row, h('div.toolrow', input, sortBox()));
    if (typing) input.focus();
  }
  function paintList() { repaint(list, isBoard(phase) && kindOf(phase) === 'teams' ? ipoBoard(phase, paintList) : marketList(phase, paintList)); }
  function paintMoney() { if (phase !== 'soon') fill(money, pot()); }
  function paintTop() { paintMoney(); fill(top, { soon, ipo: ipoTop, closed, live: liveTop, ended }[phase]()); if (phase === 'live') repaint(spots, h('div', spotlights(), fixtures())); else if (phase === 'ipo') repaint(spots, ipoSpots()); }
  paintTop(); paintTools(); paintList();
  return { update(what, detail) { if (what === 'market' || what === 'me') { paintTop(); if (what === 'me') paintTools(); paintList(); } else if (what === 'prices') { paintMoney(); if (detail) mineMoved(detail); } } };
}

/* ---------- the top of the page, one per phase ---------- */
const hero = (title, text, actions, side) => h('section.hero', h('div.say', h('h1', title), text && h('p', text), actions && h('div.actions', actions)), side);
const until = (title, when, text) => h('div.until', h('h2', title), clock(when, title), h('p', text));
const pitch = () => (state.me || !state.meKnown ? null : loginButton());
const howLink = () => h('a.btn.ghost', { href: link('how') }, 'How it works');

function soon() {
  const d = state.market.dates;
  return hero('Buy phase is coming', '10,000 free coins. Buy your pros, short the rest.', [pitch(), howLink()], until('IPO opens in', d.ipoStart, dayTime(d.ipoStart)));
}
function ipoTop() {
  const m = state.market, d = m.dates, locked = now() >= d.pledgesLock, me = state.me;
  const side = until('IPO closes in', d.ipoEnd, locked ? 'Final hours: add only' : `Changes lock ${dayTime(d.pledgesLock)}`);
  if (locked) side.classList.add('hot');
  if (!me) return [hero('Buy phase', 'Invest before trading opens. More hype, bigger listing gain.', [pitch(), howLink()], side)];
  const spent = me.pledges.reduce((t, p) => t + p.coins, 0);
  return [hero('Buy phase', spent ? null : 'More hype, bigger listing gain.', null, side),
    h('section.wallet', h('div', h('span.quiet', 'Wallet'), h('b.big', coin(), cash(me.cash))), h('div.bar', { role: 'img', 'aria-label': `${coins(spent)} of ${coins(spent + me.cash)} coins invested` }, h('i', { vars: { '--w': `${(100 * spent) / (spent + me.cash || 1)}%` } })),
      h('div.pledges', me.pledges.length ? me.pledges.map((p) => h('button', { type: 'button', 'data-k': `my:${p.target}:${p.id}`, onclick: () => openTicket(p), 'aria-label': `Change investment in ${nameOf(p.target, p.id)}, ${coins(p.coins)} coins` }, badge(p.target === 'team' ? nameOf('team', p.id) : teamName(state.stocks.get(p.id) || {})), nameOf(p.target, p.id), h('b', coins(p.coins)))) : h('span.quiet', 'Who’s your first pick?')))];
}
function closed() {
  const d = state.market.dates;
  return hero('Weapons down', 'Opening prices are in.', state.me ? h('a.btn.big', { href: link('portfolio') }, 'See what I got') : [pitch(), howLink()], until('Trading opens in', d.open, dayTime(d.open)));
}
function liveTop() {
  const m = state.market, c = m.checkpoints.find((x) => !x.closed), me = state.me, i = m.checkpoints.indexOf(c), fresh = me && m.checkpoints.findLast((x) => x.closed && now() - x.closesAt < 7 * 864e5 && me.recaps?.includes(x.id));
  const side = c && until(`${c.name} ends in`, c.closesAt, [`Biggest gain ${i ? `since ${m.checkpoints[i - 1].name}` : 'since the start'} wins it. `, h('a', { href: link('boards') }, 'See the leaderboard')]);
  if (!me) return hero('Buy your pros. Short the hype.', '10,000 free coins. Wins pay you, flops crash the price.', [pitch(), howLink()], side);
  return hero(['You’re worth ', h('span.nowrap', coins(me.value))], [`${cash(me.cash)} coins to spend.`, me.rank ? ` You’re #${me.rank} of ${coins(m.accounts)} this season.` : ''], [h('a.btn.big', { href: link('portfolio') }, 'Portfolio'), fresh ? h('a.btn.ghost', { href: link('recap', `${fresh.id}-${me.id}`) }, `${fresh.name} recap`) : me.positions.length ? null : howLink()], side);
}
let finale = null;
function ended() {
  if (finale && finale.me === state.me?.id) return finale.el;
  const side = h('div.until'), el = hero('GG. Season over', 'Thanks for playing. Fresh start next season.', [h('a.btn.big', { href: link('boards') }, 'Final leaderboard'), state.me ? h('a.btn.ghost', { href: link('portfolio') }, 'My season') : null], side);
  fill(side, h('h2', 'Season champion'), h('div.skeleton.short'));
  get(api('boards')).then((b) => { const r = b.closed.find((c) => c.season)?.season[0]; if (r) fill(side, h('h2', 'Season champion'), h('a.champ', { href: link('profile', r.id) }, face(r), h('b', r.name)), h('p', 'Finished at ', moveChip(r.score), '. Respect.')); else side.remove(); }).catch(() => side.remove());
  finale = { me: state.me?.id, el };
  return el;
}

/* ---------- four fun facts ---------- */
export const spot = (title, s, fact, none) => (s
  ? h('a.spot', { href: link('player', s.id), 'data-k': `spot:${title}:${s.id}` }, block('div.top', teamName(s), h('span.team', title), h('h3', { class: s.name.length > 9 ? 'long' : '' }, s.name)), h('div.fact', fact))
  : h('div.spot.none', h('span.team', title), h('p', none)));
function ipoSpots() {
  const { stocks, teams } = state.market, top = (all, key) => all.reduce((a, b) => (b[key] > (a?.[key] || 0) ? b : a), null);
  const most = top(stocks, 'pledged'), team = top(teams, 'pledged'), crowd = top(stocks, 'holders'), under = top(stocks.filter((s) => state.teams.get(s.team)?.tier === 'qualifier'), 'pledged');
  const put = (x) => x && [coin(), h('b', coins(x.pledged)), h('small', 'invested'), gainChip(gainOf(x.players ? 'team' : 'stock', x))];
  return h('div.spots',
    spot('Top player', most, put(most), 'Nobody yet'),
    team ? h('a.spot', { href: link('team', team.id), 'data-k': `spot:team:${team.id}` }, block('div.top', team.name, h('span.team', 'Top team'), h('h3', { class: team.name.length > 9 ? 'long' : '' }, team.name)), h('div.fact', put(team))) : h('div.spot.none', h('span.team', 'Top team'), h('p', 'Nobody yet')),
    spot('Most investors', crowd, crowd && [h('b', coins(crowd.holders)), h('small', crowd.holders === 1 ? 'investor' : 'investors')], 'Nobody yet'),
    spot('Top underdog', under, put(under), 'Nobody yet'));
}
function spotlights() {
  const all = state.market.stocks.filter((s) => s.status === 'live' && s.price), steady = all.filter((s) => !isThin(s)), on = steady.length ? steady : all, best = (key) => on.reduce((a, b) => (key(b) > (a ? key(a) : 0) ? b : a), null);
  const up = best((s) => s.change24h || 0), down = best((s) => -(s.change24h || 0)), hated = best((s) => s.shorted), loved = best((s) => s.holders);
  return h('div.spots',
    spot('Popping off', up, up && [moveChip(up.change24h), h('small', 'biggest climb today')], 'Nobody yet'),
    spot('Eco round', down, down && [moveChip(down.change24h), h('small', 'biggest drop today')], 'Nobody has dropped today.'),
    spot('Most hated', hated, hated && [h('b', percent(hated.shorted)), h('small', 'of shares shorted')], 'No haters yet. Be the first.'),
    spot('Most held', loved, loved && [h('b', coins(loved.holders)), h('small', 'holders')], 'Nobody holds anything yet.'));
}

/** Matches on now and in the next two days. */
function fixtures() {
  const t = now(), all = (state.market.matches || []).filter((x) => t < x.until && x.at < t + 2 * 864e5).slice(0, 12), name = (id) => (thing('team', id) ? h('a', { href: link('team', id) }, badge(id), h('b', id)) : h('b', id));
  return all.length > 0 && h('section.panel.fixtures', h('h2', 'Matches'), h('ul', all.map((x) => h('li', { class: t >= x.at ? 'on' : '' }, name(x.teams[0]), x.teams[1] && [h('span.quiet', 'v'), name(x.teams[1])], h('span.when', t >= x.at ? h('span.playing', 'Trading locked') : `Locks ${dayTime(x.at)}`)))));
}

/* ---------- lists ---------- */
const inTier = (t) => f.q || !f.tier || t?.tier === f.tier;
const more = (all, shown, repaintAll) => all > shown && h('div.actions.center', h('button.btn.ghost', { type: 'button', 'data-k': 'more', onclick: () => { f.shown += PAGE * 2; repaintAll(); } }, `Show more (${all - shown} left)`));
/** Set aside those with nothing in the orders that start with the least, with a line to bring them in. A search finds everyone. */
function setAside(phase, all, of, repaintAll) {
  const e = !f.q && emptyOnes(phase, sortOf(phase)), none = e ? all.filter((x) => e.none(of(x))) : [];
  if (!none.length) return [all, null];
  return [f.empty ? all : all.filter((x) => !e.none(of(x))), h('button.small.zeros', { type: 'button', 'data-k': 'zeros', 'aria-pressed': String(f.empty), onclick: () => { f.empty = !f.empty; f.shown = PAGE; repaintAll(); } }, `${f.empty ? 'Hide' : 'Show'} ${coins(none.length)} with 0 ${e.word}`)];
}
const playersIn = (team) => state.teams.get(team)?.players || [];
function marketList(phase, repaintAll) {
  const has = search(f.q), team = kindOf(phase) === 'teams', my = f.mine && phase === 'ipo' && state.me?.pledges.length ? new Set(state.me.pledges.flatMap((p) => (p.target === 'team' ? playersIn(p.id) : [p.id]))) : null;
  const by = sorter(phase, kindOf(phase), sortOf(phase), (id) => state.stocks.get(id)), first = lettersFirst(f.q);
  const all = (team ? state.market.teams.filter((t) => inTier(t) && (!f.region || t.region === f.region) && has(t.name, lettersOf(t.name), ...t.players.map((id) => nameOf('stock', id)))) : state.market.stocks.filter((s) => (!my || my.has(s.id)) && inTier(state.teams.get(s.team)) && (!f.region || s.region === f.region) && has(s.name, teamName(s), lettersOf(teamName(s))))).sort((a, b) => first(team ? a.name : teamName(a), team ? b.name : teamName(b)) || (a.status === 'ipo' ? -1 : 0) - (b.status === 'ipo' ? -1 : 0) || by(a, b) || a.name.localeCompare(b.name));
  if (!all.length) return emptyState('Nobody by that name', 'Try fewer letters, or another region.');
  const [list, line] = setAside(phase, all, (x) => x, repaintAll);
  return [line, h('div.grid', { class: team ? 'teams' : '' }, list.slice(0, f.shown).map(team ? teamCard : playerCard)),
    more(list.length, f.shown, repaintAll)];
}

function ipoBoard(phase, repaintAll) {
  const has = search(f.q), pledges = state.me?.pledges || [], onTeam = (id) => pledges.find((p) => p.target === 'team' && p.id === id), onStock = (id) => pledges.find((p) => p.target === 'stock' && p.id === id);
  const sort = sortOf(phase), order = sorter(phase, 'teams', sort), first = lettersFirst(f.q);
  const loose = state.market.stocks.filter((s) => !state.teams.has(s.team));
  const groups = state.market.teams.map((t) => ({ t, players: t.players.map((id) => state.stocks.get(id)).filter(Boolean) })).concat(loose.length ? [{ t: { id: null, name: 'No team', region: '', pledged: 0 }, players: loose }] : [])
    .map((g) => ({ ...g, players: has(g.t.name, g.t.id && lettersOf(g.t.name)) ? g.players : g.players.filter((s) => has(s.name)) }))
    .filter(({ t, players }) => players.length && inTier(t) && (!f.region || t.region === f.region) && (!f.mine || !pledges.length || onTeam(t.id) || players.some((s) => onStock(s.id))))
    .sort((a, b) => first(a.t.id && a.t.name, b.t.id && b.t.name) || (a.t.id == null) - (b.t.id == null) || (sort === 'name' && (a.t.tier === 'qualifier') - (b.t.tier === 'qualifier')) || order(a.t, b.t));
  if (!groups.length) return emptyState('Nobody by that name', 'Try fewer letters, or another region.');
  const [list, line] = setAside(phase, groups, (g) => g.t, repaintAll);
  return [line, h('div.rosters', list.slice(0, f.shown * 2).map(({ t, players }) => {
    const mine = t.id && onTeam(t.id);
    return h('article.roster',
      block('header.top', t.name, h('div.pair', h('h3', { class: t.name.length > 14 ? 'long' : '' }, t.id ? h('a', { href: link('team', t.id), 'data-k': `t:${t.id}` }, t.name) : t.name), phase === 'ipo' && t.id && gainChip(gainOf('team', t))), phase === 'ipo' && h('p', h('span', `${coins(t.pledged)} invested`), t.holders > 0 && investors(t.holders))),
      h('ul', players.map((s) => {
        const p = onStock(s.id);
        return h('li', h('a.name', { href: link('player', s.id), 'data-k': `p:${s.id}` }, s.name), phase === 'ipo' && h('span.sum', { 'aria-label': `${coins(s.pledged)} coins invested` }, coin(), coins(s.pledged)), phase === 'ipo' && (gainChip(gainOf('stock', s)) || h('span.proj')),
          openFor('stock', s) && actButton('stock', s, p ? `You: ${coins(p.coins)}` : 'Invest', { cls: p ? 'mini on' : 'mini', label: p ? `Change your investment in ${s.name}, now ${coins(p.coins)} coins` : `Invest in ${s.name}` }));
      })),
      t.id && openFor('team', t) && actButton('team', t, mine ? `Whole team: ${coins(mine.coins)} coins` : 'Invest in team', { cls: mine ? 'btn teamgo on' : 'btn teamgo', label: mine ? `Change your investment in ${t.name}, now ${coins(mine.coins)} coins` : `Invest in all of ${t.name}` }));
  })), more(list.length, f.shown * 2, repaintAll)];
}
