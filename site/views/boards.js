// The ranks: the checkpoint being played, the season, and finished checkpoints.
import { h, fill, link, api, coins, change, day, dayTime } from '../lib.js';
import { state } from '../store.js';
import { get } from '../api.js';
import { face, coin, moveChip, pills, clock, emptyState } from '../ui.js';

let tab = null;
export default function boards(root) {
  const el = h('div', h('div.skeleton.short')); root.append(h('h1.page', 'Leaderboard'), el);
  let data, gone = false;
  async function load() {
    try { data = await get(api('boards')); if (!gone) paint(); } catch (e) { if (!gone) fill(el, emptyState('Can’t load the leaderboard', e.message, h('button.btn', { type: 'button', onclick: load }, 'Try again'))); }
  }
  function paint() {
    const m = state.market, live = m.phase === 'live', started = live || m.phase === 'ended', final = data.closed.find((c) => c.season);
    if (!started) { fill(el, emptyState('No leaderboard yet', 'They start when trading opens. Everyone begins with the same coins.', h('a.btn', { href: link() }, 'Back to the players'))); return; }
    const tabs = [...(data.checkpoint ? [['now', data.checkpoint.name]] : []), ['season', 'Season'], ...data.closed.map((c) => [c.id, `${c.name} ✓`]).reverse()];
    if (!tabs.some(([v]) => v === tab)) tab = data.checkpoint ? 'now' : 'season';
    const past = data.closed.find((c) => c.id === tab), rows = tab === 'now' ? data.checkpoint.rows : tab === 'season' ? final?.season || data.season : past.rows, byGain = tab !== 'season';
    fill(el, pills('Board', tabs, tab, (v) => { tab = v; paint(); el.querySelector('.pills [aria-pressed=true]')?.focus(); }),
      h('p.lede', tab === 'now' ? ['Biggest gain since the last checkpoint wins. Closes ', dayTime(data.checkpoint.closesAt), '. What counts is your average over the last three days, so a last-minute pump won’t save you.'] : tab === 'season' ? (final ? 'Final. These are the best of the season.' : 'Who is worth the most right now.') : `Finished ${day(past.closedAt)}. Ranked by gain.`),
      rows.length ? [podium(rows.slice(0, 3), byGain), h('ol.board', { start: 4 }, rows.slice(3).map((r) => line(r, byGain)))] : emptyState('Nobody here', 'This one had no players.'),
      state.me && !rows.some((r) => r.id === state.me.id) ? h('p.note.info', tab === 'season' && state.me.rank ? `You’re #${state.me.rank}. The list shows the top 100.` : 'You’re not on this list. It shows the top 100 who were there from its start.') : null);
  }
  const score = (r, byGain) => (byGain ? moveChip(r.gain) : h('span.money', coin(), coins(r.value)));
  const you = (r) => (r.id === state.me?.id ? 'me' : '');
  const podium = (rows, g) => h('ol.podium', rows.map((r) => h('li', { class: `p${r.rank} ${you(r)}` }, h('a', { href: link('profile', r.id) }, h('b.rank', String(r.rank)), face(r), h('span.who', r.name, you(r) && h('small', ' (you)')), score(r, g)))));
  const line = (r, g) => h('li', { class: you(r) }, h('a', { href: link('profile', r.id) }, h('b.rank', String(r.rank)), face(r), h('span.who', r.name, you(r) && h('small', ' (you)')), score(r, g)));
  load();
  return { update(what) { if (what === 'me' && data) paint(); }, leave() { gone = true; } };
}
