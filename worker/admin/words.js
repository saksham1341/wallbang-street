// Every kind of event in words. say() gives a list of texts and elements; names in it are links.
import { h, coins, signed } from '/lib.js';
import { playerLink, teamLink, personLink, playerName, teamName, plural, when } from './kit.js';

/** What the log can be narrowed to: [value, label]. The values are event types, as the server takes them. */
export const KINDS = [
  ['', 'Everything'], ['order', 'Orders'], ['pledged', 'Investments'], ['joined,profile-changed,recap-shared', 'People joining'], ['match-played,match-held', 'Matches'],
  ['swap-started,swap-sliced,swap-cancelled,swaps-paused,swaps-resumed,roster-followed,team-pledges-followed,team-listed,listings-opened,player-moved,player-renamed,team-changed,roster-change-seen,roster-change-gone,roster-change-approved', 'Roster changes'],
  ['halt-set,account-coins,account-moved,account-copied,account-frozen,account-excluded,stock-frozen,match-held,player-added,player-placed,player-named,player-relabelled,team-changed-by-hand,team-roster-held,roster-change-approved,swaps-paused,swaps-resumed,rule-changed,checkpoint-moved,season-moved,corrected,posted', 'Done by admins'],
  ['corrected', 'Fixes'], ['season-started,players-listed,ipo-closed,trading-opened,salary-paid,checkpoint-closed,checkpoint-moved,season-moved,season-ended,rule-changed', 'Season and rules'],
];
export const RESULT = { star: 'Popped off', quiet: 'Normal', flop: 'Flop', disaster: 'Disaster' };
export const DATE = { ipoEnd: 'IPO closes', open: 'Trading opens', kickoff: 'Kickoff', seoul: 'Masters Seoul', cup1: 'Cup 1', valencia: 'Masters València', cup2: 'Cup 2', champions: 'Champions' };
/** [name, unit]. '%' ones are kept as a part of 1. */
export const RULE = {
  fee: ['Fee on a trade', '%'], maxMove: ['Most one buy or short moves a price', '%'], slippage: ['Price slip allowed', '%'], minOrder: ['Smallest order per player', 'coins'], capShares: ['Most of a player per person', '%'], alwaysAllowed: ['Position always allowed', 'coins'],
  maintenance: ['Short closes below, × cost', '×'], shortLimit: ['Most shorts, of shares held', '%'], shortDepth: ['Most shorts, of depth', '%'], maxShortLegs: ['Open shorts per person and player', ''], recallLimit: ['Shorts called back above', '%'],
  pot: ['Put into the match pot', '%'], potWin: ['Of the pot, to the winning team', '%'], weightStar: ['Pot weight, popped off', ''], weightQuiet: ['Pot weight, normal', ''], weightFlop: ['Pot weight, flop', ''], weightDisaster: ['Pot weight, disaster', ''],
  payStarWon: ['Popped off, won', '%'], payStarLost: ['Popped off, lost', '%'], payQuietWon: ['Normal, won', '%'], payQuietLost: ['Normal, lost', '%'], payFlopWon: ['Flop, won', '%'], payFlopLost: ['Flop, lost', '%'], payDisasterWon: ['Disaster, won', '%'], payDisasterLost: ['Disaster, lost', '%'],
  salary: ['Coins for everyone, a week', 'coins'], lockHours: ['Match lock ends after', 'hours'],
  listingHours: ['IPO of a new player', 'hours'], listingLockHours: ['Only adding before it ends', 'hours'], swapHoldHours: ['Roster change waits', 'hours'], swapMaxTeams: ['Teams changing a day before a pause', ''], swapMaxQualifiers: ['Qualifier teams a day before a pause', ''],
  leastDepth: ['Least depth', ''], coinsPerDepth: ['Coins per depth', 'coins'],
};
export const RULE_GROUPS = [['Trades', ['fee', 'maxMove', 'slippage', 'minOrder', 'capShares', 'alwaysAllowed']], ['Match pot', ['pot', 'potWin', 'weightStar', 'weightQuiet', 'weightFlop', 'weightDisaster', 'lockHours']], ['Winnings: + holders, − shorts', ['payStarWon', 'payStarLost', 'payQuietWon', 'payQuietLost', 'payFlopWon', 'payFlopLost', 'payDisasterWon', 'payDisasterLost']], ['Coins', ['salary']], ['Shorts', ['maintenance', 'shortLimit', 'shortDepth', 'maxShortLegs', 'recallLimit']], ['Roster changes', ['swapHoldHours', 'swapMaxTeams', 'swapMaxQualifiers', 'listingHours', 'listingLockHours']], ['IPO', ['leastDepth', 'coinsPerDepth']]];
const round = (x) => Number(x.toPrecision(10));
export const shown = (key, v) => (RULE[key]?.[1] === '%' ? round(v * 100) : v), kept = (key, v) => (RULE[key]?.[1] === '%' ? round(v / 100) : v);
export const ruleText = (key, v) => { const unit = RULE[key]?.[1] ?? ''; return `${shown(key, v).toLocaleString('en-US', { maximumFractionDigits: 4 })}${unit === '%' ? '%' : unit ? ` ${v === 1 ? unit.replace(/s$/, '') : unit}` : ''}`; };

const list = (items, link) => items.flatMap((x, i) => [i ? ', ' : '', link(x)]);
const moved = (out, into, team) => [team && [teamLink(team), ': '], out && [playerLink(out), ' out'], out && into && ', ', into && [playerLink(into), ' in']];
/** A waiting change, from its parts (src/overview.mjs). */
export const changeWords = (c) => (c.players ? [teamLink(c.team), c.kind === 'team' ? ' is new: ' : ' becomes: ', list(c.players, playerLink)] : moved(c.out, c.in, c.team));
export const changeText = (c) => (c.players ? `${teamName(c.team)}${c.kind === 'team' ? ' is new' : ' becomes'}: ${c.players.map(playerName).join(', ')}` : `${teamName(c.team)}: ${[c.out && `${playerName(c.out)} out`, c.in && `${playerName(c.in)} in`].filter(Boolean).join(', ')}`);
const SIDE = { buy: 'bought', sell: 'sold', short: 'shorted', cover: 'closed a short on' };
const TAG = { 'players-listed': 'Season', order: 'Order', pledged: 'Investment', joined: 'Joined', 'profile-changed': 'Profile', 'recap-shared': 'Recap', 'match-played': 'Result', 'match-held': 'Match lock', corrected: 'Fix', posted: '#market', 'rule-changed': 'Rule', 'halt-set': 'Pause', 'season-moved': 'Date', 'salary-paid': 'Salary', 'checkpoint-moved': 'Date', 'checkpoint-closed': 'Checkpoint' };
export const tagOf = (type) => TAG[type] ?? (/^account/.test(type) ? 'Account' : /^(swap|roster)/.test(type) ? 'Roster' : /^(player|stock|listings)/.test(type) ? 'Player' : /^team/.test(type) ? 'Team' : 'Season');
/** One event from the log as the server sends it. */
export function say(e) {
  const d = e.data, o = e.out, who = (id) => personLink(id, e.people[id]), by = who(e.by), what = (t) => (t.target === 'team' ? teamLink(t.id) : playerLink(t.id));
  switch (e.type) {
    case 'order': return [by, ` ${SIDE[d.side] ?? d.side} `, what(d), o ? ` · ${coins(o.coins)} coins` : '', o?.fee ? ` · fee ${coins(o.fee)}` : '', o?.forced?.length ? ` · ${plural(o.forced.length, 'short')} closed` : ''];
    case 'pledged': return [by, d.coins ? ' set ' : ' took everything out of ', what(d), d.coins ? ` to ${coins(d.coins / 1e6)} coins` : ''];
    case 'joined': return [by, ' joined'];
    case 'profile-changed': return [by, ` is now called ${d.name}`];
    case 'recap-shared': return [by, d.on ? ' shared a recap' : ' hid a recap'];
    case 'match-played': { const r = d.players.filter((p) => p.result && p.result !== 'quiet'); return [teamLink(d.teams[0]), ` ${d.score ? d.score.join(':') : 'v'} `, teamLink(d.teams[1]), r.length ? ' · ' : ' · all normal', list(r, (p) => [playerLink(p.id), ` ${RESULT[p.result] ?? p.result}`]), o?.income ? ` · ${plural(o.income.people, 'person', 'people')} paid ${coins(o.income.coins)} coins` : '']; }
    case 'match-held': return d.on ? [list(d.teams, teamLink), ` locked until ${when(d.until)}`] : [`Match ${d.id}: `, d.on === false ? 'lock off' : 'back to the schedule'];
    case 'matches-set': return [`${plural(d.count, 'match', 'matches')} scheduled`];
    case 'halt-set': return [d.what === 'trading' ? 'All trading ' : 'All investing ', d.on ? 'paused' : 'open again'];
    case 'account-copied': return ['The investments of ', who(d.id), ' copied to ', who(d.to)];
    case 'account-moved': return [who(d.id), ' opens with another login, ', d.to];
    case 'account-coins': return [who(d.id), d.coins > 0 ? ' was given ' : ' lost ', `${coins(Math.abs(d.coins) / 1e6)} coins`];
    case 'account-frozen': return [who(d.id), d.on ? ' frozen' : ' unfrozen'];
    case 'account-excluded': return [who(d.id), d.on ? ' taken off the leaderboard' : ' back on the leaderboard'];
    case 'stock-frozen': return [playerLink(d.id), d.on ? ' frozen' : ' unfrozen'];
    case 'player-added': return [playerLink(d.id), ' added', d.team ? [' to ', teamLink(d.team)] : ''];
    case 'player-placed': return d.team ? [playerLink(d.id), ' moved to ', teamLink(d.team)] : [playerLink(d.id), ' taken off their team'];
    case 'player-named': return d.name == null ? [playerLink(d.id), ': name from the wiki again'] : [playerLink(d.id), ` named ${d.name} by hand`];
    case 'player-renamed': return [playerLink(d.id), ` is now ${d.name} on the wiki`];
    case 'player-moved': return [playerLink(d.id), ` is ${d.now} on the wiki`];
    case 'player-relabelled': return [playerLink(d.id), ': old name erased'];
    case 'team-changed': case 'team-changed-by-hand': { const s = d.set ?? d; return [teamLink(d.id), ': ', Object.entries(s).filter(([k]) => ['name', 'tag', 'region', 'tier', 'colours'].includes(k)).map(([k, v]) => `${{ tag: 'short name' }[k] ?? k} ${v === null ? 'none' : Array.isArray(v) ? v.join(' ') : v}`).join(', ')]; }
    case 'team-roster-held': return [list(d.teams, teamLink), d.on ? ': line-up kept by hand' : ': line-up from the wiki'];
    case 'team-listed': return [teamLink(d.team.team), ' is new'];
    case 'team-pledges-followed': return ['Team investments moved to the new line-up: ', list(d.teams, teamLink)];
    case 'roster-followed': return [list(d.teams, (t) => teamLink(t.team)), ': line-up from the wiki', d.count > d.teams.length ? ` and ${d.count - d.teams.length} more` : ''];
    case 'roster-change-seen': case 'roster-change-gone': case 'roster-change-approved': { const [kind, team, ...x] = d.key.split('|'); return [changeWords({ kind, team, out: ['swap', 'leave'].includes(kind) ? x[0] : null, in: kind === 'swap' ? x[1] : kind === 'join' ? x[0] : null, players: ['follow', 'team'].includes(kind) ? x : null }), { seen: ' · seen on the wiki', gone: ' · gone from the wiki', approved: ' · let through' }[e.type.slice(14)]]; }
    case 'swap-started': return [moved(d.outId, d.inPlayer?.id, d.teamId), ' · started'];
    case 'swap-sliced': return [`Roster change ${d.id} · one step`, o?.coins ? ` · ${coins(o.coins)} coins traded` : ''];
    case 'swap-cancelled': return [`Roster change ${d.id} stopped`];
    case 'swaps-paused': return ['Roster changes paused'];
    case 'swaps-resumed': return [`Roster changes resumed, ${plural(d.allow.length, 'change')} let through`];
    case 'salary-paid': return [`Week ${d.week}: ${coins(d.coins)} coins for everyone`];
    case 'listings-opened': return ['New players now trading'];
    case 'rule-changed': return [`${RULE[d.key]?.[0] ?? d.key}: ${ruleText(d.key, d.value)}`];
    case 'season-moved': return [`${DATE[d.id] ?? d.id}: ${when(d.at)}`];
    case 'checkpoint-moved': return [`${DATE[d.id] ?? d.id} closes ${when(d.closesAt)}`];
    case 'checkpoint-closed': return [`${DATE[d.id] ?? d.id} closed`];
    case 'corrected': return [`Took back ${d.void.map((x) => `#${x}`).join(', ')}`];
    case 'posted': return [`“${d.text}”`];
    case 'players-listed': return [`${plural(d.count, 'team')} listed`];
    case 'season-started': return ['Season started']; case 'ipo-closed': return ['IPO closed']; case 'trading-opened': return ['Trading opened']; case 'season-ended': return ['Season over']; case 'hour-passed': return ['An hour passed'];
    default: return [e.type];
  }
}
/** What was written down with it. 'why' comes from the market itself. */
export const noteOf = (e) => e.data.note || e.data.why || null;
