// The owner's actions beyond the ones in service.mjs: checked here, then made to happen as events (src/engine/owner.mjs).
// Each needs a note, which stays in the log.
import { U } from './engine/curve.mjs';
import { OrderError } from './engine/state.mjs';
import { season as S, dateOf } from './engine/params.mjs';
import { pickSlices } from './engine/swap.mjs';
import { RESULTS } from './engine/company.mjs';
import { fillTeams } from './form.mjs';
import { okId, okColours, okTag } from './rosters.mjs';

const HOUR = 36e5, DAY = 24 * HOUR, MOST = 1e7, LONGEST = 7 * DAY; // the most coins at once; the longest lock by hand
const bad = (msg) => { throw new OrderError('bad_request', msg); };
export const noteOf = (b) => String(b?.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);

/** Events that hold up the whole season: these can't be taken out. */
export const FIXED = new Set(['season-started', 'players-listed', 'joined', 'ipo-closed', 'trading-opened', 'corrected', 'hour-passed']);

/** What each rule may be: [least, most, whole numbers only]. Outside of it the market would break, not just change. */
const LIMITS = {
  fee: [0, 0.5], maxMove: [0.001, 10], slippage: [0, 1], maintenance: [1, 2], shortLimit: [0, 1], shortDepth: [0, 1], recallLimit: [0, 1], capShares: [0, 1],
  maxShortLegs: [0, 100, true], minOrder: [0.01, 1e4], alwaysAllowed: [0, 1e7], listingHours: [1, 240], listingLockHours: [0, 240], swapHoldHours: [0, 240], swapMaxTeams: [0, 1000, true], swapMaxQualifiers: [0, 1000, true],
  pot: [0, 0.9], potWin: [0, 1], weightStar: [0, 100], weightQuiet: [0, 100], weightFlop: [0, 100], weightDisaster: [0, 100], salary: [0, 1e5],
  ...Object.fromEntries(RESULTS.flatMap((k) => ['Won', 'Lost'].map((w) => [`pay${k[0].toUpperCase()}${k.slice(1)}${w}`, [-1, 1]]))),
  lockHours: [0.25, 168], leastDepth: [1, 1e6], coinsPerDepth: [1, 1e7],
};
export const limitsOf = (key) => LIMITS[key] ?? [0, 1e9];
export function checkRule(key, value) { const [least, most, whole] = limitsOf(key); if (value < least || value > most || (whole && !Number.isInteger(value))) bad(`${key} must be ${whole ? 'a whole number ' : ''}from ${least} to ${most}.`); }

/** Every date that can still move, in order: [{ id, name, at, past }]. */
export function datesOf(s) {
  const { m, closed } = s;
  return [
    { id: 'ipoStart', name: 'IPO opens', at: dateOf(m, 'ipoStart'), past: s.phase !== 'soon', fixed: true },
    { id: 'ipoEnd', name: 'IPO closes', at: dateOf(m, 'ipoEnd'), past: m.phase !== 'ipo' },
    { id: 'open', name: 'Trading opens', at: dateOf(m, 'open'), past: !['ipo', 'closed'].includes(m.phase) },
    ...S.checkpoints.map((c) => ({ id: c.id, name: c.name, checkpoint: true, at: m.closes[c.id] ?? c.closesAt, past: m.phase === 'ended' || closed.some((x) => x.id === c.id) })),
  ];
}
/** A date may only move to a time to come, between the one before it and the one after it. */
export function checkDate(s, id, at) {
  const all = datesOf(s), i = all.findIndex((d) => d.id === id), d = all[i];
  if (!d || d.fixed || d.past) bad('This date can’t move any more.');
  if (!Number.isSafeInteger(at) || at <= s.now()) bad('Needs a time to come.');
  if (i && at <= all[i - 1].at) bad(`Must be after ${all[i - 1].name}.`);
  if (all[i + 1] && at >= all[i + 1].at) bad(`Must be before ${all[i + 1].name}.`);
}

const ACTIONS = {
  halt(s, b, emit) {
    if (!['trading', 'investing'].includes(b.what)) bad('Needs what: trading or investing.');
    if (Boolean(s.m.halt?.[b.what]) === Boolean(b.on)) bad('It already is.');
    emit('halt-set', { what: b.what, on: Boolean(b.on) });
  },
  'give-coins'(s, b, emit) {
    const a = s.m.accounts.get(b.id) || bad('No such account.'), c = Math.round(Number(b.coins) * U);
    if (!Number.isSafeInteger(c) || !c || Math.abs(c) > MOST * U) bad(`Needs coins: an amount up to ${MOST.toLocaleString('en')}, less than 0 to take.`);
    if (a.cash + c < 0) bad(`They have only ${Math.floor(a.cash / U).toLocaleString('en')} coins in cash.`);
    emit('account-coins', { id: a.id, coins: c });
  },
  'copy-account'(s, b, emit) {
    const { m } = s, a = m.accounts.get(b.id) || bad('No such account.'), to = m.accounts.get(b.to) || bad('Nobody has logged in with that one yet.');
    if (m.phase !== 'ipo') bad('Only during the IPO.');
    if (a === to || a.movedTo || to.movedTo) bad('Needs another account.');
    if (!m.pledgesOf.get(a.id)?.size) bad(`${a.name} has invested in nothing.`);
    if (m.pledgesOf.get(to.id)?.size) bad(`${to.name} has invested already.`);
    emit('account-copied', { id: a.id, to: to.id });
  },
  'move-account'(s, b, emit) {
    const { m } = s, a = m.accounts.get(b.id) || bad('No such account.'), to = m.accounts.get(b.to) || bad('Nobody has logged in with that one yet.');
    if (a === to) bad('Needs another login.');
    if (a.movedTo || to.movedTo || to.login) bad('One of them was moved already.');
    if (m.legsOf.get(to.id)?.size || m.pledgesOf.get(to.id)?.size) bad(`${to.name} holds something. They have to sell it first.`);
    emit('account-moved', { id: a.id, to: to.id });
  },
  'lock-match'(s, b, emit) {
    const now = s.now(), known = b.id ? s.m.matches[b.id] ?? s.m.held?.[b.id] : null, teams = [...new Set(b.teams || known?.teams || [])], long = Number(b.hours ?? s.m.params.lockHours) * HOUR;
    if (b.id && !known) bad('No such match.');
    if (!teams.length || teams.length > 2 || !teams.every((t) => s.m.teams.has(t))) bad('Needs one or two teams.');
    if (!(long > 0 && long <= LONGEST)) bad('Needs hours: up to 168.');
    emit('match-held', { id: b.id || `hand-${s.lastSeq + 1}`, on: true, teams, at: now, until: now + Math.round(long) });
  },
  'unlock-match'(s, b, emit) {
    const planned = s.m.matches[b.id]; if (!planned && !s.m.held?.[b.id]?.on) bad('No such match.');
    emit('match-held', planned ? { id: b.id, on: false, until: Math.max(s.now(), planned.at) + LONGEST } : { id: b.id, on: null });
  },
  'follow-schedule'(s, b, emit) { if (!s.m.held?.[b.id] || !s.m.matches[b.id]) bad('No such match.'); emit('match-held', { id: b.id, on: null }); },
  /** Enter a result, or with `void` put it in the place of one that was wrong. */
  'set-result'(s, b, emit, note, by) {
    const { m } = s, now = s.now(), old = b.void == null ? null : s.store.event(b.void);
    if (m.phase !== 'live') bad('Only while trading is open.');
    if (b.void != null && (old?.type !== 'match-played' || s.voids.has(old.seq))) bad('No such result.');
    const id = old?.data.id ?? b.id ?? `hand-${s.lastSeq + 1}`, teams = old?.data.teams ?? b.teams ?? m.matches[b.id]?.teams, at = old?.data.at ?? m.matches[id]?.at ?? now;
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) bad('Odd match id.');
    if (!old && s.store.events({ type: 'match-played', limit: 400 }).some((e) => e.data.id === id && !s.voids.has(e.seq))) bad('This match has a result already. Correct that one.');
    if (!Array.isArray(teams) || teams.length !== 2 || teams[0] === teams[1] || !teams.every(okId) || !teams.some((t) => m.teams.has(t))) bad('Needs two teams.');
    const score = b.score == null ? null : Array.isArray(b.score) && b.score.length === 2 && b.score.every((x) => Number.isInteger(x) && x >= 0 && x < 100) ? b.score : bad('The score needs two whole numbers.');
    if (!Array.isArray(b.players) || !b.players.length || b.players.length > 20 || new Set(b.players.map((p) => p?.id)).size !== b.players.length || !b.players.every((p) => m.stocks.has(p?.id) && (p.result === null || RESULTS.includes(p.result)))) bad(`Needs players: each once, with a result (${RESULTS.join(', ')}).`);
    const was = new Map(old?.data.players.map((p) => [p.id, p])), side = (p) => teams.indexOf(m.stocks.get(p.id).teamId), won = (p) => (!score || score[0] === score[1] || side(p) < 0 ? null : score[side(p)] > score[1 - side(p)]);
    const players = b.players.map((p) => { const x = was.get(p.id); return { id: p.id, result: p.result, kills: x?.kills ?? null, deaths: x?.deaths ?? null, acs: x?.acs ?? null, won: score ? won(p) : x?.won ?? null }; });
    if (old) s.admin('fix', { void: [old.seq], note }, by);
    emit('match-played', { id, at, teams, score: score ?? old?.data.score ?? null, players: fillTeams(m, teams, score ?? old?.data.score, players), byHand: true });
  },
  'add-player'(s, b, emit) {
    const id = String(b.id ?? '').trim(), name = String(b.name || id).trim();
    if (!okId(id) || !okId(name)) bad('Needs a name of up to 60 letters, without | or :.');
    if ([...s.m.stocks.keys()].some((x) => x.toLowerCase() === id.toLowerCase())) bad('This player is already here.');
    if (s.m.phase === 'ended') bad('The season is over.');
    emit('player-added', { id, name, team: null });
  },
  'rename-player'(s, b, emit) {
    const p = s.m.stocks.get(b.id) || bad('No such player.'), name = b.name == null ? null : String(b.name).trim();
    if (name === null ? !p.named : !okId(name) || (name === p.name && p.named)) bad('Needs another name of up to 60 letters, without | or :.');
    emit('player-named', { id: p.id, name });
  },
  /** One line-up change: out, in, or both. At once during the IPO, as a roster change while trading is open. The teams then keep their line-up. */
  lineup(s, b, emit) {
    const { m } = s, t = m.teams.get(b.team) || bad('No such team.'), out = b.out || null, into = b.in?.id ? { id: String(b.in.id).trim(), name: String(b.in.name || b.in.id).trim() } : null, known = into && m.stocks.get(into.id);
    if (!out && !into) bad('Needs out, in or both.');
    if (out && !t.members.includes(out)) bad('Out must be one of their players.');
    if (into && (!okId(into.id) || !okId(into.name) || t.members.includes(into.id))) bad('In must be someone else, with a name of up to 60 letters.');
    const from = known?.teamId && m.teams.get(known.teamId)?.members.includes(into.id) ? known.teamId : null;
    if (m.phase === 'ipo') {
      if (out) emit('player-placed', { id: out, team: null });
      if (into) emit(...(known ? ['player-placed', { id: into.id, team: t.id }] : ['player-added', { ...into, team: t.id }]));
      return;
    }
    if (m.phase !== 'live') bad('Only during the IPO or while trading is open.');
    for (const w of m.swaps.values()) if (w.status === 'running' && [w.outId, w.inId].some((x) => x && (x === out || x === into?.id))) bad('One of them is in a roster change already.');
    emit('team-roster-held', { teams: [t.id, ...(from ? [from] : [])], on: true });
    if (known) into.name = known.name;
    if (from) emit('swap-started', { teamId: from, outId: into.id, slices: pickSlices(m, s.now()), byHand: true });
    emit('swap-started', { teamId: t.id, ...(out && { outId: out }), ...(into && { inPlayer: into }), ...(!out && { of: t.members.length + 1 }), slices: pickSlices(m, s.now()), byHand: true });
  },
  'hold-team'(s, b, emit) { const t = s.m.teams.get(b.id) || bad('No such team.'); if (Boolean(t.held) === Boolean(b.on)) bad('It already is.'); emit('team-roster-held', { teams: [t.id], on: Boolean(b.on) }); },
  'change-team'(s, b, emit) {
    const t = s.m.teams.get(b.id) || bad('No such team.'), g = b.set || {}, set = {};
    if ('name' in g) { const name = String(g.name).trim(); if (!okId(name) || [...s.m.teams.values()].some((x) => x !== t && x.name.toLowerCase() === name.toLowerCase())) bad('Needs a name no other team has.'); set.name = name; }
    if ('tag' in g) set.tag = g.tag === null ? null : okTag(g.tag) ?? bad('The short name is up to 5 letters or numbers.');
    if ('region' in g) { const r = String(g.region ?? '').trim(); if (!r || r.length > 30) bad('Needs a region.'); set.region = r; }
    if ('colours' in g) set.colours = g.colours === null ? null : okColours(g.colours) ?? bad('Needs two colours like #FF4655.');
    if ('tier' in g) set.tier = ['vct', 'qualifier'].includes(g.tier) ? g.tier : bad('The tier is vct or qualifier.');
    for (const k of Object.keys(set)) if (JSON.stringify(set[k]) === JSON.stringify(t[k] ?? null)) delete set[k];
    if (!Object.keys(set).length) bad('Nothing would change.');
    emit('team-changed-by-hand', { id: t.id, set });
  },
  'approve-change'(s, b, emit) { if (typeof b.key !== 'string' || !Object.hasOwn(s.m.roster.pending, b.key)) bad('This change is not waiting any more.'); emit('roster-change-approved', { key: b.key }); },
  'move-date'(s, b, emit) { if (!['ipoEnd', 'open'].includes(b.id)) bad('Needs id: ipoEnd or open.'); checkDate(s, b.id, b.at); emit('season-moved', { id: b.id, at: b.at }); },
};

/** Do one of them; false if there is no such action. `emit(type, data)` makes an event happen. */
export function act(s, action, b, emit, by) {
  if (!Object.hasOwn(ACTIONS, action)) return false;
  const note = noteOf(b); if (!note) bad('Needs a note.');
  ACTIONS[action](s, b, (type, data) => emit(type, { ...data, note }), note, by);
  return true;
}
