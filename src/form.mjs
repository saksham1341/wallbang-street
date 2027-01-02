// How a player played in a match, from their K/D and ACS against others in the same role. Whether the team won is paid apart from this
// (engine/company.mjs) and plays no part here.
// Averages are from all leagues and events of 2026 (15,900 player-maps), spreads from the 1,440 player-matches of its China league.
// The cut-offs sit at percentiles of those: the top 10% are 'star', the next 40% 'quiet', the next 40% 'flop', the last 10% 'disaster'.
const ROLES = { duelist: 'jett raze reyna phoenix yoru neon iso waylay', initiator: 'sova breach skye kayo fade gekko tejo', controller: 'brimstone omen viper astra harbor clove miks', sentinel: 'killjoy cypher sage chamber deadlock vyse veto' };
const ROLE = new Map(Object.entries(ROLES).flatMap(([role, agents]) => agents.split(' ').map((a) => [a, role])));
const USUAL = { duelist: { kd: [1.04, 0.30], acs: [214, 41] }, initiator: { kd: [0.98, 0.29], acs: [185, 34] }, controller: { kd: [1.02, 0.33], acs: [190, 39] }, sentinel: { kd: [1.07, 0.33], acs: [201, 41] }, any: { kd: [1.03, 0.31], acs: [198, 40] } };
const CUTS = { star: 1.18, flop: -0.05, disaster: -1.14 }; // in spreads from the average, K/D and ACS counting the same

/** The role someone played most; 'any' if the agents are new or unknown. */
export function roleOf(agents = []) {
  const n = {}; for (const a of agents) { const r = ROLE.get(String(a).toLowerCase().replace(/[^a-z]/g, '')); if (r) n[r] = (n[r] || 0) + 1; }
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'any';
}
/** { kills, deaths, acs, agents } -> 'star' | 'quiet' | 'flop' | 'disaster' */
export function resultOf({ kills, deaths, acs, agents }) {
  const u = USUAL[roleOf(agents)], z = (v, [mean, spread]) => (v - mean) / spread, played = (z(kills / Math.max(1, deaths), u.kd) + z(acs, u.acs)) / 2;
  return played >= CUTS.star ? 'star' : played <= CUTS.disaster ? 'disaster' : played <= CUTS.flop ? 'flop' : 'quiet';
}
/** What it takes, by role: { duelist: { star: [K/D, ACS], ... } }. Rounded so that reaching both numbers is always enough. */
export const marks = () => Object.fromEntries(Object.keys(ROLES).map((role) => [role, Object.fromEntries(Object.entries(CUTS).map(([result, z]) => {
  const up = z > 0, at = ([mean, spread], unit) => (up ? Math.ceil : Math.floor)((mean + z * spread) * unit + (up ? -1e-9 : 1e-9)) / unit;
  return [result, [at(USUAL[role].kd, 100), at(USUAL[role].acs, 1)]];
}))]));
/** Both teams count with five: who has no numbers from this match (a name the source spells differently, or no numbers at all) is taken to have had a normal game. */
export function fillTeams(m, teams, score, players) {
  if (!score || score[0] === score[1] || !score.every(Number.isFinite)) return players; // nobody won it
  const has = new Set(players.map((p) => p.id)), best = score[0] > score[1] ? 0 : 1;
  return [...players, ...teams.flatMap((t, i) => { const won = i === best; return (m.teams.get(t)?.members ?? []).filter((id) => !has.has(id)).slice(0, Math.max(0, 5 - players.filter((p) => p.won === won).length)).map((id) => ({ id, result: null, kills: null, deaths: null, acs: null, won })); })];
}
