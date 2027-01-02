// How it works, for someone who never owned a share: questions with short answers.
import { h, link, fill, coins, percent } from '../lib.js';
import { state } from '../store.js';
import { questions, priceAfter, playOut, signed, NOT_FIXED, RESULTS, USUAL } from '../faq.js';
import { coin, loginButton, pills } from '../ui.js';

/** The example from the rules: 100 becomes 115 when fans put 15,000 coins in, at a depth of 1,000. */
function toy() {
  const out = h('b.huge'), said = h('p'), bar = h('i'), range = h('input', { type: 'range', min: 0, max: 30000, step: 500, value: 15000, 'aria-label': 'Coins fans put in', oninput: paint });
  function paint() { const put = Number(range.value), p = 100 + put / 1000; fill(out, coin(), String(p)); fill(said, 'Fans put in ', h('b', coins(put)), ' coins: the price goes from 100 to ', h('b', String(p)), '.'); bar.style.setProperty('--w', `${((p - 100) / 30) * 100}%`); range.setAttribute('aria-valuetext', `${coins(put)} coins in, price ${p}`); }
  paint();
  return h('div.toy', h('p', h('b', 'Try it: '), 'drag to send in the fans.'), out, h('div.bar', bar), range, said, h('p.quiet', 'In this example, every 1,000 coins moves the price by 1.'));
}
/** Two teams, the coins behind them and who won: what it does to a player's price. */
function match() {
  const m = state.market, on = { put: [10000, 10000], won: 'A' }, who = h('div'), out = h('div.wide', { 'aria-live': 'polite' });
  const fields = ['A', 'B'].map((t, i) => { const said = h('b'), range = h('input', { type: 'range', min: 0, max: 100000, step: 1000, oninput: () => { on.put[i] = Number(range.value); paint(); } }); return { el: h('label', h('span', `Coins behind Team ${t}: `, said), range), show() { range.value = on.put[i]; said.textContent = coins(on.put[i]); } }; });
  function paint() {
    fields.forEach((f) => f.show());
    const focus = who.contains(document.activeElement); fill(who, pills('Who won', [['A', 'Team A won'], ['B', 'Team B won']], on.won, (v) => { on.won = v; paint(); })); if (focus) who.querySelector('[aria-pressed=true]')?.focus();
    fill(out, h('table', h('thead', h('tr', h('td'), ['A', 'B'].map((t) => h('th', { scope: 'col' }, `Team ${t}`)))), h('tbody', priceAfter(on.put, on.won === 'A', { depth: m.depth || 150, rules: m.rules }).map(([name, ...v]) => h('tr', h('th', { scope: 'row' }, name), v.map((x) => cell(signed(x))))))));
  }
  paint();
  return h('div.marks.match', h('h3', 'Try a match'), fields.map((f) => f.el), who, h('h4', 'A player’s price after it'), out, h('p.quiet', NOT_FIXED));
}
/** Every player of a match set by hand, and everything that happens to each. */
function fullMatch() {
  const m = state.market, { rules } = m, on = { won: 0 }, who = h('div'), pot = h('p'), game = Object.fromEntries(RESULTS.map(([name, k]) => [k, name]));
  const all = [0, 1].flatMap((t) => USUAL[t].map((k, i) => {
    const p = { t, k, put: 2000 }, name = `Team ${'AB'[t]}, player ${i + 1}`, out = h('dl');
    p.el = h('li', h('b', `Player ${i + 1}`), h('label', h('span', 'Coins'), h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 1e6, step: 100, value: p.put, 'aria-label': `${name}: coins behind them`, oninput: (e) => { p.put = Math.min(1e6, Math.max(0, Number(e.target.value) || 0)); paint(); } })),
      h('label', h('span', 'Game'), h('select', { 'aria-label': `${name}: how they played`, onchange: (e) => { p.k = e.target.value; paint(); } }, RESULTS.map(([text, v]) => h('option', { value: v, selected: v === k }, text.replace(' game', ''))))), out);
    p.show = ({ puts, back, move, pays }) => fill(out, [['Puts in', coins(puts)], ['Gets back', coins(back)], ['Price', signed(move), move], ['Wallets', `${pays > 0 ? 'Holders' : 'Shorts'} +${percent(Math.abs(pays))}`, pays]].map(([label, v, n]) => h('div', h('dt', label), h('dd', { class: label === 'Wallets' && n < 0 ? 'hate' : Math.abs(n) >= 0.005 ? (n > 0 ? 'up' : 'down') : '' }, v))));
    return p;
  }));
  function paint() {
    const focus = who.contains(document.activeElement); fill(who, pills('Who won the match', [[0, 'Team A won'], [1, 'Team B won']], on.won, (v) => { on.won = v; paint(); })); if (focus) who.querySelector('[aria-pressed=true]')?.focus();
    const done = playOut(all.map((p) => ({ ...p, won: p.t === on.won })), { depth: m.depth || 150, rules });
    all.forEach((p, i) => p.show(done[i])); fill(pot, 'The pot: ', h('b', coins(done.reduce((t, x) => t + x.puts, 0))), ' coins');
  }
  paint();
  return h('div.marks.match.full', who, pot, h('p.quiet', `${percent(rules.pot)} of the coins behind every player. ${percent(rules.potWin)} of it goes to the winners, ${percent(1 - rules.potWin)} by performance: ${RESULTS.map(([, k]) => `${game[k].toLowerCase()} ${rules.levels[k].weight}`).join(', ')}.`),
    ['A', 'B'].map((t, i) => [h('h4', `Team ${t}`), h('ul', all.filter((p) => p.t === i).map((p) => p.el))]), h('p.quiet', `Every player also has ${coins(rules.ownCoins)} coins of their own in.`));
}
const tone = (c) => (c.includes('Shorts') ? 'hate' : c.includes('−') ? 'down' : c.includes('+') ? 'up' : '');
/** A cell's two parts go under each other on phones. */
const cell = (c) => { const [a, sep, b] = c.split(/( \/ |, )/); return h('td', { class: tone(c) }, h('span', a), b && [h('i', sep), h('span', b)]); };
const marks = (t) => h('div.marks', h('h3', t.title), h('div.wide', h('table', h('thead', h('tr', t.head.map((x) => (x ? h('th', { scope: 'col' }, x) : h('td'))))), h('tbody', t.rows.map(([name, ...cells]) => h('tr', h('th', { scope: 'row' }, name), cells.map(cell)))))), t.notes.map((n) => h('p.quiet', n)));
export default function how(root) {
  root.append(h('h1.page', 'How it works'), h('p.lede', `You get ${coins(state.market.rules.startCash)} fake coins, and more every week. Buy the pros you believe in, short the ones you don’t. Every match pays the side that was right.`),
    h('div.steps', questions(state.market).map(({ id, q, a, tables, detail }) => h('section.step', { id }, h('h2', q), h('div', a.map((t, i) => h('p', { class: id === 'against' && i === 1 ? 'risk' : '' }, t)), id === 'price' && toy(), id === 'results' ? match() : tables?.map(marks), id === 'results' && h('details.more', h('summary', 'Simulate a full match'), h('div', fullMatch())), detail && h('details.more', h('summary', detail.title), h('div', detail.a.map((t) => h('p', t)), detail.tables?.map(marks))))))),
    h('div.actions', state.me ? h('a.btn.big', { href: link() }, 'To the players') : loginButton()));
  return {};
}
