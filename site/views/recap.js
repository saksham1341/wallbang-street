// One person's checkpoint: gain, rank, best and worst trade, every pick. Private until they share it.
import { h, fill, link, api, coins, count, percent, signed } from '../lib.js';
import { state, nameOf, thing } from '../store.js';
import { get, post } from '../api.js';
import { face, block, badge, teamName, emptyState, loginButton } from '../ui.js';

const teamOf = (p) => (p.target === 'team' ? nameOf('team', p.id) : teamName(thing('stock', p.id) || {}));
const way = (x) => (x > 0.005 ? 'up' : x < -0.005 ? 'down' : 'flat');
const to = (p) => link(p.target === 'team' ? 'team' : 'player', p.id);
export const gainText = (g) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${percent(Math.abs(Math.round(g * 1000) / 1000))}`;

export default function recap(root, { id: key }) {
  let gone = false; const el = h('div', h('div.skeleton.short')), [checkpoint, who] = [key.slice(0, key.indexOf('-')), key.slice(key.indexOf('-') + 1)]; root.append(el);
  let shown;
  async function load() {
    const mine = state.me?.id === who; if (shown === mine) return; shown = mine;
    try { const r = await get(mine ? api('mine', checkpoint) : api('recap', key)); if (!gone && shown === mine) paint(r, mine); } catch (e) {
      if (gone || shown !== mine) return;
      if (e.network || e.status >= 500) fill(el, emptyState('Can’t load this recap', e.message, h('button.btn', { type: 'button', onclick: () => { shown = null; load(); } }, 'Try again')));
      else fill(el, emptyState('No recap here', mine ? null : 'It’s private, or it doesn’t exist.', !state.me && state.meKnown ? loginButton() : h('a.btn', { href: link('boards') }, 'Leaderboard')));
    }
  }
  function paint(r, mine) {
    const best = r.picks[0]?.profit > 0.005 ? r.picks[0] : null, last = r.picks.at(-1), worst = last?.profit < -0.005 ? last : null;
    const card = (title, p, none) => (p ? h('a.spot', { href: to(p) }, block('div.top', teamOf(p), h('span.team', title), h('h3', { class: nameOf(p.target, p.id).length > 9 ? 'long' : '' }, nameOf(p.target, p.id))), h('div.fact', h('b', { class: way(p.profit) }, signed(p.profit)), h('small', p.side === 'short' ? 'coins, short' : 'coins'))) : h('div.spot.none', h('span.team', title), h('p', none)));
    fill(el,
      h('section.worth', h('div', h('h1', `${r.checkpoint.name} recap`), h('b.huge', gainText(r.gain)), h('a.by', { href: link('profile', r.id) }, face(r), r.name)),
        h('dl', r.rank && h('div', h('dt', 'Rank'), h('dd', `#${r.rank}`, h('small', ` of ${coins(r.of)}`))), mine && h('div', h('dt', 'Worth'), h('dd', coins(r.value))), h('div', h('dt', 'Orders'), h('dd', coins(r.trades))))),
      mine && sharing(r),
      h('div.spots.two', card('Best trade', best, 'No winners'), card('Worst trade', worst, 'No losers')),
      h('section.panel', h('h2', count(r.picks.length, 'pick')), h('ul.mates', r.picks.map((p) => h('li', h('a', { href: to(p) }, badge(teamOf(p)), h('b', nameOf(p.target, p.id), p.side === 'short' && h('small', ' short')), h('span.gain', { class: way(p.profit) }, signed(p.profit))))))));
  }
  function sharing(r) {
    const box = h('section.sharing', { 'aria-live': 'polite' }), url = location.origin + link('recap', key);
    const send = async (on) => {
      box.querySelector('button').disabled = true;
      try { r.shared = (await post('/api/share', { checkpoint, on })).shared; draw(); } catch (e) { draw(e.message); }
    };
    function draw(problem) {
      fill(box, r.shared
        ? [h('input', { readonly: true, value: url, 'aria-label': 'Link to your recap', onfocus: (e) => e.target.select() }), h('button.btn', { type: 'button', onclick: async (e) => { try { await navigator.clipboard.writeText(url); e.target.textContent = 'Copied'; } catch { box.querySelector('input').focus(); } } }, 'Copy link'), h('button.btn.ghost', { type: 'button', onclick: () => send(false) }, 'Make private')]
        : [h('button.btn.big', { type: 'button', onclick: () => send(true) }, 'Share recap'), h('span.quiet', 'Only you can see this. Sharing shows every pick.')], problem && h('p.bad', problem));
    }
    draw(); return box;
  }
  if (state.meKnown) load();
  return { update(what) { if (what === 'me') load(); }, leave() { gone = true; } };
}
