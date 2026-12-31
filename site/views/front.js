// The front page of the whole site: what this is, and a door per game.
import { h, fill, link, dayTime } from '../lib.js';
import { state } from '../store.js';
import { clock, livePrice, liveMove, repaint, teamName, pot } from '../ui.js';
import { spot } from './home.js';

const NOW = {
  soon: (m) => ['IPO opens in', m.dates.ipoStart, 'Scout the rosters'],
  ipo: (m) => ['IPO closes in', m.dates.ipoEnd, 'Pick your players'],
  closed: (m) => ['Trading opens in', m.dates.open, 'See the prices'],
  live: () => ['Biggest movers today', null, 'Enter the market'],
  ended: () => ['GG. Season over.', null, 'See how it ended'],
};
export default function front(root) {
  const door = h('section.door'), money = h('div');
  root.append(h('div.lobby', h('h1', h('span', 'Fake coins. '), h('span', 'Real opinions.')), h('p.lede', 'The esports stock market. Buy the pros you believe in, short the ones you don’t.'), money,
    h('div.doors', door, h('section.door.later', h('h2', 'CS2'), h('p', 'Coming soon')))));
  function paint() {
    const m = state.market, [text, until, go] = NOW[m.phase](m);
    const movers = m.phase === 'live' ? m.stocks.filter((s) => s.status === 'live' && s.price).sort((a, b) => Math.abs(b.change24h || 0) - Math.abs(a.change24h || 0)).slice(0, 3) : [];
    if (m.phase !== 'soon') fill(money, pot());
    repaint(door, h('h2', h('a', { href: link(), 'data-k': 'title' }, 'Valorant')), h('p', text), until && [clock(until, text), h('p', dayTime(until))],
      movers.length ? h('div.spots', movers.map((s) => spot(teamName(s) || 'No team', s, [livePrice('stock', s.id, 'b'), liveMove('stock', s.id, 'today')]))) : null,
      h('a.btn.big', { href: link(), 'data-k': 'go' }, go));
  }
  paint();
  return { update(what) { if (what === 'market') paint(); else if (what === 'prices') fill(money, pot()); } };
}
