// How a player's match went, from its stats: compared with others in the same role, plus whether the team won.
// A win never drops the price; a popped-off game in a loss counts as good.
// Averages, spreads and cut-offs are from 1,440 player-matches of the 2026 China league; the cut-offs make about 12% of results
// 'star', 17% 'good', 49% 'quiet', 13% 'flop' and 10% 'disaster'.
const ROLES = { duelist: 'jett raze reyna phoenix yoru neon iso waylay', initiator: 'sova breach skye kayo fade gekko tejo', controller: 'brimstone omen viper astra harbor clove miks', sentinel: 'killjoy cypher sage chamber deadlock vyse veto' };
const ROLE = new Map(Object.entries(ROLES).flatMap(([role, agents]) => agents.split(' ').map((a) => [a, role])));
const USUAL = { duelist: { kd: [1.03, 0.30], acs: [215, 41] }, initiator: { kd: [0.97, 0.29], acs: [181, 34] }, controller: { kd: [1.04, 0.32], acs: [197, 38] }, sentinel: { kd: [1.08, 0.34], acs: [201, 41] }, any: { kd: [1.03, 0.31], acs: [199, 40] } };
const STATS = 0.45, WIN = 0.55;
const CUTS = { star: 0.99, good: 0.65, flop: -0.76, disaster: -1.03 };

/** The role someone played most; 'any' if the agents are new or unknown. */
export function roleOf(agents = []) {
  const n = {}; for (const a of agents) { const r = ROLE.get(String(a).toLowerCase().replace(/[^a-z]/g, '')); if (r) n[r] = (n[r] || 0) + 1; }
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'any';
}
/** { kills, deaths, acs, agents, won: true | false | null (drawn) } -> 'star' | 'good' | 'quiet' | 'flop' | 'disaster' */
export function resultOf({ kills, deaths, acs, agents, won }) {
  const u = USUAL[roleOf(agents)], z = (v, [mean, spread]) => (v - mean) / spread;
  const played = STATS * (z(kills / Math.max(1, deaths), u.kd) + z(acs, u.acs)) / 2, f = played + WIN * (won == null ? 0 : won ? 1 : -1);
  if (won === true) return f >= CUTS.star ? 'star' : f >= CUTS.good ? 'good' : 'quiet'; // a win never costs anyone
  if (won === false && played + WIN >= CUTS.star) return 'good'; // would have popped off, had they won
  return f >= CUTS.star ? 'star' : f >= CUTS.good ? 'good' : f <= CUTS.disaster ? 'disaster' : f <= CUTS.flop ? 'flop' : 'quiet';
}
/** What it takes, by role: { duelist: { star: [K/D, ACS], ... } }. Wins for star and good, losses for flop and disaster. Rounded so that reaching both numbers is always enough. */
export const marks = () => Object.fromEntries(Object.keys(ROLES).map((role) => [role, Object.fromEntries(Object.entries(CUTS).map(([result, cut]) => {
  const up = cut > 0, z = (cut - (up ? WIN : -WIN)) / STATS, at = ([mean, spread], unit) => (up ? Math.ceil : Math.floor)((mean + z * spread) * unit + (up ? -1e-9 : 1e-9)) / unit;
  return [result, [at(USUAL[role].kd, 100), at(USUAL[role].acs, 1)]];
}))]));
