// The owner's page: which view is open, and reloading it. Views are in views.js (people, log, season) and market.js (players, teams, matches).
import { h, fill, learnColours } from '/lib.js';
import { names, read, load } from '/admin/kit.js';
import { overview, people, log, season } from '/admin/views.js';
import { rosters, players, teams, matches } from '/admin/market.js';

const VIEWS = { overview: ['Overview', overview], people: ['People', people], rosters: ['Rosters', rosters], log: ['Log', log], players: ['Players', players], teams: ['Teams', teams], matches: ['Matches', matches], season: ['Season', season] };
const main = document.querySelector('main'), tabs = document.getElementById('tabs'), updated = document.getElementById('updated'), again = document.getElementById('again');
let shown = null, at = 0;

/** '#people/123' -> ['people', '123'] */
function route() {
  const [page, ...rest] = location.hash.slice(1).split('/'); let id = ''; try { id = decodeURIComponent(rest.join('/')); } catch { /* a broken address */ }
  return Object.hasOwn(VIEWS, page) ? [page, id] : ['overview', ''];
}
async function loadNames() {
  const n = await read('names'); names.phase = n.phase; names.startCash = n.startCash;
  names.players = new Map(n.players.map((p) => [p.id, p])); names.teams = new Map(n.teams.map((t) => [t.id, t])); learnColours(n.teams);
}
const stamp = () => { at = Date.now(); fill(updated, new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })); };
function paintTabs(page) {
  if (!tabs.firstChild) fill(tabs, Object.entries(VIEWS).map(([k, [name]]) => h('a', { href: `#${k}`, 'data-page': k }, name)));
  for (const a of tabs.children) if (a.dataset.page === page) { a.setAttribute('aria-current', 'page'); tabs.scrollTo({ left: a.offsetLeft - tabs.clientWidth / 2 + a.clientWidth / 2 }); } else a.removeAttribute('aria-current');
}
async function show() {
  const [page, id] = route(), box = h('div.view'); document.title = `${VIEWS[page][0]} · Admin`; paintTabs(page); fill(main, box); scrollTo(0, 0);
  const view = { root: h('div.view'), id, again: null }; shown = view;
  await load(box, () => (names.phase ? null : loadNames()), () => { view.again = VIEWS[page][1](view.root, id) ?? null; stamp(); return view.root; }, 6);
}
/** After an action, and when asked: the same view with what is true now. */
window.refresh = async () => { const view = shown; again.disabled = true; try { await loadNames(); if (view === shown) { if (view.again) await view.again(); else await show(); stamp(); } } catch { await show(); } finally { again.disabled = false; } };
again.addEventListener('click', window.refresh);
addEventListener('hashchange', () => { document.querySelector('dialog[open]')?.close(); show().then(() => main.focus({ preventScroll: true })); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && at && Date.now() - at > 120_000 && !document.querySelector('dialog[open]') && !main.contains(document.activeElement)) window.refresh(); });
show();
