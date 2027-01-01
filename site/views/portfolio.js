// Your portfolio: what you're worth, what you hold, what you short, what you invested.
import { h, fill, link, coins, cash, price, signed, change, count, percent } from '../lib.js';
import { state, nameOf, thing, loadMe } from '../store.js';
import { block, coin, money, moveChip, openFor, actButton, feed, loginButton, emptyState, loadingState, teamName, repaint } from '../ui.js';

const SORTS = { big: ['Biggest', (a, b) => size(b) - size(a)], small: ['Smallest', (a, b) => size(a) - size(b)], up: ['Best profit', (a, b) => (b.profit || 0) - (a.profit || 0)], down: ['Worst profit', (a, b) => (a.profit || 0) - (b.profit || 0)], name: ['A to Z', (a, b) => nameOf(a.target, a.id).localeCompare(nameOf(b.target, b.id))] };
const size = (p) => p.value ?? p.coins;
let sorted = 'big'; // kept while you look at a player and come back

export default function portfolio(root) {
  const el = h('div'); root.append(el);
  let last = Date.now(), timer, box, offered;
  function sortBox(profits) { // the same box for as long as it offers the same, so that it isn't closed under someone's finger
    if (offered !== profits) { offered = profits; box = h('label.sort', h('span', 'Sort'), h('select', { 'aria-label': 'Sort by', onchange: (e) => { sorted = e.target.value; paint(); } }, Object.entries(SORTS).filter(([k]) => profits || !['up', 'down'].includes(k)).map(([k, [t]]) => h('option', { value: k, selected: k === sorted }, t)))); }
    return box;
  }
  function paint() {
    const me = state.me, m = state.market;
    if (!state.meKnown) { fill(el, loadingState(4)); return; }
    if (!me) { fill(el, emptyState('Your portfolio lives here', `Log in for ${coins(m.rules.startCash)} free coins.`, loginButton(), h('a.btn.ghost', { href: link() }, 'Just looking'))); return; }
    const start = m.rules.startCash, before = !['live', 'ended'].includes(m.phase), order = SORTS[sorted][1], long = me.positions.filter((p) => p.side === 'long').sort(order), short = me.positions.filter((p) => p.side === 'short').sort(order), pledged = [...me.pledges].sort(SORTS[me.positions.length || !['up', 'down'].includes(sorted) ? sorted : 'big'][1]);
    repaint(el,
      h('section.worth', h('div', h('h1', m.phase === 'ended' ? 'You finished with' : 'You’re worth'), h('b.huge', coin(), coins(me.value)), before ? null : moveChip(me.value / start - 1, 'this season')),
        h('dl', h('div', h('dt', 'Coins to spend'), h('dd', cash(me.cash))), me.earned > 0 && h('div', h('dt', 'Earned from matches'), h('dd', coins(me.earned))), !before && me.rank && h('div', h('dt', 'Season rank'), h('dd', `#${me.rank}`)))),
      me.pledges.length + me.positions.length > 1 ? h('div.tools.apart', h('div.toolrow', sortBox(me.positions.length > 0))) : null,
      me.pledges.length ? h('section', h('h2.section', 'My investments'), h('div.grid', pledged.map(pledgeCard))) : null,
      long.length ? h('section', h('h2.section', 'Holding'), h('div.grid', long.map(card))) : null,
      short.length ? h('section', h('h2.section', 'Shorting'), h('div.grid', short.map(card))) : null,
      !me.pledges.length && !me.positions.length && emptyState(...{ soon: ['Nothing yet', null], ipo: ['Nothing invested yet', null], closed: ['You sat this one out', null], live: ['Full save', 'Time for a buy round.'], ended: ['Nothing left', null] }[m.phase], h('a.btn', { href: link() }, m.phase === 'live' ? 'Go to the market' : 'See the players')),
      me.recaps?.length ? h('section', h('h2.section', 'Recaps'), h('div.actions', [...me.recaps].reverse().map((c) => h('a.btn.ghost', { href: link('recap', `${c}-${me.id}`) }, m.checkpoints.find((x) => x.id === c)?.name ?? c)))) : null,
      me.trades.length ? h('section.panel', h('h2', 'What you did'), feed(me.trades, { you: true })) : null);
  }
  function card(p) {
    const x = thing(p.target, p.id), team = p.target === 'team', short = p.side === 'short', name = nameOf(p.target, p.id), can = x && openFor(p.target, x) === 'trade', first = p.players.filter((q) => q.closesAtPrice);
    return h('article.card.wide', { class: p.side },
      h('a.cover', { href: link(team ? 'team' : 'player', p.id), 'data-k': `h:${p.target}:${p.id}` }, block('div.top', team ? name : teamName(x || {}), h('span.team', team ? 'Whole team' : teamName(x || {}) || 'No team'), h('h3', { class: name.length > 9 ? 'long' : '' }, name))),
      h('div.body', h('div.price', coin(), coins(p.value)), state.market.phase !== 'closed' && h('span.move', { class: p.profit > 0.005 ? 'up' : p.profit < -0.005 ? 'down' : 'flat' }, `${p.profit > 0.005 ? '▲ ' : p.profit < -0.005 ? '▼ ' : ''}${signed(p.profit)} coins`),
        short && h('p.foot', p.closesAtPrice ? ['Closes by itself if the price hits ', h('b', price(p.closesAtPrice)), x?.price ? ` (now ${price(x.price)})` : ''] : `${count(first.length, 'short')}, one per player. Each closes by itself if that price climbs too high.`),
        team && short && h('details.more', h('summary', 'Closing prices'), h('dl', first.map((q) => [h('dt', q.name), h('dd', price(q.closesAtPrice))]))),
        can && actButton(p.target, x, short ? 'Close short' : 'Sell', { side: short ? 'cover' : 'sell', cls: short ? 'btn short' : 'btn', label: short ? `Close the short on ${name}` : `Sell ${name}` })));
  }
  function pledgeCard(p) {
    const x = thing(p.target, p.id), team = p.target === 'team', name = nameOf(p.target, p.id);
    return h('article.card', h('a.cover', { href: link(team ? 'team' : 'player', p.id), 'data-k': `h:${p.target}:${p.id}` }, block('div.top', team ? name : teamName(x || {}), h('span.team', team ? 'Whole team' : teamName(x || {}) || 'No team'), h('h3', { class: name.length > 9 ? 'long' : '' }, name))),
      h('div.body', h('div.price', coin(), coins(p.coins)), h('span.quiet', 'invested by you'), x && openFor(p.target, x) === 'pledge' && actButton(p.target, x, 'Change', { label: `Change investment in ${name}` })));
  }
  paint(); if (state.me) loadMe().catch(() => {});
  return {
    update(what, d) {
      if (what === 'market' || what === 'me') paint();
      // your own prices moved: ask for fresh totals, at most every 20 seconds
      if (what === 'prices' && !timer && state.me?.positions.some((p) => p.players.some((q) => d.stock.has(q.id)))) timer = setTimeout(() => { timer = null; last = Date.now(); if (!document.hidden) loadMe().catch(() => {}); }, Math.max(1500, 20_000 - (Date.now() - last)));
    },
    leave() { clearTimeout(timer); },
  };
}
