// The frame around every page: menu, address, notices. Pages live in views/.
import { h, link, fill, parseRoute, oldHash, coins, cash } from './lib.js';
import { state, on, loadMarket, loadMe, refreshIfOld } from './store.js';
import { NAME, REPOSITORY } from './config.js';
import { onPrices, face, coin, emptyState, loadingState } from './ui.js';
import { closeTicket, askLogin } from './ticket.js';
import front from './views/front.js';
import home from './views/home.js';
import { player, team } from './views/asset.js';
import portfolio from './views/portfolio.js';
import boards from './views/boards.js';
import profile from './views/profile.js';
import how from './views/how.js';
import recap from './views/recap.js';

const VIEWS = { front, home, player, team, portfolio, boards, profile, recap, how, lost: (root) => { root.append(emptyState('Wrong site', 'Nothing here. Rotate back to the market.', h('a.btn', { href: link() }, 'Back to the market'))); return {}; } };
const main = document.querySelector('main'), bar = document.getElementById('notices'), user = document.getElementById('user'), menu = document.getElementById('menu'), admin = h('div', { id: 'admin', hidden: true }), admin2 = h('a', { id: 'admin2', href: '/admin' }, 'Admin'); // in the bar; on a phone in the menu
user.before(admin);
let view = {}, route = null;

const TITLES = { home: 'Valorant market', portfolio: 'Portfolio', boards: 'Leaderboard', how: 'How it works', lost: 'Not found', profile: 'Profile', recap: 'Recap' };
function show() {
  view.leave?.(); closeTicket();
  route = parseRoute(location.pathname);
  const asset = { player: state.stocks, team: state.teams }[route.page]?.get(route.id)?.name, name = asset ? `${asset} stock` : TITLES[route.page] ?? route.id;
  document.title = route.page === 'front' ? NAME : `${name} · ${NAME}`;
  document.body.classList.toggle('front', route.page === 'front');
  for (const a of document.querySelectorAll('nav a[data-page]')) if (a.dataset.page === route.page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  main.replaceChildren(); view = VIEWS[route.page](main, route) || {};
  scrollTo(0, history.state?.y || 0);
}
history.scrollRestoration = 'manual';
let settle; addEventListener('scroll', () => { clearTimeout(settle); settle = setTimeout(() => history.replaceState({ y: scrollY }, ''), 120); }, { passive: true });
function moved() { clearTimeout(settle); menu.open = false; if (state.market) { show(); if (document.activeElement === document.body) main.focus({ preventScroll: true }); refreshIfOld(); } }
addEventListener('popstate', moved);
/** Links between our own pages change the address without loading the site again. */
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.origin !== location.origin || !state.market) return;
  if (parseRoute(a.pathname).page === 'lost') return; // /auth/login and the like
  e.preventDefault(); clearTimeout(settle); history.replaceState({ y: scrollY }, '');
  if (a.pathname !== location.pathname) history.pushState(null, '', a.pathname); else history.replaceState(null, '');
  moved();
});
document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });

function paintUser() {
  const me = state.me;
  fill(user, !state.meKnown ? null : me ? h('a.me', { href: link('portfolio'), 'aria-label': `${me.name}, ${cash(me.cash)} coins to spend` }, face(me), h('span', coin(), cash(me.cash))) : h('button.btn.big', { type: 'button', onclick: askLogin }, 'Log in'));
  document.getElementById('logout').hidden = !me;
  fill(admin, me?.admin && h('a', { href: '/admin' }, 'Admin')); admin.hidden = !me?.admin; if (me?.admin) menu.lastElementChild.prepend(admin2); else admin2.remove();
  const mine = document.getElementById('mine'); mine.hidden = !me; if (me) mine.href = link('profile', me.id);
}
function paintNotices() {
  const paused = state.market?.paused;
  fill(bar, paused && h('p', h('b', paused.trading && paused.investing ? 'All trading and investing is paused.' : paused.trading ? 'All trading is paused.' : 'All investing is paused.')), state.link === 'lost' && h('p.lost', h('b', 'Connection lost.'), ' Prices may be old. Reconnecting…'), state.me?.frozen && h('p.frozen', h('b', 'Your account is frozen.'), ' You can look around, but not trade or invest. Ask the admins if you think that’s wrong.'));
}
on((what, detail) => {
  if (what === 'prices') onPrices(detail);
  if (what === 'me') { paintUser(); paintNotices(); }
  if (what === 'link' || what === 'market') paintNotices();
  if (what === 'phase') { if (state.me) loadMe().catch(() => {}); show(); } else view.update?.(what, detail);
});

async function start() {
  const old = oldHash(location.hash); if (old) history.replaceState(null, '', old);
  if (!main.querySelector('.summary')) main.replaceChildren(loadingState()); // the server's summary stays up until the app can replace it
  loadMe().catch(() => setTimeout(() => loadMe().catch(() => {}), 5000));
  try { await loadMarket(); } catch (e) {
    main.replaceChildren(emptyState('Can’t reach the server', 'It might be your connection, or we’re having a timeout.', h('button.btn', { type: 'button', onclick: start }, 'Try again')));
    return;
  }
  try { const back = sessionStorage.getItem('back'); sessionStorage.removeItem('back'); if (back && ['/', '/valorant'].includes(location.pathname) && !['front', 'lost'].includes(parseRoute(back).page)) history.replaceState(null, '', back); } catch { /* private mode */ }
  show();
}
if (/^https:\/\//.test(REPOSITORY)) fill(document.getElementById('source'), ' ', h('a', { href: REPOSITORY, target: '_blank', rel: 'noopener' }, 'Source code'), '.');
addEventListener('hashchange', () => { const old = oldHash(location.hash); if (old) { history.replaceState(null, '', old); moved(); } });
start();
