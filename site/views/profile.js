// Anyone's public page: what they're worth, what they back, who they bet against, how they finished.
import { h, fill, link, api, coins, day } from '../lib.js';
import { state, nameOf, thing } from '../store.js';
import { get } from '../api.js';
import { face, coin, moveChip, badge, teamName, emptyState } from '../ui.js';

export default function profile(root, { id }) {
  let gone = false; const el = h('div', h('div.skeleton.short')); root.append(el);
  (async function load() {
    try {
      const p = await get(api('profile', id)); if (gone) return;
      const row = (x) => { const team = x.target === 'team'; return h('li', h('a', { href: link(team ? 'team' : 'player', x.id) }, badge(team ? nameOf('team', x.id) : teamName(thing('stock', x.id) || {})), h('b', nameOf(x.target, x.id)), moveChip(x.gain))); };
      const long = p.holds.filter((x) => x.side === 'long'), short = p.holds.filter((x) => x.side === 'short'), started = ['live', 'ended'].includes(state.market.phase);
      fill(el, h('header.person', face(p, 'span.face.xl'), h('div', h('h1', p.name), h('p.quiet', `Playing since ${day(p.joined)}`, p.id === state.me?.id && [' · ', h('a', { href: link('portfolio') }, 'this is you')])), h('div.sum', h('b.huge', coin(), coins(p.value)), started && p.rank && h('span.quiet', `#${p.rank} this season`))),
        p.finishes.length ? h('ul.medals', p.finishes.map((f) => h('li', { class: f.rank <= 3 ? `p${f.rank}` : '' }, h('b', `#${f.rank}`), f.checkpoint))) : null,
        h('div.cols.even', h('section.panel', h('h2', 'Backing'), long.length ? h('ul.mates', long.map(row)) : h('p.quiet', 'Nobody right now.')), h('section.panel', h('h2', 'Betting against'), short.length ? h('ul.mates', short.map(row)) : h('p.quiet', 'Nobody. No hate here.'))));
    } catch (e) { if (!gone) fill(el, e.network ? emptyState('Can’t load this page', e.message, h('button.btn', { type: 'button', onclick: load }, 'Try again')) : emptyState('No such player', 'Nobody here by that link.', h('a.btn', { href: link('boards') }, 'See the ranks'))); }
  })();
  return { leave() { gone = true; } };
}
