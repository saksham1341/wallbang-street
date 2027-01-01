// The one order form: a paper slip for buying, selling, shorting, closing a short, and investing in an IPO.
import { h, fill, link, coins, cash, price, shares, percent, signed, count, typed, change, inWords, dayTime, pledgeMax, ipoPrices, projected, ownGain, projectedTeam } from './lib.js';
import { state, now, on, thing, nameOf, playersOf, loadMe, loadMarket, setMe } from './store.js';
import { post } from './api.js';
import { OrderSender, Quoter } from './order.js';
import { block, coin, money, loginButton, livePrice, liveMove, teamName, openFor } from './ui.js';

const sender = new OrderSender((order) => post('/api/order', order));
let opener; // data-k of the button that opened the slip
/** The page may have been redrawn behind the slip: put the keyboard back on the button that opened it, or its successor. */
function refocus() {
  if (document.activeElement !== document.body || dialog.open) return;
  const main = document.querySelector('main'), same = opener && [...document.querySelectorAll('[data-k]')].find((x) => x.dataset.k === opener);
  (same || main.querySelector('.act button') || main).focus({ preventScroll: true });
}
let unsure = null; // { target, id, side, words } of an order nobody knows the fate of
let dialog, stop;

function shell(...kids) {
  if (!dialog) {
    dialog = h('dialog.slip', { onclick: (e) => { if (e.target === dialog) dialog.close(); }, onclose: () => { stop?.(); stop = null; dialog.replaceChildren(); setTimeout(refocus); }, 'aria-labelledby': 'slip-title' });
    document.body.append(dialog);
  }
  stop?.(); stop = null;
  if (!dialog.open) opener = document.activeElement?.dataset.k;
  fill(dialog, h('div.paper', kids), h('button.x', { type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, '✕'));
  if (!dialog.open) dialog.showModal();
}
const head = (target, x, sub) => block('header.head', target === 'team' ? x.name : teamName(x), h('span.team', target === 'team' ? count(x.players.length, 'player') : teamName(x) || 'No team'), h('h2', { id: 'slip-title' }, x.name), h('p', sub));

const inOf = (pledges) => { const stocks = new Set(pledges.flatMap((p) => (p.target === 'team' ? playersOf(p.id) : [p.id]))); return { stocks, teams: new Set([...stocks].map((id) => state.stocks.get(id)?.team).filter(Boolean)) }; };
export function openTicket({ target, id, side }) {
  const x = thing(target, id);
  if (!x) return;
  if (!state.me) {
    shell(head(target, x, 'You need an account to play.'), h('div.form', h('h3.ask', `${coins(state.market.rules.startCash)} free coins are waiting`), h('p', 'Play money. No real money, ever.'), loginButton()));
    return;
  }
  if (unsure) { askAgain(); return; }
  const can = openFor(target, x);
  if (can === 'pledge') pledgeForm(target, x); else if (can === 'trade') tradeForm(target, x, side);
}

/* ---------- buy, sell, short, close a short ---------- */
const mine = (target, id) => state.me?.positions.find((p) => p.target === target && p.id === id);

/** What lands back in your pocket: a sale's coins less the fee, or a short's locked coins less what buying back costs. */
const payout = (side, held, part, q) => (side === 'sell' ? 0 : held.locked * part) + (side === 'sell' ? q.coins : -q.coins) - q.fee;

function tradeForm(target, x, wish, preset) {
  const held = mine(target, x.id), sides = !held ? ['buy', 'short'] : held.side === 'long' ? ['buy', 'sell'] : ['short', 'cover'];
  let side = sides.includes(wish) ? wish : sides[0], value = preset ?? '', part = null, quote = null, wantsMax = false, tries = 0, problem = null;
  const names = { buy: held ? 'Buy more' : target === 'team' ? 'Buy team' : 'Buy', sell: 'Sell', short: held ? 'Short more' : 'Short', cover: 'Close short' };
  const opening = () => side === 'buy' || side === 'short';
  const body = () => {
    if (opening()) { const c = typed(value); return c > 0 ? { target, id: x.id, side, coins: c } : null; }
    return part ? { target, id: x.id, side, fraction: part } : null;
  };

  const tabs = h('div.sides', { role: 'group', 'aria-label': 'What do you want to do?' }), why = h('div.why'), ask = h('div.ask-box'), out = h('div.result', { 'aria-live': 'polite' }), more = h('details.more', h('summary', 'Details')), moreBody = h('dl'), oops = h('div.oops', { role: 'alert' }), go = h('button.btn.big.go', { type: 'submit' });
  more.append(moreBody);
  const form = h('form.form', { onsubmit: send, novalidate: true }, tabs, why, ask, out, oops, go, more);
  shell(head(target, x, [target === 'team' ? 'Team level ' : 'Price now ', livePrice(target, x.id, 'b'), ' ', liveMove(target, x.id, 'today')]), form);

  const quoter = new Quoter((b) => post('/api/quote', b), (q, e) => {
    form.classList.remove('asking');
    if (e) {
      quote = null; problem = e;
      if (wantsMax && opening()) { // several limits can apply, and some don't say how much would fit: step down until it does
        const c = typed(value), next = e.max >= 1 && Math.floor(e.max) < c ? Math.floor(e.max) : e.code?.startsWith('cap_') && tries++ < 8 ? Math.floor(c * 0.88) : 0;
        if (next >= 1) { setCoins(next); return; }
      }
      if (e.code === 'login') loadMe().catch(() => {});
    } else { quote = q; problem = null; }
    show();
  });
  const requote = () => { const b = body(); if (b) form.classList.add('asking'); else { quote = null; form.classList.remove('asking'); } quoter.change(b); };
  let later; // the price moved while the slip is open: check again, not more than every six seconds
  const off = on((what, d) => { if (what !== 'prices' || later || sender.busy) return; const hit = target === 'team' ? d.team.has(x.id) : d.stock.has(x.id); if (hit) later = setTimeout(() => { later = null; if (!sender.busy && !unsure) requote(); }, 6000); });
  stop = () => { off(); quoter.stop(); clearTimeout(later); };

  function setCoins(c) { value = c === '' ? '' : String(c); problem = null; const i = ask.querySelector('input'); if (i && i.value !== value) i.value = value; quote = null; requote(); show(); }
  function setPart(f) { part = f; problem = null; quote = null; paintParts(); requote(); show(); }
  function setSide(s) { side = s; part = s === 'cover' ? 1 : null; quote = null; problem = null; paint(); requote(); show(); }

  function paint() {
    fill(tabs, sides.map((s) => h('button', { type: 'button', class: s, 'aria-pressed': String(s === side), onclick: () => { if (s !== side) { setSide(s); tabs.querySelector('[aria-pressed=true]').focus(); } } }, names[s])));
    fill(why, {
      buy: target === 'team' ? h('p', `Split equally over ${count(x.players.length, 'player')}.`) : null,
      short: [h('p', 'You win when the price goes down.'), h('p.risk', 'If it climbs, you can lose everything you put in.')],
      sell: null,
      cover: null,
    }[side]);
    if (opening()) {
      const input = h('input', { id: 'slip-amount', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', value, placeholder: '0', oninput: (e) => { value = e.target.value; problem = null; wantsMax = false; quote = null; requote(); show(); } });
      fill(ask, h('label', { for: 'slip-amount' }, 'How many coins?'), h('div.amount', coin(), input),
        h('div.quick', [100, 250, 500, 1000].filter((c) => c <= state.me.cash).map((c) => h('button', { type: 'button', onclick: () => { wantsMax = false; setCoins(c); } }, coins(c))), h('button', { type: 'button', onclick: () => { wantsMax = true; tries = 0; setCoins(Math.floor(state.me.cash)); } }, 'Max')),
        h('p.quiet', `${cash(state.me.cash)} coins to spend`));
    } else { fill(ask, h('p.label', side === 'sell' ? 'How much of it?' : 'How much of the short?'), h('div.quick.parts')); paintParts(); }
  }
  function paintParts() {
    const row = ask.querySelector('.parts'); if (!row) return;
    const k = [...row.children].indexOf(document.activeElement);
    fill(row, [[0.25, '25%'], [0.5, 'Half'], [0.75, '75%'], [1, 'All']].map(([f, t]) => h('button', { type: 'button', 'aria-pressed': String(part === f), onclick: () => setPart(f) }, t)));
    row.children[k]?.focus();
  }
  const partWords = () => (part === 1 ? 'all' : part === 0.5 ? 'half' : percent(part));

  function show() {
    fill(oops, problem && [h('p', problem.message), offer(problem)]);
    if (quote) {
      const q = quote, one = q.fills[0], sum = (k) => q.fills.reduce((t, f) => t + f[k], 0), rise = q.closesAt?.length ? Math.min(...q.closesAt.map((c) => c.price / q.fills.find((f) => f.stockId === c.stockId).priceAfter - 1)) : 0;
      fill(out, {
        buy: () => h('p', 'You get about ', h('b', `${shares(q.shares)} shares`)),
        sell: () => h('p', 'You get back ', h('b', money(coins(q.coins - q.fee)))),
        short: () => (target === 'stock' ? h('p', 'Closes by itself if the price hits ', h('b', money(price(q.closesAt[0].price)))) : h('p', 'Each player’s short closes by itself if their price climbs about ', h('b', percent(rise)))),
        cover: () => h('p', 'You get back ', h('b', money(coins(payout(side, held, part, q))))),
      }[side]());
      const row = (a, b) => [h('dt', a), h('dd', b)];
      fill(moreBody,
        row('Fee', `${price(q.fee)} coins (${percent(state.market.rules.fee)})`),
        target === 'stock'
          ? [row('Average price per share', price(one.averagePrice)), row('Price now', price(one.priceBefore)), row('Price after your order', `${price(one.priceAfter)} (${change(one.priceAfter / one.priceBefore - 1).words})`)]
          : q.fills.map((f) => row(nameOf('stock', f.stockId), [`${price(f.priceBefore)} → ${price(f.priceAfter)}`, side === 'short' && ` · closes at ${price(q.closesAt.find((c) => c.stockId === f.stockId)?.price)}`])),
        side === 'short' && row('Locked until you close', `${coins(2 * sum('coins'))} coins: yours plus the sale’s`));
    } else { fill(out, h('p.quiet', form.classList.contains('asking') ? 'Checking the price…' : problem ? '' : opening() ? '' : 'Pick how much.')); fill(moreBody, h('dt', 'Nothing to show yet.')); }
    const c = typed(value), ready = Boolean(quote) && !sender.busy;
    go.disabled = !ready; go.className = `btn big go ${side === 'buy' || side === 'sell' ? side : 'short'}`;
    fill(go, sender.busy ? 'Sending…' : { buy: c > 0 ? `${target === 'team' ? 'Buy team' : 'Buy'} for ${coins(c)} coins` : names.buy, short: c > 0 ? `Short for ${coins(c)} coins` : 'Short', sell: part ? `Sell ${partWords()}` : 'Sell', cover: part === 1 ? 'Close short' : part ? `Close ${partWords()} of it` : 'Close short' }[side]);
  }
  function offer(e) {
    if (e.network) return h('button.small', { type: 'button', onclick: () => { problem = null; requote(); show(); } }, 'Check again');
    if (!(e.max > 0)) return null;
    if (opening()) { const m = Math.floor(e.max); return m >= 1 && m < typed(value) ? h('button.small', { type: 'button', onclick: () => setCoins(m) }, `Use ${coins(m)} instead`) : null; }
    return e.max < 1 ? h('button.small', { type: 'button', onclick: () => setPart(Math.floor(e.max * 1000) / 1000) }, `Do ${percent(Math.floor(e.max * 1000) / 1000)} instead`) : null;
  }

  async function send(ev) {
    ev.preventDefault();
    const b = body(); if (!b || !quote || sender.busy) return;
    quoter.stop();
    const memo = { target, id: x.id, side, held, part, name: x.name, words: go.textContent }, sending = sender.send({ ...b, expect: quote.expect });
    form.inert = true; show();
    try { done(memo, await sending); } catch (e) {
      form.inert = false;
      if (e.network) { unsure = memo; askAgain(); return; }
      problem = e; quote = null; show();
      if (e.code === 'login' || e.code === 'frozen') loadMe().catch(() => {});
      if (e.code === 'slippage') requote();
    }
  }
  paint(); if (side === 'cover') part = 1; paintParts(); requote(); show();
  if (matchMedia('(hover: hover)').matches) ask.querySelector('input')?.focus();
}

/** The connection broke while an order was on its way: only the same order may be sent again. */
function askAgain() {
  const memo = unsure, x = thing(memo.target, memo.id), oops = h('p.quiet', { role: 'alert' });
  const go = h('button.btn.big', { type: 'button', onclick: async () => {
    go.disabled = true; fill(go, 'Sending…'); fill(oops);
    try { const r = await sender.send(); unsure = null; done(memo, r); } catch (e) {
      if (!e.network) unsure = null;
      go.disabled = false; fill(go, 'Try again'); fill(oops, e.network ? 'Still no connection.' : e.message);
      if (!e.network) { go.remove(); loadMe().catch(() => {}); }
    }
  } }, 'Try again');
  shell(head(memo.target, x, memo.words), h('div.form', h('h3.ask', 'Connection dropped'), h('p', 'We don’t know if your order made it. Trying again is safe: it can never count twice.'), oops, go));
}

function done(memo, r) {
  const closing = memo.side === 'sell' || memo.side === 'cover', back = closing ? payout(memo.side, memo.held, memo.part, r) : 0;
  const gain = closing && memo.held ? back - memo.held.cost * (memo.part ?? 1) : 0, team = memo.target === 'team';
  const [stamp, text] = {
    buy: ['Locked in', [`You own ${shares(r.shares)} more shares of ${memo.name}.`]],
    short: ['Short’s on', [`You’re short on ${memo.name}. Hope they whiff.`]],
    sell: ['Sold', ['You got ', money(coins(back)), ' back.']],
    cover: ['Short closed', ['You got ', money(coins(back)), ' back.']],
  }[memo.side];
  shell(head(memo.target, thing(memo.target, memo.id), memo.words), h('div.form.done', { role: 'status' },
    h('p.stamp', { class: memo.side }, stamp), h('p', text),
    closing && Math.abs(gain) >= 0.01 && h('p.gain', { class: gain > 0 ? 'up' : 'down' }, h('b', `${signed(gain)} coins`), gain > 0 ? ' profit. GG.' : ' this time. Eco round next.'),
    h('div.actions', h('button.btn.big', { type: 'button', onclick: () => dialog.close() }, 'Done'), h('a.btn.ghost', { href: link('portfolio'), onclick: () => dialog.close() }, 'See my portfolio'))));
  dialog.querySelector('.actions .btn')?.focus();
  loadMe().catch(() => {});
}

/* ---------- investing in an IPO (the API says pledge) ---------- */
function pledgeForm(target, x) {
  const m = state.market, me = state.me, main = m.phase === 'ipo', players = target === 'team' ? x.players : [x.id];
  const was = me.pledges.find((p) => p.target === target && p.id === x.id)?.coins || 0, ends = main ? m.dates.ipoEnd : Math.min(...players.map((id) => state.stocks.get(id).closesAt || Infinity));
  /** Your coins in one player, alone and through the team. */
  const mineIn = (id) => me.pledges.reduce((t, p) => t + (p.target === 'stock' ? (p.id === id ? p.coins : 0) : ((on) => (on.includes(id) ? p.coins / on.length : 0))(playersOf(p.id))), 0);
  const locked = () => main && now() >= m.dates.pledgesLock;
  const max = pledgeMax({ cash: me.cash, pledges: me.pledges, target, id: x.id });
  let value = was ? String(was) : '', busy = false, problem = null;
  const out = h('div.result', { 'aria-live': 'polite' }), oops = h('div.oops', { role: 'alert' }), go = h('button.btn.big.go', { type: 'submit' });
  const input = h('input', { id: 'slip-amount', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', value, placeholder: '0', oninput: (e) => { value = e.target.value; problem = null; show(); } });
  const soFar = h('div.facts.projected', { 'aria-live': 'polite' });
  const put = (c) => { value = String(c); input.value = value; problem = null; show(); };
  const plus = (c) => put(Math.max(was, Math.min(Math.max(max, was), (typed(value) || 0) + c)));
  const form = h('form.form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); send(typed(value)); } },
    h('div.why', soFar,
      locked() ? h('p.risk', h('b', 'Final hours: '), 'you can only add coins now.') : null),
    h('label', { for: 'slip-amount' }, was ? 'Your total investment' : 'How many coins?'), h('div.amount', coin(), input),
    h('div.quick', [100, 500, 1000].map((c) => h('button', { type: 'button', onclick: () => plus(c) }, `+${coins(c)}`)), h('button', { type: 'button', onclick: () => put(Math.max(max, was)) }, 'Max')),
    h('p.quiet', `${cash(me.cash)} coins left`),
    out, oops, go, was && !locked() ? h('button.plain', { type: 'button', onclick: () => send(0) }, `Take back my ${coins(was)} coins`) : null);
  shell(head(target, x, [`${coins(x.pledged)} invested so far · closes ${dayTime(ends)}`]), form);

  function show() {
    const c = typed(value), diff = c - was, add = c > 0 ? diff : 0;
    // everything of yours in these players, with what is typed now in place of what this investment was
    const gain = m.depth && c > 0 ? ownGain(players.map((id) => { const s = state.stocks.get(id), all = Math.max(0, s.pledged + add / players.length); return [all, Math.min(all, mineIn(id) + add / players.length)]; }), m) : x.gain;
    soFar.hidden = !m.depth || (target === 'team' && !(gain >= 0.005)); fill(soFar, soFar.hidden ? null : target === 'team' ? projectedTeam(gain) : projected(ipoPrices(x.pledged + add, m), gain));
    fill(out, c > 0 && diff !== 0 ? h('p', was ? (diff > 0 ? `Adds ${coins(diff)} coins.` : `Frees up ${coins(-diff)} coins.`) : target === 'team' ? ['Each player gets ', h('b', money(coins(c / players.length)))] : [`${inWords(ends - now())} to change your mind.`]) : h('p.quiet', was ? '' : ''));
    const less = c < was && locked();
    fill(oops, less ? h('p', 'You can only add coins this close to the end.') : problem && [h('p', problem.message), problem.max >= 1 && Math.floor(problem.max) !== c ? h('button.small', { type: 'button', onclick: () => put(Math.floor(problem.max)) }, `Use ${coins(Math.floor(problem.max))} instead`) : null]);
    go.disabled = busy || !(c > 0) || diff === 0 || less;
    fill(go, busy ? 'Sending…' : was ? (c > 0 && diff ? `${diff > 0 ? 'Raise' : 'Lower'} to ${coins(c)} coins` : 'Change investment') : c > 0 ? `Invest ${coins(c)} coins` : 'Invest');
  }
  async function send(c) {
    if (busy || !(c >= 0)) return;
    busy = true; form.inert = true; show();
    try {
      const r = await post('/api/pledge', { target, id: x.id, coins: c }); // sets the total, so sending it twice is harmless
      x.pledged += c - was;
      if (target === 'team') for (const id of players) { const s = state.stocks.get(id); if (s) s.pledged += (c - was) / players.length; } else { const t = state.teams.get(x.team); if (t) t.pledged += c - was; }
      const had = inOf(me.pledges), has = inOf(r.pledges); // whoever is in a player counts once for them and once for their team
      for (const [map, a, b] of [[state.stocks, had.stocks, has.stocks], [state.teams, had.teams, has.teams]]) for (const id of new Set([...a, ...b])) { const y = map.get(id); if (y) y.holders += b.has(id) - a.has(id); }
      setMe(r);
      shell(head(target, x, `${coins(x.pledged)} invested so far`), h('div.form.done', { role: 'status' }, h('p.stamp.buy', c ? 'Invested' : 'Taken back'), h('p', c ? `${coins(c)} coins are riding on ${x.name}. ${cash(r.cash)} left to spend.` : `Your coins are back: ${cash(r.cash)} to spend.`),
        h('div.actions', h('button.btn.big', { type: 'button', onclick: () => dialog.close() }, 'Done'), h('a.btn.ghost', { href: link('portfolio'), onclick: () => dialog.close() }, 'See my investments'))));
      dialog.querySelector('.actions .btn')?.focus();
    } catch (e) {
      busy = false; form.inert = false; problem = e; show();
      if (e.code === 'phase') loadMarket().catch(() => {});
      if (e.code === 'login' || e.code === 'frozen') loadMe().catch(() => {});
    }
  }
  show();
  if (matchMedia('(hover: hover)').matches) input.focus();
}
export function askLogin() {
  shell(h('header.head.plainhead', h('h2', { id: 'slip-title' }, 'Join the lobby')), h('div.form', h('h3.ask', `${coins(state.market?.rules.startCash ?? 10000)} free coins are waiting`), h('p', 'Play money. No real money, ever.'), loginButton()));
}
export const closeTicket = () => { if (dialog?.open) dialog.close(); };
