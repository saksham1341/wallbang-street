// Overview, people, the log, and the season with its rules.
import { h, fill, coins, signed, countdown, ago, typed } from '/lib.js';
import { face } from '/ui.js';
import { read, send, load, panel, table, button, confirm, takeBack, toast, time, when, whenFull, toLocal, plural, money, gain, facts, flag, none, person, personLink, playerLink, teamLink, playerName, teamName, choices, picker, findPeople, findPlayers, findTeams, wrong, field } from '/admin/kit.js';
import { KINDS, DATE, RULE, RULE_GROUPS, ruleText, shown, kept, say, noteOf, tagOf } from '/admin/words.js';

const PHASE = { soon: 'Before the IPO', ipo: 'IPO', closed: 'IPO closed', live: 'Trading', ended: 'Season over' };
const DAY = 864e5, midnight = (t) => new Date(t).setHours(0, 0, 0, 0);

// ---- overview
const ATTENTION = {
  clock: (a) => [`${a.name} is overdue since ${when(a.at)}`, '#season', 'Season'], halt: (a) => [a.what === 'trading' ? 'All trading is paused' : 'All investing is paused'], paused: (a) => [`Roster changes are paused, ${a.n} waiting`, '#rosters', 'Rosters'], waiting: (a) => [`${plural(a.n, 'roster change')} waiting`, '#rosters', 'Rosters'],
  unusable: (a) => [a.text], 'not-listed': (a) => [`Not listed, the name was someone else’s: ${a.text}`, '#rosters', 'Rosters'], 'no-result': (a) => [`No result yet: ${a.teams.map(teamName).join(' v ')}, started ${when(a.at)}`, '#matches', 'Matches'], feeding: (a) => [`${plural(a.n, 'account')} buying mostly what one other account holds`, '#people/?feeding', 'People'],
};
/** Counts per local day for the last 14 days: [{ t, n: [joined, orders, investments] }]. */
function daily(slots, now) {
  const days = []; for (let i = 13; i >= 0; i--) { const d = new Date(midnight(now)); d.setDate(d.getDate() - i); days.push({ t: d.getTime(), n: [0, 0, 0] }); }
  for (const [t, n] of Object.entries(slots)) { const d = days.find((x) => x.t === midnight(Number(t))); if (d) n.forEach((v, i) => { d.n[i] += v; }); }
  return days;
}
function bars(days, what, label) {
  const most = Math.max(1, ...days.map((d) => d.n[what])), read = h('p.read'), total = days.reduce((t, d) => t + d.n[what], 0), name = (d) => new Date(d.t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const rest = () => fill(read, h('span', h('b', total.toLocaleString('en-US')), ' in 14 days')), tell = (d) => fill(read, h('span', h('b', d.n[what].toLocaleString('en-US')), ` ${name(d)}`));
  rest();
  return h('div', read, h('ol.bars', { 'aria-label': `${label} per day` }, days.map((d, i) => h('li', { tabindex: '0', 'aria-label': `${name(d)}: ${d.n[what]}`, class: i === 13 ? 'today' : '', vars: { '--h': `${(d.n[what] / most) * 100}%` }, onpointerenter: () => tell(d), onpointerleave: rest, onfocus: () => tell(d), onblur: rest }, h('i'), h('small', i === 13 ? 'Today' : i % 3 === 1 ? new Date(d.t).getDate() : '')))));
}
const halted = (what, on) => confirm({
  title: `${on ? 'Pause' : 'Open'} all ${what}`, go: on ? 'Pause' : 'Open', calm: !on,
  what: what === 'trading' ? [on ? 'Nobody can buy, sell, short or close a short' : 'Everyone can trade again', on && 'Everyone sees “All trading is paused”', on && 'Matches, roster changes and checkpoints go on'] : [on ? 'Nobody can invest, or change an investment' : 'Everyone can invest again', on && 'Everyone sees “All investing is paused”', on && 'The IPO still closes on time'],
  run: (note) => send('halt', { what, on, note }), done: `All ${what} ${on ? 'paused' : 'open'}.`,
});
const USAGE = [['calls', 'Requests'], ['rows', 'Rows written'], ['reads', 'Rows read']];
function meters(u) {
  const today = u.day === new Date().toISOString().slice(0, 10);
  return h('ul.meters', USAGE.map(([k, name]) => { const n = today ? u[k] : 0, part = n / u.limits[k]; return h('li', { class: part >= 0.7 ? 'high' : '' }, h('span', name), h('b', `${(part * 100).toFixed(part < 0.1 ? 1 : 0)}%`), h('div.meter', { role: 'meter', 'aria-label': name, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(part * 100)), vars: { '--w': `${Math.min(100, part * 100)}%` } }, h('i')), h('small', `${n.toLocaleString('en-US')} of ${u.limits[k].toLocaleString('en-US')}`)); }));
}
async function backup(b) {
  b.disabled = true; const all = { events: [], meta: [] }; // the same file scripts/backup.mjs makes
  try {
    for (let after = 0; after != null;) { const p = await (await fetch(`/api/admin/backup?after=${after}`)).json(); if (!p.events) throw new Error(p.message); all.events.push(...p.events); all.meta = p.meta; after = p.next; fill(b, `${all.events.length.toLocaleString('en-US')} events…`); }
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify(all)], { type: 'application/json' })); a.href = url; a.download = `wallbang-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); toast(`${all.events.length.toLocaleString('en-US')} events saved.`);
  } catch (e) { toast(e.message || 'The backup failed.', true); } finally { b.disabled = false; fill(b, 'Download'); }
}
async function verify(out, b) {
  b.disabled = true; fill(out, 'Checking…');
  try { const r = await send('verify'); fill(out, r.same ? h('b.up', `✓ Matches, ${r.events.toLocaleString('en-US')} events`) : [h('b.down', '✕ The log gives another market'), ' ', button('Rebuild', () => confirm({ title: 'Rebuild from the log', what: ['The running market is replaced by what the log gives', 'Balances and prices can change'], note: null, go: 'Rebuild', run: () => send('rebuild'), done: (x) => `Rebuilt, ${plural(x.dropped.length, 'event')} dropped.` }))]); } catch (e) { fill(out, h('b.down', e.message)); } finally { b.disabled = false; }
}
async function readNow(b) {
  b.disabled = true; try { const r = await send('read-rosters'); toast(r.events ? `Rosters read, ${plural(r.events, 'event')}.` : 'Rosters read, nothing new.'); await window.refresh(); } catch (e) { toast(e.message, true); } finally { b.disabled = false; }
}
function poster() {
  const text = h('textarea.text', { rows: 3, maxlength: 1900, 'aria-label': 'Text for #market' }), go = button('Post…', () => {
    const said = text.value.trim(); if (!said) { text.focus(); return; }
    confirm({ title: 'Post in #market', what: ['Everyone in the Discord server can read it'], fields: [h('blockquote.exact', said)], note: null, go: 'Post', run: async () => { await send('post', { text: said }); text.value = ''; }, done: 'Posted.' });
  }, 'btn');
  return h('div.poster', text, go);
}
export function overview(root) {
  const top = h('div.view'), use = h('div'), checked = h('span', { role: 'status' }); let what = 0;
  const check = button('Check', () => verify(checked, check)), save = button('Download', () => backup(save)), again = button('Read now', () => readNow(again)), rosterAt = h('span');
  const paint = () => Promise.all([load(top, () => read('overview'), (o) => {
    const days = daily(o.slots, o.now), today = days.at(-1).n, chart = h('div'), draw = () => fill(chart, choices('Chart', [[0, 'Joined'], [1, 'Orders'], [2, 'Investments']], what, (v) => { what = v; draw(); }), bars(days, what, ['Joined', 'Orders', 'Investments'][what])); draw();
    fill(rosterAt, o.readAt ? ago(o.now - o.readAt) : 'Not since the last restart');
    return [
      o.attention.length > 0 && h('ul.attention', { 'aria-label': 'Needs attention' }, o.attention.map((a) => { const [text, href, name] = ATTENTION[a.kind](a); return h('li', h('b', text), href ? h('a.mini', { href }, name) : a.kind === 'halt' && button('Open…', () => halted(a.what, false))); })),
      h('dl.figures', [['People', o.people], ['Coins invested', coins(o.invested)], ['Joined today', today[0]], ['Orders today', today[1]], ['Investments today', today[2]]].map(([k, v]) => h('div', h('dt', k), h('dd', typeof v === 'number' ? v.toLocaleString('en-US') : v)))), o.counting && h('p.quiet', 'Still counting the log: these numbers are too low'),
      h('div.cols', panel(null, chart), panel('Season', facts(['Now', PHASE[o.phase]], o.next && [o.next.checkpoint ? `${o.next.name} closes` : o.next.name, [time(o.next.at), h('small', countdown(o.next.at - o.now).slice(0, 2).map(([n, u]) => `${n} ${u}`).join(' '))]]),
        h('ul.switches', ['trading', 'investing'].map((w) => h('li', h('span', w === 'trading' ? 'All trading' : 'All investing'), h('b', { class: o.halt[w] ? 'down' : 'up' }, o.halt[w] ? 'Paused' : 'Open'), button(o.halt[w] ? 'Open…' : 'Pause…', () => halted(w, !o.halt[w]))))))),
    ];
  }, 6), load(use, () => send('usage'), (u) => [meters(u), h('p.quiet', `${plural(u.sockets, 'person', 'people')} watching prices now · counts from 00:00 UTC`)])]);
  root.append(top, h('div.cols.even', panel('Cloudflare today', use), panel('Tools', h('ul.switches.tools2', h('li', h('span', 'Log and market match'), checked, check), h('li', h('span', 'Rosters read'), rosterAt, again), h('li', h('span', 'Backup, has names and ids'), h('span'), save)))), panel('Post in #market', poster()));
  paint(); return paint;
}

// ---- people
const picked = (p) => [p.target === 'team' ? teamLink(p.id) : playerLink(p.id), p.side === 'short' && h('small.hate', ' short')];
const feedText = (f) => `${f.buys} of ${f.of} buys`;
export function people(root, id) {
  if (id && !id.startsWith('?')) return onePerson(root, id);
  const q = { q: '', show: id.slice(1), sort: 'value', dir: 'down', offset: 0 }, list = h('div'), filters = h('div'), search = h('input.text', { type: 'search', placeholder: 'Name or id', 'aria-label': 'Search people' }); let wait;
  const change = (x) => { Object.assign(q, { offset: 0 }, x); return paint(); };
  search.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => change({ q: search.value.trim() }), 250); });
  const sorter = h('select.text', { 'aria-label': 'Sort by', onchange: (e) => { const [sort, dir] = e.target.value.split(' '); change({ sort, dir }); } }, [['value down', 'Most coins'], ['cash down', 'Most cash'], ['joined down', 'Newest'], ['last down', 'Last active'], ['orders down', 'Most active'], ['feeding down', 'Same top holder'], ['name up', 'Name']].map(([v, t]) => h('option', { value: v }, t)));
  const paint = () => load(list, () => read('people', { ...q, limit: 50 }), (r) => {
    fill(filters, choices('Show', [['', `All ${r.total}`], ['frozen', `Frozen ${r.counts.frozen}`], ['excluded', `Off the leaderboard ${r.counts.excluded}`], ['feeding', `Same top holder ${r.counts.feeding}`]], q.show, (v) => change({ show: v })));
    if ([...sorter.options].some((o) => o.value === `${q.sort} ${q.dir}`)) sorter.value = `${q.sort} ${q.dir}`; else sorter.selectedIndex = -1;
    return [table([
      ['Person', (p) => h('span.who', face(p), h('span', personLink(p.id, p.name), p.frozen && flag('Frozen', 'bad'), p.moved ? flag('Moved') : p.excluded && flag('Off the leaderboard'))), { main: true, sort: 'name' }],
      ['Value', (p) => money(p.value), { num: true, sort: 'value' }], ['Cash', (p) => coins(p.cash), { num: true, sort: 'cash' }],
      ['Biggest holdings', (p) => (p.picks.length ? p.picks.map((x, i) => [i ? ', ' : '', picked(x)]) : '–')], ['Orders · investments', (p) => `${p.orders} · ${p.investments}`, { num: true, sort: 'orders' }],
      ['Same top holder', (p) => (p.feeding ? [h('span', { class: p.feeding.striking ? 'thin' : 'quiet' }, feedText(p.feeding)), ' ', personLink(p.feeding.to.id, p.feeding.to.name)] : '–'), { sort: 'feeding' }],
      ['Joined', (p) => time(p.joined, new Date(p.joined).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })), { num: true, sort: 'joined' }], ['Last active', (p) => time(p.last, ago(Date.now() - p.last)), { num: true, sort: 'last' }],
    ], r.people, { label: 'People', empty: q.q || q.show ? 'Nobody matches.' : 'Nobody has joined yet.', open: (p) => { location.hash = `#people/${encodeURIComponent(p.id)}`; }, sort: q.sort, dir: q.dir, onsort: (s) => change({ sort: s, dir: q.sort === s ? (q.dir === 'up' ? 'down' : 'up') : s === 'name' ? 'up' : 'down' }) }),
    r.found > 50 && h('div.pager', button('Previous', () => { q.offset -= 50; paint(); }, 'mini', { disabled: !q.offset }), h('span', `${r.offset + 1}–${r.offset + r.people.length} of ${r.found}`), button('Next', () => { q.offset += 50; paint(); }, 'mini', { disabled: r.offset + 50 >= r.found }))];
  }, 8);
  root.append(h('div.toolrow', search, sorter), filters, list); paint(); return paint;
}
function giveCoins(p) {
  let way = 1; const input = h('input.text', { inputmode: 'decimal', id: 'sum', autocomplete: 'off' }), says = h('p.quiet', { role: 'status' }), pick = h('div');
  const sum = () => typed(input.value), tell = () => { const n = sum(); fill(says, n > 0 ? `Cash ${coins(p.cash)} → ${coins(p.cash + way * n)}` : `Cash ${coins(p.cash)}`); }, draw = () => { fill(pick, choices('Give or take', [[1, 'Give'], [-1, 'Take']], way, (v) => { way = v; draw(); tell(); })); };
  draw(); tell(); input.addEventListener('input', tell);
  confirm({ title: `Coins of ${p.name}`, what: ['Counts for their value and rank at once'], fields: [pick, h('label', { for: 'sum' }, 'Coins'), input, says], go: 'Change coins', run: (note) => { if (!(sum() > 0)) throw wrong('Enter an amount.'); return send('give-coins', { id: p.id, coins: way * sum(), note }); }, done: 'Coins changed.' });
}
function moveAccount(p) {
  const to = picker({ label: 'Their new account', placeholder: 'They log in with it once first', find: async (q) => (await findPeople(q)).filter((x) => x.id !== p.id) });
  confirm({ title: `Move ${p.name} to another login`, what: ['The new login opens this account, with everything in it', 'The old login stops working at once', 'What the new one holds stays behind, off the leaderboard'], fields: [to], go: 'Move it', run: (note) => { if (!to.picked) throw wrong('Choose their new account.'); return send('move-account', { id: p.id, to: to.picked.id, note }); }, done: 'Moved.' });
}
function copyAccount(p) {
  const to = picker({ label: 'Into', find: async (q) => (await findPeople(q)).filter((x) => x.id !== p.id) });
  confirm({ title: `Copy the investments of ${p.name}`, what: ['Same picks, same size, same profit so far', 'On top of what the other account has', 'It pays what they paid, and coins it lacks are added', 'Can’t be taken back'], fields: [to], go: 'Copy', run: (note) => { if (!to.picked) throw wrong('Choose an account.'); return send('copy-account', { id: p.id, to: to.picked.id, note }); }, done: 'Copied.' });
}
function onePerson(root, id) {
  const top = h('div.view'), hist = log(h('div'), '', { person: id });
  const paint = () => load(top, () => read('person', { id }), (p) => {
    const act = (action, on, title, what, go) => confirm({ title, what, go, calm: !on, run: (note) => send(action, { id, on, note }) });
    const holding = [...p.positions.map((x) => [x, x.value, x.profit]), ...p.pledges.map((x) => [{ ...x, side: 'long' }, x.coins, null])].sort((a, b) => b[1] - a[1]);
    return [
      h('header.person', face(p, 'span.face.xl'), h('div', h('h1', p.name), h('p.quiet', `Id ${p.id}`, p.login && ` · opens with ${p.login}`, p.frozen && flag('Frozen', 'bad'), p.movedTo ? [flag('Moved to'), ' ', person(p.movedTo)] : p.excluded && flag('Off the leaderboard'))),
        h('div.actions', p.frozen ? button('Unfreeze…', () => act('freeze-account', false, `Unfreeze ${p.name}`, ['They can trade and invest again'], 'Unfreeze')) : button('Freeze…', () => act('freeze-account', true, `Freeze ${p.name}`, ['They can’t trade or invest', 'They see “Your account is frozen”', 'Their holdings stay as they are'], 'Freeze')),
          p.excluded ? button('Back on the leaderboard…', () => act('exclude', false, `${p.name} on the leaderboard`, ['They get a rank again'], 'Put back')) : button('Off the leaderboard…', () => act('exclude', true, `${p.name} off the leaderboard`, ['They get no rank and can’t win a checkpoint', 'They can still trade'], 'Take off')), button('Coins…', () => giveCoins(p)), p.pledges.length + p.positions.length > 0 && button('Copy…', () => copyAccount(p)), !p.movedTo && button('Move…', () => moveAccount(p)), h('a.mini', { href: `/valorant/profile/${encodeURIComponent(id)}`, target: '_blank', rel: 'noopener' }, 'Public page ↗'))),
      h('dl.figures', [['Value', coins(p.value)], ['Cash', coins(p.cash)], ['Rank', p.rank ? `#${p.rank}` : '–'], ['Orders', p.orders], ['Investments', p.investments]].map(([k, v]) => h('div', h('dt', k), h('dd', v)))),
      facts(['Joined', time(p.joined, whenFull(p.joined))], ['Last active', time(p.last, whenFull(p.last))], p.earned > 0 && ['Earned from matches', money(p.earned)]),
      panel('Holdings', table([['Player or team', ([x]) => picked(x), { main: true }], ['Worth', ([, v]) => money(v), { num: true }], ['Profit', ([, , g]) => (g == null ? '–' : gain(g)), { num: true }]], holding, { label: 'Holdings', empty: 'Nothing held.' })),
      (p.feeding || p.fedBy.length > 0) && panel('Same top holder', table([['Buys by', (r) => person(r.from), { main: true }], ['Top holder of those players', (r) => person(r.to)], ['Buys', (r) => h('b', { class: r.striking ? 'thin' : '' }, feedText(r)), { num: true }], ['Coins', (r) => `${coins(r.coins)} of ${coins(r.ofCoins)}`, { num: true }], ['Players', (r) => r.players.slice(0, 6).map((x, i) => [i ? ', ' : '', playerLink(x)])]],
        [...(p.feeding ? [{ ...p.feeding, from: p }] : []), ...p.fedBy.map((f) => ({ ...f, to: p }))], { label: 'Same top holder' })),
    ];
  }, 6);
  root.append(h('a.back', { href: '#people' }, '← People'), top, panel('History', hist.el)); paint(); return () => Promise.all([paint(), hist.again()]);
}

// ---- the log
const SEASONAL = (e) => e.fixed || e.voided;
/** The list itself, also on a person's, player's or team's page: { el, again }. */
function log_(filter) {
  const list = h('ul.log'), foot = h('div.pager'), bar = h('div.chosen', { hidden: true }), el = h('div.view', { 'aria-live': 'off' }, bar, list, foot), chosen = new Set(); let turn = 0;
  const count = () => { bar.hidden = !chosen.size; fill(bar, h('b', `${plural(chosen.size, 'event')} chosen`), button('Take back…', () => takeBack([...chosen].sort((a, b) => a - b)), 'mini on'), button('None', () => { chosen.clear(); for (const c of list.querySelectorAll('input:checked')) c.checked = false; count(); })); };
  const line = (e) => h('li', { class: e.voided ? 'gone' : '' }, h('label.tick2', SEASONAL(e) ? null : h('input', { type: 'checkbox', 'aria-label': `Choose #${e.seq}`, onchange: (x) => { if (x.target.checked) chosen.add(e.seq); else chosen.delete(e.seq); count(); } })),
    h('div.what', h('p', h('span.kind', tagOf(e.type)), say(e)), (noteOf(e) || e.voided) && h('p.note2', e.voided && flag('Taken back'), noteOf(e))), h('div.meta', time(e.at), h('small', `#${e.seq}`, e.by && /^account|^halt|^season-moved|^checkpoint-moved|^rule|^corrected|^posted|by-hand|^stock-frozen/.test(e.type) && e.people[e.by] ? [' · ', e.people[e.by]] : '')),
    SEASONAL(e) ? h('span') : button('Take back…', () => takeBack([e.seq]), 'plain', { 'aria-label': `Take back #${e.seq}` }));
  async function page(before, first) {
    const mine = first ? ++turn : turn; fill(foot, h('span.quiet', { role: 'status' }, 'Loading…'));
    try {
      let r, more = before, tries = 0; do { r = await read('log', { ...filter, before: more, limit: 50 }); more = r.older; } while (!r.events.length && more && ++tries < 5); // a stretch without a match
      if (mine !== turn) return; if (first) { fill(list); chosen.clear(); count(); }
      list.append(...r.events.map(line)); fill(foot, !list.firstChild && !more && none('Nothing here.'), more && button('Older', () => page(more, false)), !r.events.length && more && h('span.quiet', `Nothing down to #${more}`));
    } catch (e) { if (mine === turn) fill(foot, h('b.down', { role: 'alert' }, e.message), button('Try again', () => page(before, first))); }
  }
  page(null, true);
  return { el, again: () => page(null, true) };
}
/** As a view (root, '?about=x'), or as a part of another page (third argument). */
export function log(root, id, only) {
  if (only) return log_(only);
  const given = new URLSearchParams(id), filter = { type: given.get('type') || '', person: given.get('person') || '', about: given.get('about') || '' }, box = h('div'); let now;
  const paint = () => { now = log_(filter); fill(box, now.el); };
  const kind = h('select.text', { 'aria-label': 'Kind', onchange: (e) => { filter.type = e.target.value; paint(); } }, KINDS.map(([v, t]) => h('option', { value: v }, t)));
  const named = filter.about && { id: filter.about, name: playerName(filter.about) === filter.about ? teamName(filter.about) : playerName(filter.about) };
  root.append(h('div.filters', field('Kind', kind), picker({ label: 'Person', find: findPeople, placeholder: 'Anyone', onpick: (x) => { filter.person = x?.id ?? ''; paint(); } }), picker({ label: 'Player or team', placeholder: 'Any', value: named || null, find: (q) => [...findTeams(q).slice(0, 5), ...findPlayers()(q)], onpick: (x) => { filter.about = x?.id ?? ''; paint(); } })), box);
  paint(); return () => now.again();
}

// ---- season
function moveDate(d) {
  const input = h('input.text', { type: 'datetime-local', value: toLocal(d.at), id: 'date' }), says = h('p.quiet', { role: 'status' }), at = () => new Date(input.value).getTime(), tell = () => fill(says, at() ? whenFull(at()) : '–'); input.addEventListener('input', tell); tell();
  const name = d.checkpoint ? `${d.name} closes` : d.name;
  confirm({ title: `Move: ${name}`, what: [`Now ${whenFull(d.at)}`, 'Everyone sees the new date at once'], fields: [h('label', { for: 'date' }, 'New time, in your time zone'), input, says], go: 'Move', run: (note) => { if (!at()) throw wrong('Enter a date and time.'); return d.checkpoint ? send('move-checkpoint', { id: d.id, closesAt: at(), note }) : send('move-date', { id: d.id, at: at(), note }); }, done: `${name}: moved.` });
}
function setRule(r) {
  const unit = RULE[r.key]?.[1], input = h('input.text', { inputmode: 'decimal', value: String(shown(r.key, r.value)), id: 'rule', autocomplete: 'off' }), name = RULE[r.key]?.[0] ?? r.key, says = h('p.quiet', { role: 'status' }), value = () => kept(r.key, typed4(input.value));
  const tell = () => fill(says, `${ruleText(r.key, r.value)} → ${Number.isFinite(value()) ? ruleText(r.key, value()) : '–'} · from ${ruleText(r.key, r.least)} to ${ruleText(r.key, r.most)}`); input.addEventListener('input', tell); tell();
  confirm({ title: name, what: ['Counts for everyone from now on', r.value !== r.usual && `Started the season at ${ruleText(r.key, r.usual)}`], fields: [h('label', { for: 'rule' }, `New value${unit ? ` (${unit})` : ''}`), input, says], go: 'Change rule', done: 'Rule changed.',
    run: (note) => { const v = value(); if (!Number.isFinite(v) || v < r.least || v > r.most || (r.whole && !Number.isInteger(v))) throw wrong(`Enter ${r.whole ? 'a whole number ' : 'a number '}from ${ruleText(r.key, r.least)} to ${ruleText(r.key, r.most)}.`); if (v === r.value) throw wrong('That is the value now.'); return send('set-rule', { key: r.key, value: v, note }); } });
}
const typed4 = (s) => { const t = s.replace(/[,\s]/g, ''); return /^\d*\.?\d*$/.test(t) && /\d/.test(t) ? Number(t) : NaN; };
export function season(root) {
  const box = h('div.view'), paint = () => load(box, () => read('season'), (s) => { const rule = new Map(s.rules.map((r) => [r.key, r])); return [
    panel('Dates', h('ul.dates', s.dates.map((d) => h('li', { class: d.past ? 'past' : '' }, h('span', d.checkpoint ? `${d.name} closes` : d.name), h('b', time(d.at, whenFull(d.at))), h('small', d.past ? 'Done' : d.at > s.now ? `in ${countdown(d.at - s.now).slice(0, 2).map(([n, u]) => `${n} ${u}`).join(' ')}` : 'Due'), d.past || d.fixed ? h('span') : button('Move…', () => moveDate(d)))))),
    h('div.rulesets', RULE_GROUPS.map(([name, keys]) => panel(name, h('ul.rules', keys.filter((k) => rule.has(k)).map((k) => { const r = rule.get(k); return h('li', h('span', RULE[k][0]), h('b', { class: r.value !== r.usual ? 'thin' : '' }, ruleText(k, r.value)), h('small', r.value !== r.usual ? `was ${ruleText(k, r.usual)}` : ''), button('Change…', () => setRule(r), 'plain', { 'aria-label': `Change ${RULE[k][0]}` })); }))))),
  ]; }, 8);
  root.append(box); paint(); return paint;
}
