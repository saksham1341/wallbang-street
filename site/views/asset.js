// A player's page and a team's page: price, line, what you hold, what others did.
import { h, fill, link, api, coins, price, signed, percent, count, calendarTeam, dayTime } from '../lib.js';
import { state, now, thing, nameOf } from '../store.js';
import { get } from '../api.js';
import { chart } from '../chart.js';
import { block, live, livePrice, liveMove, moveChip, openFor, actButton, thin, feed, clock, coin, money, note, badge, teamName, emptyState, repaint, loginButton } from '../ui.js';

export const player = (root, { id }) => page(root, 'stock', id);
export const team = (root, { id }) => page(root, 'team', id);

function page(root, target, id) {
  const isTeam = target === 'team', top = h('div'), act = h('div.act'), main = h('div.maincol'), side = h('div.sidecol'), graph = h('section.panel'), latest = h('section.panel'), about = h('div');
  if (!thing(target, id)) { root.append(emptyState(isTeam ? 'No such team' : 'No such player', 'Maybe the link is old, or the name changed.', h('a.btn', { href: link() }, 'Back to the market'))); return {}; }
  root.append(top, h('div.cols', main, side)); main.append(act, graph); side.append(about, latest);
  let line = null, gone = false;

  function paintTop() {
    const x = thing(target, id), name = isTeam ? x.name : teamName(x), swap = (state.market.swaps || []).filter((w) => (isTeam ? w.team === id : w.in === id || w.out === id));
    repaint(top,
      block('header.banner', name, isTeam ? h('span.team', x.region) : state.teams.has(x.team) ? h('a.team', { href: link('team', x.team), 'data-k': 'team' }, `${name} · ${x.region}`) : h('span.team', 'No team right now'), h('h1', { class: x.name.length > 12 ? 'long' : '' }, x.name)),
      swap.map((w) => note('info', h('b', 'Roster change: '), h('a', { href: link('player', w.out) }, nameOf('stock', w.out)), ' out, ', h('a', { href: link('player', w.in) }, nameOf('stock', w.in)), ` in. ${percent(w.done)} done. `, isTeam ? 'Everyone backing this team is moved over bit by bit, nothing to do.' : `Coins backing ${nameOf('team', w.team)} move over bit by bit.`)),
      isTeam && x.players.length < 5 && note('info', x.players.length ? `Only ${count(x.players.length, 'player')} confirmed. Backing this team splits your coins over them.` : 'No players confirmed yet, so there is nothing to back.'),
      !isTeam && x.frozen && note('warn', 'Trading in this player is paused for now.'));
  }
  function paintAct() {
    const x = thing(target, id), m = state.market, can = openFor(target, x), ipo = m.phase === 'soon' || m.phase === 'ipo' || (isTeam ? x.level == null : x.status === 'ipo');
    const held = state.me?.positions.find((p) => p.target === target && p.id === id), pledge = state.me?.pledges.find((p) => p.target === target && p.id === id), who = isTeam ? 'the team' : x.name;
    const closes = isTeam ? x.players.map((p) => state.stocks.get(p)?.closesAt).find(Boolean) : x.closesAt;
    const big = m.phase === 'soon' ? h('div.now', h('h2', 'Not open yet')) : ipo
      ? h('div.now', h('span.quiet', 'Pledged so far'), h('b.huge', coin(), coins(x.pledged)), h('span.quiet', count(x.holders, 'fan')))
      : h('div.now', h('span.quiet', isTeam ? 'Team level (started at 100)' : 'Price per share'), livePrice(target, id, 'b.huge'), liveMove(target, id, 'today'));
    const buttons = can === 'pledge' ? actButton(target, x, pledge ? `Change my pledge (${coins(pledge.coins)})` : isTeam ? 'Back the whole team' : 'Pledge coins', { cls: 'btn big' })
      : can === 'trade' ? (!held ? [actButton(target, x, isTeam ? 'Back the team' : 'Buy', { side: 'buy', cls: 'btn big' }), actButton(target, x, ['Bet against', h('small', 'short')], { side: 'short', cls: 'btn big short' })]
        : held.side === 'long' ? [actButton(target, x, 'Buy more', { side: 'buy', cls: 'btn big' }), actButton(target, x, 'Sell', { side: 'sell', cls: 'btn big calm' })] : [actButton(target, x, 'Close the bet', { side: 'cover', cls: 'btn big short' }), actButton(target, x, 'Bet more', { side: 'short', cls: 'btn ghost' })]) : null;
    const why = can ? null : state.me?.frozen ? 'Your account is frozen, so you can look but not trade.' : m.phase === 'soon' ? `Pledges open ${dayTime(m.dates.ipoStart)}.` : m.phase === 'closed' ? `Trading opens ${dayTime(m.dates.open)}.` : m.phase === 'ended' ? 'The season is over. This is the final price.' : isTeam && x.players.length && x.players.some((p) => state.stocks.get(p)?.status === 'ipo') ? 'Some of these players are still in their IPO. Pick players one by one until it ends.' : null;
    const mixed = !isTeam && can === 'trade' && held?.side !== 'short' ? state.me?.positions.find((p) => p.target === 'team' && p.players.some((q) => q.id === id)) : null;
    repaint(act, h('div.actcard', big, h('div.actions', buttons), why && h('p.quiet', why),
      m.phase === 'live' && ipo && closes && h('div.listing', h('p', h('b', 'New on the market. '), 'Pledge now; everyone gets the same opening price when this runs out:'), clock(closes, 'IPO closes in')),
      held && h('div.held', { class: held.side }, h('span.tagline', held.side === 'long' ? 'You own' : 'You’re betting against'), h('b', money(coins(held.value))), h('span', { class: `move ${held.profit < 0 ? 'down' : held.profit > 0 ? 'up' : 'flat'}` }, `${held.profit < 0 ? '▼' : held.profit > 0 ? '▲' : ''} ${signed(held.profit)} coins`),
        held.closesAtPrice && h('p.quiet', `Closes by itself if the price hits ${price(held.closesAtPrice)}.`)),
      mixed && h('p.quiet', `You’re also ${mixed.side === 'long' ? 'backing' : 'betting against'} ${who} through ${nameOf('team', mixed.id)}.`),
      m.phase === 'live' && !ipo && h('div.facts', h('span', count(x.holders, 'backer')), !isTeam && h('span', x.shorted > 0.0005 ? `${percent(x.shorted)} of shares bet against` : 'No haters yet'), thin(x))));
  }
  function paintAbout() {
    const x = thing(target, id), ids = isTeam ? x.players : (state.teams.get(x.team)?.players || []).filter((p) => p !== id);
    repaint(about, ids.length ? h('section.panel', h('h2', isTeam ? 'The roster' : 'Teammates'), h('ul.mates', ids.map((p) => { const s = state.stocks.get(p); return s && h('li', h('a', { href: link('player', p), 'data-k': `p:${p}` }, badge(teamName(s)), h('b', s.name), s.status === 'ipo' ? state.market.phase !== 'soon' && h('span.quiet', `${coins(s.pledged)} pledged`) : [livePrice('stock', p), liveMove('stock', p)])); }))) : null,
      isTeam && h('p.out', h('a', { href: calendarTeam(state.market.season, x.name), target: '_blank', rel: 'noopener' }, `${x.name}’s matches on the calendar ↗`)));
  }
  async function load() {
    if (!['live', 'ended'].includes(state.market.phase)) { graph.hidden = true; latest.hidden = true; return; }
    fill(graph, h('h2', isTeam ? 'Team level' : 'Price so far'), h('div.skeleton.short')); fill(latest, h('h2', 'Latest moves'), h('div.skeleton.short'));
    try {
      const d = await get(api(isTeam ? 'team' : 'stock', id)); if (gone) return;
      const x = thing(target, id), nothing = !['live', 'ended'].includes(state.market.phase) || (isTeam ? x.level == null : x.status === 'ipo');
      if (nothing) { graph.hidden = true; latest.hidden = true; return; }
      line = chart({ points: d.points, base: isTeam ? 100 : x.openPrice, baseLabel: isTeam ? 'Started at' : 'Opened at', label: x.name });
      fill(graph, h('h2', isTeam ? 'Team level' : 'Price so far'), line.el); fill(latest, h('h2', 'Latest moves'), feed(d.trades, { hideWhat: target }));
    } catch (e) {
      if (gone) return;
      fill(graph, h('h2', isTeam ? 'Team level' : 'Price so far'), h('p', e.message), h('button.btn.ghost', { type: 'button', onclick: load }, 'Try again')); fill(latest);
    }
  }
  paintTop(); paintAct(); paintAbout(); load();
  return {
    update(what, d) {
      if (!thing(target, id)) return;
      if (what === 'me') paintAct();
      if (what === 'market') { paintTop(); paintAct(); paintAbout(); }
      if (what === 'prices' && d[target].has(id)) line?.push(now(), isTeam ? thing(target, id).level : thing(target, id).price);
    },
    leave() { gone = true; },
  };
}
