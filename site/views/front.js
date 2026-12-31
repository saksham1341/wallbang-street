// The front page of the whole site: what this is, and a door per game.
import { h, link, coins, dayTime } from '../lib.js';
import { state } from '../store.js';
import { clock, livePrice, liveMove, repaint, teamName } from '../ui.js';
import { spot } from './home.js';

const NOW = {
  soon: (m) => ['The buy phase is about to start. First pledges open in:', m.dates.ipoStart, 'Scout the rosters'],
  ipo: (m) => ['Buy phase is on. Put your coins on players before the clock runs out:', m.dates.ipoEnd, 'Pick your players'],
  closed: (m) => ['Opening prices are in. Trading starts in:', m.dates.open, 'See the prices'],
  live: () => ['Trading is open. The biggest movers right now:', null, 'Enter the market'],
  ended: () => ['GG. The season is over and the final ranks are in.', null, 'See how it ended'],
};
export default function front(root) {
  const door = h('section.door');
  root.append(h('div.lobby', h('h1', h('span', 'Fake coins. '), h('span', 'Real opinions.')), h('p.lede', 'The stock market for esports fans: buy the pros you believe in, bet against the ones you don’t, and prove you read the game best.'),
    h('div.doors', door, h('section.door.later', h('h2', 'CS2'), h('p', 'Coming soon')))));
  function paint() {
    const m = state.market, [text, until, go] = NOW[m.phase](m);
    const movers = m.phase === 'live' ? m.stocks.filter((s) => s.status === 'live' && s.price).sort((a, b) => Math.abs(b.change24h || 0) - Math.abs(a.change24h || 0)).slice(0, 3) : [];
    repaint(door, h('h2', h('a', { href: link(), 'data-k': 'title' }, 'Valorant')), h('p', text), until && [clock(until, text), h('p', dayTime(until))],
      movers.length ? h('div.spots', movers.map((s) => spot(teamName(s) || 'No team', s, [livePrice('stock', s.id, 'b'), liveMove('stock', s.id, 'today')]))) : null,
      h('a.btn.big', { href: link(), 'data-k': 'go' }, go), h('p', `Free to play, ${coins(m.rules.startCash)} coins to start. Look around without logging in.`));
  }
  paint();
  return { update(what) { if (what === 'market') paint(); } };
}
