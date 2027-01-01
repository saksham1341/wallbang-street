// How a player played in a match, from their K/D and ACS against others in the same role. Whether the team won is paid apart from this
// (engine/company.mjs); it only matters here in that a bad game costs nothing unless the team lost.
// Averages and spreads are from 1,440 player-matches of the 2026 China league, where the cut-offs make about 14% of them 'star',
// 13% 'flop' and 10% 'disaster'.
const ROLES = { duelist: 'jett raze reyna phoenix yoru neon iso waylay', initiator: 'sova breach skye kayo fade gekko tejo', controller: 'brimstone omen viper astra harbor clove miks', sentinel: 'killjoy cypher sage chamber deadlock vyse veto' };
const ROLE = new Map(Object.entries(ROLES).flatMap(([role, agents]) => agents.split(' ').map((a) => [a, role])));
const USUAL = { duelist: { kd: [1.03, 0.30], acs: [215, 41] }, initiator: { kd: [0.97, 0.29], acs: [181, 34] }, controller: { kd: [1.04, 0.32], acs: [197, 38] }, sentinel: { kd: [1.08, 0.34], acs: [201, 41] }, any: { kd: [1.03, 0.31], acs: [199, 40] } };
const CUTS = { star: 0.98, flop: -0.46, disaster: -1.06 }; // in spreads from the average, K/D and ACS counting the same

/** The role someone played most; 'any' if the agents are new or unknown. */
export function roleOf(agents = []) {
  const n = {}; for (const a of agents) { const r = ROLE.get(String(a).toLowerCase().replace(/[^a-z]/g, '')); if (r) n[r] = (n[r] || 0) + 1; }
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'any';
}
/** { kills, deaths, acs, agents, won: true | false | null (drawn) } -> 'star' | 'quiet' | 'flop' | 'disaster' */
export function resultOf({ kills, deaths, acs, agents, won }) {
  const u = USUAL[roleOf(agents)], z = (v, [mean, spread]) => (v - mean) / spread, played = (z(kills / Math.max(1, deaths), u.kd) + z(acs, u.acs)) / 2;
  if (played >= CUTS.star) return 'star';
  return won !== false ? 'quiet' : played <= CUTS.disaster ? 'disaster' : played <= CUTS.flop ? 'flop' : 'quiet';
}
/** What it takes, by role: { duelist: { star: [K/D, ACS], ... } }. Rounded so that reaching both numbers is always enough. */
export const marks = () => Object.fromEntries(Object.keys(ROLES).map((role) => [role, Object.fromEntries(Object.entries(CUTS).map(([result, z]) => {
  const up = z > 0, at = ([mean, spread], unit) => (up ? Math.ceil : Math.floor)((mean + z * spread) * unit + (up ? -1e-9 : 1e-9)) / unit;
  return [result, [at(USUAL[role].kd, 100), at(USUAL[role].acs, 1)]];
}))]));
/** Everyone in the winning team shares in the win, also who has no numbers from this match. */
export function withWinners(m, teams, score, players) {
  const won = !score || !(score[0] !== score[1] && score.every(Number.isFinite)) ? null : teams[score[0] > score[1] ? 0 : 1], has = new Set(players.map((p) => p.id));
  return [...players, ...(m.teams.get(won)?.members ?? []).filter((id) => !has.has(id)).map((id) => ({ id, result: 'quiet', kills: null, deaths: null, acs: null, won: true }))];
}
