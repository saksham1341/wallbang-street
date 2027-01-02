// How it works, for someone who never owned a share: questions with short answers.
import { h, link, fill, coins } from '../lib.js';
import { state } from '../store.js';
import { questions } from '../faq.js';
import { coin, loginButton } from '../ui.js';

/** The example from the rules: 100 becomes 115 when fans put 15,000 coins in, at a depth of 1,000. */
function toy() {
  const out = h('b.huge'), said = h('p'), bar = h('i'), range = h('input', { type: 'range', min: 0, max: 30000, step: 500, value: 15000, 'aria-label': 'Coins fans put in', oninput: paint });
  function paint() { const put = Number(range.value), p = 100 + put / 1000; fill(out, coin(), String(p)); fill(said, 'Fans put in ', h('b', coins(put)), ' coins: the price goes from 100 to ', h('b', String(p)), '.'); bar.style.setProperty('--w', `${((p - 100) / 30) * 100}%`); range.setAttribute('aria-valuetext', `${coins(put)} coins in, price ${p}`); }
  paint();
  return h('div.toy', h('p', h('b', 'Try it: '), 'drag to send in the fans.'), out, h('div.bar', bar), range, said, h('p.quiet', 'In this example, every 1,000 coins moves the price by 1.'));
}
const tone = (c) => (c.includes('−') ? 'down' : c.includes('+') ? 'up' : '');
/** A cell's two parts go under each other on phones. */
const cell = (c) => { const [a, sep, b] = c.split(/( \/ |, )/); return h('td', { class: tone(c) }, h('span', a), b && [h('i', sep), h('span', b)]); };
const marks = (t) => h('div.marks', h('h3', t.title), h('div.wide', h('table', h('thead', h('tr', t.head.map((x) => (x ? h('th', { scope: 'col' }, x) : h('td'))))), h('tbody', t.rows.map(([name, ...cells]) => h('tr', h('th', { scope: 'row' }, name), cells.map(cell)))))), t.notes.map((n) => h('p.quiet', n)));
export default function how(root) {
  root.append(h('h1.page', 'How it works'), h('p.lede', `You get ${coins(state.market.rules.startCash)} fake coins. Buy the pros you believe in. When they win, you get paid. When they pop off, you get paid big. When they have a disaster, the price crashes.`),
    h('div.steps', questions(state.market).map(({ id, q, a, tables }) => h('section.step', { id }, h('h2', q), h('div', a.map((t, i) => h('p', { class: id === 'against' && i === 1 ? 'risk' : '' }, id === 'results' && /^[A-Z][a-z ]+: /.test(t) ? [h('b', t.slice(0, t.indexOf(':') + 1)), t.slice(t.indexOf(':') + 1)] : t)), id === 'price' && toy(), tables?.map(marks))))),
    h('div.actions', state.me ? h('a.btn.big', { href: link() }, 'To the players') : loginButton()));
  return {};
}
