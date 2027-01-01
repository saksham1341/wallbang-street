// Your portfolio: what you're worth, what you hold, what you short, what you invested.
import { h, fill, link, coins, cash, price, signed, change, count, percent, api, dayTime } from '../lib.js';
import { get } from '../api.js';
import { state, nameOf, thing, loadMe, mineMoved } from '../store.js';
import { block, coin, money, moveChip, openFor, actButton, loginButton, emptyState, loadingState, teamName, repaint, badge } from '../ui.js';

const SORTS = { big: ['Biggest', (a, b) => size(b) - size(a)], small: ['Smallest', (a, b) => size(a) - size(b)], up: ['Best profit', (a, b) => (b.profit || 0) - (a.profit || 0)], down: ['Worst profit', (a, b) => (a.profit || 0) - (b.profit || 0)], name: ['A to Z', (a, b) => nameOf(a.target, a.id).localeCompare(nameOf(b.target, b.id))] };
const WORDS = { start: ['Starting coins'], invest: ['Invested in'], back: ['Took back from'], buy: ['Bought'], sell: ['Sold'], short: ['Shorted'], cover: ['Closed short on'], match: ['Match payout:'], closed: ['Short closed:'], roster: ['Roster change:'], correction: ['Correction'] };
const PAGE = 24; // lines of the wallet history to begin with
const size = (p) => p.value ?? p.coins;
let sorted = 'big'; // kept while you look at a player and come back

export default function portfolio(root) {
  const el = h('div'); root.append(el);
  let box, offered, seen = null, asked = 0;
  const ledger = h('section.panel.ledger', { hidden: true }), held = { lines: [], older: null, shown: PAGE };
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
        h('dl', h('div', h('dt', 'Wallet'), h('dd', cash(me.cash))), me.earned > 0 && h('div', h('dt', 'Earned from matches'), h('dd', coins(me.earned))), !before && me.rank && h('div', h('dt', 'Season rank'), h('dd', `#${me.rank}`)))),
      me.pledges.length + me.positions.length > 1 ? h('div.tools.apart', h('div.toolrow', sortBox(me.positions.length > 0))) : null,
      me.pledges.length ? h('section', h('h2.section', 'My investments'), h('div.grid', pledged.map(pledgeCard))) : null,
      long.length ? h('section', h('h2.section', 'Holding'), h('div.grid', long.map(card))) : null,
      short.length ? h('section', h('h2.section', 'Shorting'), h('div.grid', short.map(card))) : null,
      !me.pledges.length && !me.positions.length && emptyState(...{ soon: ['Nothing yet', null], ipo: ['Nothing invested yet', null], closed: ['You sat this one out', null], live: ['Full save', 'Time for a buy round.'], ended: ['Nothing left', null] }[m.phase], h('a.btn', { href: link() }, m.phase === 'live' ? 'Go to the market' : 'See the players')),
      me.recaps?.length ? h('section', h('h2.section', 'Recaps'), h('div.actions', [...me.recaps].reverse().map((c) => h('a.btn.ghost', { href: link('recap', `${c}-${me.id}`) }, m.checkpoints.find((x) => x.id === c)?.name ?? c)))) : null,
      ledger);
    if (me.cash !== seen) { seen = me.cash; readWallet(); }
  }
  /** The wallet history: the newest piece, or with `part` the one before what is shown. */
  async function readWallet(part = null) {
    const mine = ++asked;
    try {
      const w = await get(`${api('wallet')}${part == null ? '' : `?part=${part}`}`); if (mine !== asked) return;
      const known = part == null && held.lines.length ? w.lines.findIndex((l) => JSON.stringify(l) === JSON.stringify(held.lines[0])) : -1;
      if (part != null) { held.lines = [...held.lines, ...w.lines]; held.older = w.older; }
      else if (known >= 0) held.lines = [...w.lines.slice(0, known), ...held.lines]; // only what is new: what was opened stays open
      else Object.assign(held, w);
      paintWallet();
    } catch { if (part == null) seen = null; }
  }
  function paintWallet() {
    ledger.hidden = !held.lines.length;
    repaint(ledger, h('h2', 'Wallet history'), h('ul', held.lines.slice(0, held.shown).map((l) => {
      const [word, after] = WORDS[l.kind], x = l.id && thing(l.target, l.id), name = l.id && nameOf(l.target, l.id);
      return h('li', l.id ? badge(l.target === 'team' ? name : teamName(x || {}) || '') : h('span.badge.own', coin()),
        h('p', word, l.id && [word && ' ', h('a', { href: link(l.target === 'team' ? 'team' : 'player', l.id) }, name)], after, h('small', dayTime(l.at), l.fee > 0 && ` · fee ${cash(l.fee)}`)),
        h('span.sum', h('b', { class: l.coins < 0 ? 'down' : 'up' }, signed(l.coins)), h('small', h('span.sr', 'left in the wallet: '), cash(l.left))));
    })), (held.lines.length > held.shown || held.older != null) && h('div.actions.center', h('button.btn.ghost', { type: 'button', 'data-k': 'older', onclick: () => { held.shown += PAGE * 2; paintWallet(); if (held.lines.length < held.shown && held.older != null) readWallet(held.older); } }, 'Show more')));
  }
  function card(p) {
    const x = thing(p.target, p.id), team = p.target === 'team', short = p.side === 'short', name = nameOf(p.target, p.id), can = x && openFor(p.target, x) === 'trade', first = p.players.filter((q) => q.closesAtPrice);
    return h('article.card.wide', { class: p.side },
      h('a.cover', { href: link(team ? 'team' : 'player', p.id), 'data-k': `h:${p.target}:${p.id}` }, block('div.top', team ? name : teamName(x || {}), h('span.team', team ? 'Whole team' : teamName(x || {}) || 'No team'), h('h3', { class: name.length > 9 ? 'long' : '' }, name))),
      h('div.body', h('div.price', coin(), coins(p.value)), h('span.move', { class: p.profit > 0.005 ? 'up' : p.profit < -0.005 ? 'down' : 'flat' }, `${p.profit > 0.005 ? '▲ ' : p.profit < -0.005 ? '▼ ' : ''}${signed(p.profit)} coins`),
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
      if (what === 'prices') mineMoved(d);
    },
  };
}
