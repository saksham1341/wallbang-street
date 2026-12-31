// Anyone's public page: their score, rank and finishes. What they're worth and hold stays hidden until the season ends.
import { h, fill, link, api, day } from '../lib.js';
import { state } from '../store.js';
import { get } from '../api.js';
import { face, moveChip, cups, emptyState } from '../ui.js';

export default function profile(root, { id }) {
  let gone = false; const el = h('div', h('div.skeleton.short')); root.append(el);
  (async function load() {
    try {
      const p = await get(api('profile', id)); if (gone) return;
      const started = ['live', 'ended'].includes(state.market.phase);
      fill(el, h('header.person', face(p, 'span.face.xl'), h('div', h('h1', p.name, cups(p.finishes.filter((f) => f.rank === 1).map((f) => f.checkpoint))), h('p.quiet', `Playing since ${day(p.joined)}`, p.id === state.me?.id && [' · ', h('a', { href: link('portfolio') }, 'this is you')])), h('div.sum', started && p.rank && h('b.huge', `#${p.rank}`), started && h('span', moveChip(p.score, 'this season')))),
        p.finishes.length ? h('ul.medals', p.finishes.map((f) => h('li', { class: f.rank <= 3 ? `p${f.rank}` : '' }, h('b', `#${f.rank}`), f.checkpoint)))  : h('p.quiet', 'No finishes yet'));
    } catch (e) { if (!gone) fill(el, e.network ? emptyState('Can’t load this page', e.message, h('button.btn', { type: 'button', onclick: load }, 'Try again')) : emptyState('No such player', 'Nobody here by that link.', h('a.btn', { href: link('boards') }, 'See the leaderboard'))); }
  })();
  return { leave() { gone = true; } };
}
