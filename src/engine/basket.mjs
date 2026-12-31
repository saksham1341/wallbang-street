// A team's index: its players' average percentage change. Team orders themselves are in trade.mjs (tradeTeam).
import { price } from './curve.mjs';
import { edit } from './state.mjs';

const priceOf = (m, id) => price(m.stocks.get(id).R, m.k, m.params.floor);

export function indexLevel(m, teamId) {
  const t = m.teams.get(teamId);
  if (!t.basePrices || !t.members.length) return t.level;
  return (t.level * t.members.reduce((sum, id, i) => sum + priceOf(m, id) / t.basePrices[i], 0)) / t.members.length;
}

/** Change a team's players without moving its index. */
export function rebase(m, teamId, members) {
  const level = indexLevel(m, teamId), t = edit(m, 'teams', teamId);
  Object.assign(t, { level, members: [...members], basePrices: members.map((id) => priceOf(m, id)) });
}
