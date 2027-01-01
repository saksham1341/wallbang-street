// Roster changes, players, teams and matches.
import { h, fill, coins, price, search, teamLook } from '/lib.js';
import { badge } from '/ui.js';
import { names, read, send, load, panel, table, button, confirm, takeBack, preview, time, when, whenFull, plural, money, facts, flag, none, playerLink, teamLink, playerName, teamName, teamMark, choices, picker, findPlayers, findTeams, wrong, field, toast } from '/admin/kit.js';
import { log } from '/admin/views.js';
import { RESULT, changeWords, changeText } from '/admin/words.js';

const pick = (id) => (id ? { id, name: teamName(id) } : null), onDiscord = 'Announced in #market';

// ---- changing a line-up
/** Someone out, someone in, or both. */
function lineup({ team = null, out = null, into = null } = {}) {
  const at = { team, out, into }, ipo = names.phase !== 'live', says = h('ul.will'), outs = h('select.text', { onchange: (e) => { at.out = e.target.value || null; tell(); } });
  const fillOuts = () => fill(outs, h('option', { value: '' }, 'Nobody'), (names.teams.get(at.team)?.players ?? []).map((p) => h('option', { value: p, selected: p === at.out }, playerName(p))));
  const from = () => { const t = at.into && names.players.get(at.into.id)?.team; return t && t !== at.team ? t : null; };
  const tell = () => fill(says, !at.team ? null : [at.out && h('li', `${playerName(at.out)} leaves ${teamName(at.team)}`), at.into && h('li', `${at.into.name} joins ${teamName(at.team)}${from() ? `, leaving ${teamName(from())}` : at.into.fresh ? ', new on the market' : ''}`), (at.out || at.into) && [h('li', ipo ? 'At once; coins invested in the team move to its new players' : `Spread over the next 24 hours; shares held through the team move along`), h('li', `${[at.team, from()].filter(Boolean).map(teamName).join(' and ')} no longer follow${from() ? '' : 's'} the wiki’s line-up`), !ipo && h('li', onDiscord)]]);
  fillOuts(); tell();
  confirm({ title: 'Change a line-up', fields: [picker({ label: 'Team', find: findTeams, value: pick(team), onpick: (x) => { at.team = x?.id ?? null; at.out = null; fillOuts(); tell(); } }), field('Out', outs), picker({ label: 'In', find: (q) => findPlayers((p) => p.team !== at.team || !at.team)(q), value: into, placeholder: 'Nobody', own: (name) => ({ id: name, name }), onpick: (x) => { at.into = x; tell(); } }), says], go: 'Change line-up',
    run: (note) => { if (!at.team) throw wrong('Choose a team.'); if (!at.out && !at.into) throw wrong('Choose who leaves or joins.'); return send('lineup', { team: at.team, out: at.out, in: at.into && { id: at.into.id, name: at.into.name }, note }); }, done: 'Line-up changed.' });
}
const hold = (t, on) => confirm({ title: on ? `Keep ${t.name}’s line-up` : `${t.name}: follow the wiki`, calm: !on, go: on ? 'Keep it' : 'Follow the wiki', what: on ? [`Stays ${t.players.map(playerName).join(', ') || 'empty'}, whatever the wiki says`, 'A change of theirs that waits is dropped'] : ['Differences to the wiki count as roster changes again'], run: (note) => send('hold-team', { id: t.id, on, note }) });

// ---- roster changes
export function rosters(root) {
  const box = h('div.view');
  const readAgain = async () => { await send('read-rosters').catch((e) => toast(e.message, true)); };
  const samePlayer = (c) => confirm({ title: 'Same player', what: [`${playerName(c.out)} and ${c.in} are one person`, 'The stock stays, under the new name', 'No roster change'], note: 'wanted', go: 'Same player', run: async (note) => { await send('same-player', { id: c.out, now: c.in, note }); await readAgain(); } });
  const paint = () => load(box, () => read('rosters'), (r) => [
    h('div.state', { class: r.paused ? 'off' : '' }, h('div', h('b', r.paused ? 'Roster changes are paused' : 'Roster changes run by themselves'), h('small', r.readAt ? ['Wiki read ', time(r.readAt)] : 'Wiki not read since the last restart')),
      h('div.actions', button('Read now', async (e) => { e.target.disabled = true; await readAgain(); await window.refresh(); }), button('Change a line-up…', () => lineup()), r.paused
        ? button('Resume…', () => confirm({ title: 'Resume roster changes', go: 'Resume', what: r.pending.length ? [`${plural(r.pending.length, 'waiting change')} let through:`, ...r.pending.slice(0, 12).map(changeText), r.pending.length > 12 && `and ${r.pending.length - 12} more`] : ['Nothing is waiting'], note: 'wanted', run: async (note) => { await send('resume-swaps', { note }); await readAgain(); }, done: 'Resumed.' }), 'mini on')
        : button('Pause…', () => confirm({ title: 'Pause roster changes', go: 'Pause', what: ['New changes wait until you resume', 'Running ones go on'], note: 'wanted', run: (note) => send('pause-swaps', { note }), done: 'Paused.' })))),
    r.unusable && h('p.note', r.unusable), r.notListed && h('p.note', `Not listed, the name was someone else’s: ${r.notListed}`),
    panel('Waiting', table([['Change', (c) => [changeWords(c), c.approved && flag('Let through')], { main: true }], ['Seen', (c) => (c.seen ? time(c.seen) : '–'), { num: true }], ['Starts', (c) => (c.approved ? 'Next reading' : r.paused ? 'Paused' : c.starts ? time(c.starts) : '–'), { num: true }],
      ['', (c) => h('div.actions', !c.approved && button('Let through…', () => confirm({ title: 'Let through now', what: [changeText(c), names.phase === 'live' ? 'Starts now instead of waiting' : 'Happens now', names.phase === 'live' && onDiscord], go: 'Let through', run: async (note) => { await send('approve-change', { key: c.key, note }); await readAgain(); }, done: 'Let through.' })), c.kind === 'swap' && button('Same player…', () => samePlayer(c)), names.teams.has(c.team) && button('Refuse…', () => hold(names.teams.get(c.team), true)))]], r.pending, { label: 'Waiting', empty: 'Nothing is waiting.' })),
    panel('Running', table([['Change', (w) => [changeWords({ ...w, players: null }), w.byHand && flag('By hand'), w.status !== 'running' && flag('Stopped, coins wait for the IPO')], { main: true }], ['Steps done', (w) => `${w.done} of ${w.of}`, { num: true }], ['Next step', (w) => (w.status === 'running' && w.next ? time(w.next) : '–'), { num: true }], ['Ends', (w) => (w.status === 'running' ? time(w.ends) : '–'), { num: true }],
      ['', (w) => w.status === 'running' && button('Stop…', () => confirm({ title: 'Stop this roster change', what: [changeText({ ...w, players: null }), `${w.done} of ${w.of} steps stay as they are`, w.done > 0 && 'What moved goes back as a change of its own'], go: 'Stop it', note: 'wanted', run: (note) => send('cancel-swap', { id: w.id, note }), done: 'Stopped.' }))]], r.swaps, { label: 'Running', empty: 'Nothing is running.' })),
    r.listings.length > 0 && panel('In their own IPO', table([['Player', (x) => playerLink(x.id), { main: true }], ['Trading from', (x) => time(x.closesAt), { num: true }]], r.listings, { label: 'In their own IPO' })),
    [...names.teams.values()].some((t) => t.held) && panel('Line-ups kept by hand', table([['Team', (t) => teamMark(t.id), { main: true }], ['Players', (t) => t.players.map(playerName).join(', ')], ['', (t) => button('Follow the wiki…', () => hold(t, false))]], [...names.teams.values()].filter((t) => t.held), { label: 'Kept by hand' })),
  ], 6);
  root.append(box); paint(); return paint;
}

// ---- players
const STATUS = (p) => [p.frozen && flag('Frozen', 'bad'), p.status === 'ipo' && names.phase === 'live' && flag('In their IPO'), p.named && flag('Named by hand')];
/** A list of names to search, with a sort; nothing is asked of the server. */
function lister(root, { all, match, columns, sorts, label, more, href }) {
  const input = h('input.text', { type: 'search', placeholder: 'Search', 'aria-label': `Search ${label.toLowerCase()}` }), box = h('div'); let sort = sorts[0][0], dir = 'down', most = 60;
  const key = (s) => sorts.find(([k]) => k === s)[2];
  const paint = () => { const is = search(input.value), rows = all().filter((x) => match(x, is)).sort((a, b) => { const [x, y] = [key(sort)(a), key(sort)(b)]; return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'up' ? 1 : -1) || (a.name < b.name ? -1 : 1); });
    fill(box, table(columns, rows.slice(0, most), { label, empty: 'Nothing matches.', open: (x) => { location.hash = href(x); }, sort, dir, onsort: (s) => { dir = sort === s && dir === 'down' ? 'up' : sort === s ? 'down' : s === 'name' || s === 'team' ? 'up' : 'down'; sort = s; paint(); } }), rows.length > most && h('div.pager', h('span', `${most} of ${rows.length}`), button('Show all', () => { most = 1e9; paint(); }))); };
  const sorter = h('select.text', { 'aria-label': 'Sort by', onchange: (e) => { sort = e.target.value; dir = ['name', 'team'].includes(sort) ? 'up' : 'down'; paint(); } }, sorts.map(([v, t]) => h('option', { value: v }, t)));
  input.addEventListener('input', () => { most = 60; paint(); }); root.append(h('div.toolrow', input, sorter, more), box); paint(); return paint;
}
export function players(root, id) {
  if (id) return onePlayer(root, id);
  const add = button('Add a player…', () => { const input = h('input.text', { id: 'new', maxlength: 60, autocomplete: 'off' }); confirm({ title: 'Add a player', what: ['Without a team', names.phase === 'live' ? 'Their own IPO runs for a day, then trading opens' : 'People can invest in them at once'], fields: [h('label', { for: 'new' }, 'Name, as on the wiki'), input], go: 'Add', run: (note) => { if (!input.value.trim()) throw wrong('Enter a name.'); return send('add-player', { id: input.value.trim(), note }); }, done: 'Added.' }); });
  return lister(root, { label: 'Players', all: () => [...names.players.values()], match: (p, is) => is(p.name, p.id, p.team && teamName(p.team)), href: (p) => `#players/${encodeURIComponent(p.id)}`, more: add,
    sorts: [['invested', 'Most coins', (p) => p.invested], ['holders', 'Most holders', (p) => p.holders], ['price', 'Highest price', (p) => p.price ?? 0], ['name', 'Name', (p) => p.name.toLowerCase()], ['team', 'Team', (p) => (p.team ? teamName(p.team).toLowerCase() : '~')]],
    columns: [['Player', (p) => h('span.who', badge(p.team ? teamName(p.team) : ''), h('span', playerLink(p.id), STATUS(p))), { main: true, sort: 'name' }], ['Team', (p) => (p.team ? teamLink(p.team) : 'No team'), { sort: 'team' }], ['Price', (p) => (p.price == null ? '–' : price(p.price)), { num: true, sort: 'price' }], ['Coins in', (p) => money(p.invested), { num: true, sort: 'invested' }], ['Holders', (p) => p.holders, { num: true, sort: 'holders' }]] });
}
const freeze = (p, on) => confirm({ title: `${on ? 'Freeze' : 'Unfreeze'} ${p.name}`, calm: !on, what: on ? ['Nobody can trade or invest in them, or in their team as a whole', 'Their page says “Trading paused.”'] : ['Trading goes on'], go: on ? 'Freeze' : 'Unfreeze', run: (note) => send('freeze-stock', { id: p.id, on, note }) });
function rename(p) {
  const input = h('input.text', { id: 'name', value: p.name, maxlength: 60, autocomplete: 'off' });
  confirm({ title: `Rename ${p.name}`, what: ['Everyone sees the new name at once', 'The wiki no longer changes it', 'Old names stay in the log'], fields: [h('label', { for: 'name' }, 'New name'), input], go: 'Rename', run: (note) => send('rename-player', { id: p.id, name: input.value, note }), done: 'Renamed.' });
}
function erase(p) {
  const input = h('input.text', { id: 'label', placeholder: 'Player 12', maxlength: 60, autocomplete: 'off' });
  confirm({ title: `Erase the name ${p.name}`, what: ['Gone everywhere, the whole history included', 'The stock trades on under the label', 'Their address changes', 'Can’t be taken back'], fields: [h('label', { for: 'label' }, 'Label instead'), input], note: null, go: 'Erase the name', run: async () => { const label = input.value.trim(); if (!label) throw wrong('Enter a label.'); await send('relabel', { id: p.id, label }); history.replaceState(null, '', `#players/${encodeURIComponent(label)}`); names.phase = null; dispatchEvent(new Event('hashchange')); }, done: 'Name erased.' });
}
function onePlayer(root, id) {
  const top = h('div.view'), hist = log(null, '', { about: id });
  const paint = () => { const p = names.players.get(id); if (!p) { fill(top, none('No such player.')); return; }
    fill(top, h('header.person', badge(p.team ? teamName(p.team) : ''), h('div', h('h1', p.name), h('p.quiet', p.team ? teamLink(p.team) : 'No team', p.id !== p.name && ` · id ${p.id}`, STATUS(p))),
      h('div.actions', button(p.frozen ? 'Unfreeze…' : 'Freeze…', () => freeze(p, !p.frozen)), button('Rename…', () => rename(p)), p.named && button('Name from the wiki…', () => confirm({ title: 'Name from the wiki', what: ['The wiki’s name comes back at the next reading'], calm: true, go: 'Use the wiki’s', run: (note) => send('rename-player', { id, name: null, note }) })), names.phase !== 'closed' && names.phase !== 'ended' && [button('Move…', () => lineup({ into: { id, name: p.name } })), p.team && button('Off the team…', () => lineup({ team: p.team, out: id }))], button('Erase the name…', () => erase(p)), h('a.mini', { href: `/valorant/player/${encodeURIComponent(id)}`, target: '_blank', rel: 'noopener' }, 'Public page ↗'))),
    h('dl.figures', [['Price', p.price == null ? '–' : price(p.price)], ['Coins in', coins(p.invested)], ['Holders', p.holders], p.closesAt && ['Trading from', when(p.closesAt)]].filter(Boolean).map(([k, v]) => h('div', h('dt', k), h('dd', v))))); };
  root.append(h('a.back', { href: '#players' }, '← Players'), top, panel('History', hist.el)); paint(); return () => { paint(); return hist.again(); };
}

// ---- teams
const TIER = { vct: 'VCT', qualifier: 'Qualifier' };
export function teams(root, id) {
  if (id) return oneTeam(root, id);
  return lister(root, { label: 'Teams', all: () => [...names.teams.values()], match: (t, is) => is(t.name, t.id, t.tag, t.region), href: (t) => `#teams/${encodeURIComponent(t.id)}`, more: button('Change a line-up…', () => lineup()),
    sorts: [['invested', 'Most coins', (t) => t.invested], ['holders', 'Most holders', (t) => t.holders], ['name', 'Name', (t) => t.name.toLowerCase()]],
    columns: [['Team', (t) => h('span.who', badge(t.name), h('span', teamLink(t.id), t.held && flag('Line-up by hand'), t.own.length > 0 && flag('Edited'))), { main: true, sort: 'name' }], ['Region', (t) => `${t.region ?? '–'} · ${TIER[t.tier]}`], ['Players', (t) => (t.players.length ? t.players.map(playerName).join(', ') : '–')], ['Coins in', (t) => money(t.invested), { num: true, sort: 'invested' }], ['Holders', (t) => t.holders, { num: true, sort: 'holders' }]] });
}
function editTeam(t) {
  const look = teamLook(t.name), name = h('input.text', { value: t.name, maxlength: 60 }), tag = h('input.text', { value: t.tag ?? '', maxlength: 5, placeholder: look.mono }), region = h('input.text', { value: t.region ?? '', maxlength: 30 }), tier = h('select.text', Object.entries(TIER).map(([v, x]) => h('option', { value: v, selected: v === t.tier }, x)));
  const was = t.colours ?? [look.colour, look.second ?? '#0F1923'], colour = was.map((c, i) => h('input.colour', { type: 'color', value: c.toLowerCase(), 'aria-label': i ? 'Second colour' : 'Main colour' }));
  confirm({ title: `Edit ${t.name}`, what: ['Everyone sees it at once', 'The wiki no longer changes what you change here'], fields: [field('Name', name), h('div.two', field('Short name', tag), field('Tier', tier)), h('div.two', field('Region', region), h('div.field', h('span', 'Colours'), h('div.colours', colour)))], go: 'Save', done: 'Saved.',
    run: (note) => { const set = {}, c = colour.map((x) => x.value.toUpperCase()); if (name.value.trim() !== t.name) set.name = name.value.trim(); if (tag.value.trim() !== (t.tag ?? '')) set.tag = tag.value.trim() || null; if (region.value.trim() !== (t.region ?? '')) set.region = region.value.trim(); if (tier.value !== t.tier) set.tier = tier.value; if (c.join() !== was.join().toUpperCase()) set.colours = c; if (!Object.keys(set).length) throw wrong('Nothing has changed.'); return send('change-team', { id: t.id, set, note }); } });
}
function oneTeam(root, id) {
  const top = h('div.view'), hist = log(null, '', { about: id }), can = () => !['closed', 'ended'].includes(names.phase);
  const paint = () => { const t = names.teams.get(id); if (!t) { fill(top, none('No such team.')); return; }
    fill(top, h('header.person', badge(t.name), h('div', h('h1', t.name), h('p.quiet', `${t.region ?? '–'} · ${TIER[t.tier]}`, t.own.length > 0 && flag('Edited'))), h('div.actions', button('Edit…', () => editTeam(t)), button('Lock for a match…', () => lock({ teams: [id] })), h('a.mini', { href: `/valorant/team/${encodeURIComponent(id)}`, target: '_blank', rel: 'noopener' }, 'Public page ↗'))),
      h('dl.figures', [t.level != null && ['Level', price(t.level)], ['Coins in', coins(t.invested)], ['Holders', t.holders]].filter(Boolean).map(([k, v]) => h('div', h('dt', k), h('dd', v)))),
      panel('Line-up', h('div.state', { class: t.held ? 'off' : '' }, h('b', t.held ? 'Kept by hand' : 'Follows the wiki'), h('div.actions', button(t.held ? 'Follow the wiki…' : 'Keep by hand…', () => hold(t, !t.held)), can() && button('Change…', () => lineup({ team: id })))),
        table([['Player', (p) => [playerLink(p.id), STATUS(p)], { main: true }], ['Price', (p) => (p.price == null ? '–' : price(p.price)), { num: true }], ['Coins in', (p) => money(p.invested), { num: true }], ['', (p) => can() && button('Out…', () => lineup({ team: id, out: p.id }))]], t.players.map((p) => names.players.get(p)), { label: 'Line-up', empty: 'No players.' }))); };
  root.append(h('a.back', { href: '#teams' }, '← Teams'), top, panel('History', hist.el)); paint(); return () => { paint(); return hist.again(); };
}

// ---- matches
function lock(x = {}) {
  const at = [x.teams?.[0] ?? null, x.teams?.[1] ?? null], hours = h('input.text', { id: 'hours', inputmode: 'decimal', value: '12', autocomplete: 'off' }), until = h('p.quiet', { role: 'status' }), n = () => Number(hours.value), tell = () => fill(until, n() > 0 && n() <= 168 ? `Until ${whenFull(Date.now() + n() * 36e5)}` : '–'); hours.addEventListener('input', tell); tell();
  confirm({ title: x.id ? `Lock ${x.teams.map(teamName).join(' v ')}` : 'Lock teams', what: ['Nobody can trade their players from now on', 'Opens with the result, or after the time below'], fields: [!x.id && [0, 1].map((i) => picker({ label: i ? 'Other team (optional)' : 'Team', find: findTeams, value: pick(at[i]), onpick: (t) => { at[i] = t?.id ?? null; } })), h('label', { for: 'hours' }, 'Hours'), hours, until], go: 'Lock', done: 'Locked.',
    run: (note) => { if (!(n() > 0 && n() <= 168)) throw wrong('Enter hours, up to 168.'); const teams = at.filter(Boolean); if (!x.id && !teams.length) throw wrong('Choose a team.'); return send('lock-match', { ...(x.id ? { id: x.id } : { teams }), hours: n(), note }); } });
}
/** x: a match ({ id, teams }), nothing for one of the owner's own, or a result to correct ({ void: its event }). */
function result(x = {}) {
  const at = { teams: [...(x.teams ?? [null, null])], r: new Map(x.players?.map((p) => [p.id, p.result])) }, grid = h('div.sides'), score = [0, 1].map((i) => h('input.text', { inputmode: 'numeric', maxlength: 2, value: x.score ? String(x.score[i]) : '', 'aria-label': `Maps won, team ${i + 1}`, autocomplete: 'off' }));
  const extra = (x.players ?? []).map((p) => p.id);
  const roster = () => at.teams.flatMap((t) => (t && names.teams.get(t)?.players) || []).filter((p) => names.players.get(p).status === 'live'), all = () => [...new Set([...extra, ...roster()])];
  const draw = () => fill(grid, at.teams.filter(Boolean).map((t) => { const own = all().filter((p) => (names.players.get(p)?.team ?? null) === t); return h('fieldset', h('legend', teamName(t)), own.length ? own.map(row) : none(names.teams.has(t) ? 'No players.' : 'Not on the market.')); }), ((rest) => rest.length > 0 && h('fieldset', h('legend', 'Others'), rest.map(row)))(all().filter((p) => !at.teams.includes(names.players.get(p)?.team))));
  const row = (p) => h('label', h('span', playerName(p)), h('select.text', { class: at.r.get(p) ?? 'quiet', onchange: (e) => { at.r.set(p, e.target.value); e.target.className = `text ${e.target.value}`; } }, Object.entries(RESULT).map(([v, t]) => h('option', { value: v, selected: v === (at.r.get(p) ?? 'quiet') }, t))));
  draw();
  confirm({ title: x.void ? 'Correct a result' : 'Enter a result', go: x.void ? 'Correct' : 'Enter result', done: x.void ? 'Corrected.' : 'Result entered.',
    what: [x.void && 'The old result is taken back:', !x.void && 'Holders are paid and prices move at once', !x.void && 'The wiki’s result for it no longer counts', !x.void && onDiscord], before: x.void ? async () => [await preview([x.void]), h('ul.will', h('li', 'Then the new result pays and moves prices, at once'), h('li', 'The wiki’s result for it no longer counts'), h('li', onDiscord))] : undefined,
    fields: [!x.teams && [0, 1].map((i) => picker({ label: i ? 'Other team' : 'Team', find: findTeams, onpick: (t) => { at.teams[i] = t?.id ?? null; draw(); } })), h('div.field', h('span', 'Maps (optional)'), h('div.score', score[0], h('b', ':'), score[1])), grid],
    run: (note) => {
      if (!at.teams[0] || !at.teams[1]) throw wrong('Choose two teams.'); const typed = score.map((s) => s.value.trim()), maps = typed.some(Boolean) ? typed.map(Number) : null; if (maps && (typed.some((s) => !/^\d+$/.test(s)))) throw wrong('Enter both map scores, or none.');
      return send('set-result', { ...(x.void ? { void: x.void } : x.id ? { id: x.id } : { teams: at.teams }), score: maps, players: all().map((id) => ({ id, result: at.r.get(id) ?? 'quiet' })), note });
    } });
}
const versus = (x) => x.teams.map((t, i) => [i ? [' ', x.score ? h('b', x.score.join(':')) : 'v', ' '] : '', teamLink(t)]);
export function matches(root) {
  const box = h('div.view');
  const paint = () => load(box, () => read('matches'), (r) => {
    const locked = r.matches.filter((x) => x.locked), next = r.matches.filter((x) => !x.locked), live = names.phase === 'live';
    const acts = (x) => h('div.actions', live && x.teams?.length === 2 && button('Result…', () => result({ id: x.id, teams: x.teams })), x.state !== 'off' && (x.locked || x.planned) && button(x.locked ? 'Unlock…' : 'Don’t lock…', () => confirm({ title: `Unlock ${x.teams.map(teamName).join(' v ')}`, what: [x.locked ? 'People can trade these players at once' : 'People can trade these players during the match'], go: 'Unlock', run: (note) => send('unlock-match', { id: x.id, note }), done: 'Unlocked.' })), !x.locked && button('Lock now…', () => lock(x)), x.planned && x.state !== 'schedule' && button('Back to the schedule…', () => confirm({ title: 'Back to the schedule', calm: true, what: [`Locks at ${when(x.started)}, as planned`], go: 'Back to the schedule', run: (note) => send('follow-schedule', { id: x.id, note }) })));
    const mark = (x) => [x.state === 'hand' && flag('By hand'), x.state === 'off' && flag('Lock off')];
    return [
      h('div.actions.lead', button('Lock teams…', () => lock()), live && button('Enter a result…', () => result())),
      panel('Locked now', table([['Match', (x) => [versus(x), mark(x)], { main: true }], ['Started', (x) => time(x.started), { num: true }], ['Opens at the latest', (x) => time(x.until), { num: true }], ['', acts]], locked, { label: 'Locked now', empty: 'No match right now.' })),
      panel('Coming up', table([['Match', (x) => [versus(x), mark(x)], { main: true }], ['Starts', (x) => time(x.started), { num: true }], ['', acts]], next, { label: 'Coming up', empty: 'Nothing scheduled.' })),
      panel('Results', r.played.length ? h('ul.log', r.played.map((p) => h('li', { class: p.voided ? 'gone' : '' }, h('div.what', h('p', versus(p), p.byHand && flag('By hand'), p.voided && flag('Taken back')), h('ul.outcomes', p.players.filter((x) => x.result !== 'quiet').map((x) => h('li', { class: x.result }, playerLink(x.id), ` ${RESULT[x.result]}`))), h('p.quiet', p.voided ? p.note : p.income ? `${plural(p.income.people, 'person', 'people')} paid ${coins(p.income.coins)} coins` : 'Nobody was paid', !p.voided && p.note && ` · ${p.note}`)), h('div.meta', time(p.at), h('small', `#${p.seq}`)),
        p.voided ? h('span') : h('div.actions', live && button('Correct…', () => result({ void: p.seq, teams: p.teams, score: p.score, players: p.players })), button('Take back…', () => takeBack([p.seq], `Take back ${p.teams.map(teamName).join(' v ')}`, ['The wiki’s result counts again if it still has one'])))))) : none('No results yet.')),
    ];
  }, 6);
  root.append(box); paint(); return paint;
}
