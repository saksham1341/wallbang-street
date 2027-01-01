// The pieces of the owner's page: asking before acting, looking someone up, loading, tables.
import { h, fill, coins, signed, search } from '/lib.js';
import { get, post } from '/api.js';
import { face, badge, coin } from '/ui.js';

export const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const whenFull = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
export const time = (t, show = when(t)) => h('time', { datetime: new Date(t).toISOString(), title: whenFull(t) }, show);
/** For <input type=datetime-local>, which knows no time zone. */
export const toLocal = (t) => new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const money = (x) => h('span.money', coin(), coins(x));
export const gain = (x) => h('b', { class: x < 0 ? 'down' : x > 0 ? 'up' : 'flat' }, signed(x));

/** Every player and team by id, loaded before the first view and after every action. */
export const names = { players: new Map(), teams: new Map(), phase: null };
export const playerName = (id) => names.players.get(id)?.name ?? id, teamName = (id) => names.teams.get(id)?.name ?? id;
export const playerLink = (id) => (names.players.has(id) ? h('a', { href: `#players/${encodeURIComponent(id)}` }, playerName(id)) : h('b', id ?? '–'));
export const teamLink = (id) => (names.teams.has(id) ? h('a', { href: `#teams/${encodeURIComponent(id)}` }, teamName(id)) : h('b', id ?? '–'));
export const personLink = (id, name) => h('a', { href: `#people/${encodeURIComponent(id)}` }, name ?? id);

export const read = (what, q = {}) => get(`/api/admin/${what}?${new URLSearchParams(Object.entries(q).filter(([, v]) => v != null && v !== ''))}`);
export const send = (action, body = {}) => post(`/api/admin/${action}`, body);

let hide;
export function toast(text, bad = false) {
  const el = document.getElementById('toast'); clearTimeout(hide); fill(el, h('p', { class: bad ? 'bad' : '' }, text)); hide = setTimeout(() => fill(el), 5000);
}
export const button = (text, onclick, cls = 'mini', more = {}) => h('button', { type: 'button', class: cls, onclick, ...more }, text);
/** Something that is being loaded: shows that, then what `paint` makes of it, or what went wrong with a way to try again. */
export async function load(el, ask, paint, tall = 3) {
  const turn = (el.turn = (el.turn || 0) + 1); el.setAttribute('aria-busy', 'true');
  if (!el.firstChild) fill(el, h('div.waiting', { role: 'status', 'aria-label': 'Loading' }, Array.from({ length: tall }, () => h('i'))));
  try { const x = await ask(); if (el.turn === turn) fill(el, paint(x)); } catch (e) {
    if (!e.code) console.error(e);
    if (el.turn === turn) fill(el, h('div.wrong', { role: 'alert' }, h('b', e.status === 404 ? 'You are logged out, or no longer an admin.' : e.code ? e.message : 'This could not be shown.'), e.status === 404 ? h('a.mini', { href: '/auth/login' }, 'Log in') : button('Try again', () => { fill(el); load(el, ask, paint, tall); })));
  } finally { if (el.turn === turn) el.removeAttribute('aria-busy'); }
}
export const none = (text) => h('p.none', text);
export const panel = (title, ...kids) => h('section.panel', title && h('h2', title), kids);
export const flag = (text, cls = '') => h('span.flag', { class: cls }, text);
export const facts = (...pairs) => h('dl.facts2', pairs.filter(Boolean).map(([k, v]) => h('div', h('dt', k), h('dd', v))));
/** columns: [label, cell(row), { num, main, sort }]. On a phone each row becomes a block with the labels in it. */
export function table(columns, rows, { empty = 'Nothing here.', open, sort, dir, onsort, label } = {}) {
  if (!rows.length) return none(empty);
  return h('div.scroll', h('table.rows', { 'aria-label': label },
    h('thead', h('tr', columns.map(([name, , o = {}]) => h('th', { class: o.num ? 'num' : '', scope: 'col', 'aria-sort': o.sort && o.sort === sort ? (dir === 'up' ? 'ascending' : 'descending') : null }, o.sort && onsort ? button([name, o.sort === sort && h('span', { 'aria-hidden': 'true' }, dir === 'up' ? ' ▲' : ' ▼')], () => onsort(o.sort), 'sortby') : name)))),
    h('tbody', rows.map((r) => h('tr', { class: open ? 'opens' : '', onclick: open && ((e) => { if (!e.target.closest('a,button,input,select,label')) open(r); }) }, columns.map(([name, cell, o = {}]) => { const x = cell(r); return h('td', { class: [o.num && 'num', o.main && 'main', !name && 'acts', x === '–' && 'nil'].filter(Boolean).join(' '), 'data-label': name }, x); }))))));
}
export const person = (p, more) => h('span.who', face(p), h('span', personLink(p.id, p.name), more));
export const teamMark = (id) => h('span.who', badge(teamName(id)), h('span', teamLink(id)));

// ---- asking first
/**
 * A slip that says what will happen, and does it only once confirmed. what: lines; fields: elements between them and the buttons; run(note): does it,
 * may throw; note: 'needed' (default), 'wanted' or null; before(): loads something to show first, returns elements.
 */
export function confirm({ title, what = [], fields = [], go = 'Do it', note = 'needed', calm = false, before, run, done = 'Done.' }) {
  const from = document.activeElement, oops = h('div.oops', { role: 'alert' }), input = note && h('input.text', { maxlength: 300, required: note === 'needed', id: 'why', autocomplete: 'off' });
  const yes = h('button.btn.big', { type: 'submit', class: calm ? 'calm2' : '' }, go), no = button('Cancel', () => slip.close(), 'btn ghost'), first = h('div.first');
  const form = h('form.form', { method: 'dialog', novalidate: true }, h('h2', title), what.length > 0 && h('ul.will', what.filter(Boolean).map((x) => h('li', x))), first, fields, note && [h('label', { for: 'why' }, note === 'needed' ? 'Note' : 'Note (optional)'), input], oops, h('div.actions', yes, no));
  const slip = h('dialog.slip', { 'aria-label': title }, h('div.paper', form));
  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); if (busy) return; const why = input ? input.value.trim() : undefined;
    if (note === 'needed' && !why) { fill(oops, h('p', 'Write a note first.')); input.focus(); return; }
    busy = true; yes.disabled = no.disabled = true; fill(yes, 'Working…'); fill(oops);
    try { const r = await run(why); slip.close(); toast(typeof done === 'function' ? done(r) : done); await window.refresh?.(); } catch (err) { if (!err.code && !err.plain) console.error(err); fill(oops, h('p', err.message)); } finally { busy = false; yes.disabled = no.disabled = false; fill(yes, go); }
  });
  slip.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
  slip.addEventListener('click', (e) => { if (e.target === slip && !busy) slip.close(); });
  slip.addEventListener('close', () => { slip.remove(); if (from?.isConnected) from.focus(); });
  document.body.append(slip); slip.showModal();
  if (before) { yes.disabled = true; fill(first, h('p.quiet', { role: 'status' }, 'Working it out…')); before().then((els) => { fill(first, els); yes.disabled = false; }, (e) => { fill(first); fill(oops, h('p', e.message)); }); }
  return slip;
}
/** What a person typed wrong, to be shown as it is. */
export const wrong = (text) => Object.assign(new Error(text), { plain: true });

/** Take events out of history, once the owner has seen what that does. */
export function takeBack(seqs, title = seqs.length === 1 ? `Take back #${seqs[0]}` : `Take back ${seqs.length} events`, more = []) {
  return confirm({ title, what: more, go: 'Take back', before: () => preview(seqs), run: (note) => send('fix', { void: seqs, note }), done: 'Taken back.' });
}
export async function preview(seqs) {
  const { accounts, dropped } = await send('preview-fix', { void: seqs }), up = accounts.filter((a) => a.change > 0), down = accounts.filter((a) => a.change < 0), sum = (l) => l.reduce((t, a) => t + a.change, 0);
  return [
    h('ul.will', h('li', up.length ? [h('b', plural(up.length, 'person', 'people')), ` ${up.length === 1 ? 'gains' : 'gain'} ${coins(sum(up))} coins`] : 'Nobody gains'), h('li', down.length ? [h('b', plural(down.length, 'person', 'people')), ` ${down.length === 1 ? 'loses' : 'lose'} ${coins(-sum(down))} coins`] : 'Nobody loses'), dropped.length > 0 && h('li', h('b', plural(dropped.length, 'later event')), ` can’t happen without ${seqs.length > 1 ? 'these' : 'it'} and ${dropped.length === 1 ? 'falls' : 'fall'} away: ${dropped.slice(0, 6).map((d) => `#${d.seq}`).join(', ')}${dropped.length > 6 ? '…' : ''}`)),
    accounts.length > 0 && h('div.effects', { tabindex: '0', role: 'group', 'aria-label': 'Who gains and who loses' }, h('table', h('thead', h('tr', h('th', 'Person'), h('th.num', 'Now'), h('th.num', 'After'), h('th.num', 'Change'))), h('tbody', accounts.slice(0, 100).map((a) => h('tr', h('td', a.name), h('td.num', coins(a.now)), h('td.num', coins(a.fixed)), h('td.num', gain(a.change))))))),
    accounts.length > 100 && h('p.quiet', `and ${accounts.length - 100} more`),
  ];
}

// ---- looking something up
let pickers = 0;
/** A field with suggestions. find(text) -> [{ id, name, hint }] or a promise of it; own(text) -> an entry for what isn't there yet. `.picked` is the choice. */
export function picker({ label, find, onpick = () => {}, own, value = null, placeholder = '' }) {
  const id = `pick${++pickers}`, input = h('input.text', { id, role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-controls': `${id}l`, autocomplete: 'off', placeholder, value: value?.name ?? '' }), list = h('ul.found', { id: `${id}l`, role: 'listbox', hidden: true }), el = h('div.picker', h('label', { for: id }, label), input, list);
  let at = -1, items = [], turn = 0, wait;
  el.picked = value;
  const shut = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); at = -1; };
  const choose = (x) => { el.picked = x; input.value = x?.name ?? ''; shut(); onpick(x); };
  el.set = (x) => { el.picked = x; input.value = x?.name ?? ''; };
  const mark = (i) => { at = i; [...list.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === i))); if (i >= 0) { input.setAttribute('aria-activedescendant', `${id}o${i}`); list.children[i].scrollIntoView({ block: 'nearest' }); } };
  const show = async () => {
    const mine = ++turn, q = input.value.trim(); let got = []; try { got = await find(q); } catch { /* as if nothing was found */ } if (mine !== turn || document.activeElement !== input) return;
    items = got.slice(0, 12); if (own && q && !items.some((x) => x.name.toLowerCase() === q.toLowerCase())) items.push({ ...own(q), fresh: true });
    fill(list, items.length ? items.map((x, i) => h('li', { role: 'option', id: `${id}o${i}`, 'aria-selected': 'false', onpointerdown: (e) => { e.preventDefault(); choose(x); } }, h('b', x.name), (x.hint || x.fresh) && h('small', x.fresh ? 'New player' : x.hint))) : h('li.no', 'Nothing found')); list.hidden = false; input.setAttribute('aria-expanded', 'true'); at = -1;
  };
  input.addEventListener('input', () => { const had = el.picked; el.picked = null; if (had && !input.value) onpick(null); clearTimeout(wait); wait = setTimeout(show, 120); });
  input.addEventListener('focus', () => { input.select(); show(); }); input.addEventListener('blur', () => { turn++; shut(); if (!el.picked && own && input.value.trim()) choose({ ...own(input.value.trim()), fresh: true }); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); shut(); } else if (['ArrowDown', 'ArrowUp'].includes(e.key) && !list.hidden && items.length) { e.preventDefault(); mark((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); } else if (e.key === 'Enter' && !list.hidden && items.length) { e.preventDefault(); choose(items[Math.max(0, at)]); }
  });
  return el;
}
export const findPlayers = (only = () => true) => (q) => { const is = search(q); return [...names.players.values()].filter((p) => only(p) && is(p.name, p.id)).map((p) => ({ id: p.id, name: p.name, hint: p.team ? teamName(p.team) : 'No team' })); };
export const findTeams = (q) => { const is = search(q); return [...names.teams.values()].filter((t) => is(t.name, t.id, t.tag)).map((t) => ({ id: t.id, name: t.name, hint: t.region })); };
export const findPeople = async (q) => (await read('people', { q, limit: 12, sort: 'last' })).people.map((p) => ({ id: p.id, name: p.name, hint: `${coins(p.value)} coins` }));
export const field = (label, el) => h('label.field', h('span', label), el);
export const choices = (label, options, current, pick) => h('div.pills', { role: 'group', 'aria-label': label }, options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === current), onclick: () => pick(v) }, text)));
