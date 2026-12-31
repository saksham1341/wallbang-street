// The ranks: the checkpoint being played, the season, and finished checkpoints.
import { h, fill, link, api, coins, percent, day, dayTime } from '../lib.js';
import { state, thing } from '../store.js';
import { get } from '../api.js';
import { face, coin, moveChip, pills, cups, emptyState } from '../ui.js';
import { spot } from './home.js';

let tab = null;
export default function boards(root) {
  const el = h('div', h('div.skeleton.short')); root.append(h('h1.page', 'Leaderboard'), el);
  let data, gone = false;
  async function load() {
    try { data = await get(api('boards')); if (!gone) paint(); } catch (e) { if (!gone) fill(el, emptyState('Can’t load the leaderboard', e.message, h('button.btn', { type: 'button', onclick: load }, 'Try again'))); }
  }
  function paint() {
    const m = state.market, live = m.phase === 'live', started = live || m.phase === 'ended', final = data.closed.find((c) => c.season);
    if (!started) { fill(el, emptyState('No leaderboard yet', 'Starts when trading opens.', h('a.btn', { href: link() }, 'Back to the players'))); return; }
    const tabs = [...(data.checkpoint ? [['now', data.checkpoint.name]] : []), ['season', 'Season'], ...data.closed.map((c) => [c.id, `${c.name} ✓`]).reverse()];
    if (!tabs.some(([v]) => v === tab)) tab = data.checkpoint ? 'now' : 'season';
    const past = data.closed.find((c) => c.id === tab), rows = tab === 'now' ? data.checkpoint.rows : tab === 'season' ? final?.season || data.season : past.rows, byGain = tab !== 'season';
    fill(el, pills('Board', tabs, tab, (v) => { tab = v; paint(); el.querySelector('.pills [aria-pressed=true]')?.focus(); }),
      h('p.lede', tab === 'now' ? ['Biggest gain wins, averaged over the last 3 days. Closes ', dayTime(data.checkpoint.closesAt), '.'] : tab === 'season' ? (final ? 'Final' : 'Ranked by worth') : `Finished ${day(past.closedAt)} · ${coins(past.results.fans)} fans · ${coins(past.results.trades)} orders`),
      past && state.me?.recaps?.includes(past.id) && h('a.btn.big', { href: link('recap', `${past.id}-${state.me.id}`) }, 'My recap'),
      rows.length ? [podium(rows.slice(0, 3), byGain), past && results(past.results), h('ol.board', { start: 4 }, rows.slice(3).map((r) => line(r, byGain)))] : emptyState('Nobody here', 'This one had no players.'),
      state.me && !rows.some((r) => r.id === state.me.id) ? h('p.note.info', tab === 'season' && state.me.rank ? `You’re #${state.me.rank}.` : 'You’re not in this top 100.') : null);
  }
  const results = ({ climb, drop, held, shorted }) => { const at = (x) => x && thing('stock', x.id); return h('div.spots.after',
    spot('Biggest climb', at(climb), climb && moveChip(climb.change), 'Nobody climbed'), spot('Biggest drop', at(drop), drop && moveChip(drop.change), 'Nobody dropped'),
    spot('Most held', at(held), held && [h('b', coins(held.holders)), h('small', 'holders')], 'Nobody'), spot('Most shorted', at(shorted), shorted && [h('b', percent(shorted.shorted)), h('small', 'of shares')], 'Nobody')); };
  const won = (r) => cups(data.closed.filter((c) => c.rows[0]?.id === r.id).map((c) => c.name));
  const score = (r, byGain) => (byGain ? moveChip(r.gain) : h('span.money', coin(), coins(r.value)));
  const you = (r) => (r.id === state.me?.id ? 'me' : '');
  const podium = (rows, g) => h('ol.podium', rows.map((r) => h('li', { class: `p${r.rank} ${you(r)}` }, h('a', { href: link('profile', r.id) }, h('b.rank', String(r.rank)), face(r), h('span.who', r.name, you(r) && h('small', ' (you)'), won(r)), score(r, g)))));
  const line = (r, g) => h('li', { class: you(r) }, h('a', { href: link('profile', r.id) }, h('b.rank', String(r.rank)), face(r), h('span.who', r.name, you(r) && h('small', ' (you)'), won(r)), score(r, g)));
  load();
  return { update(what) { if (what === 'me' && data) paint(); }, leave() { gone = true; } };
}
