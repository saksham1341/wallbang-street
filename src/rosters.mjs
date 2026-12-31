// The launch list, checked before anyone can pledge on it.
export const MIN_TEAMS = 40;
/** { problems, gaps }: problems stop the launch, gaps are only worth knowing. */
export function validateLaunch(teams) {
  const problems = [], gaps = [], seen = new Map();
  if (!Array.isArray(teams) || teams.length < MIN_TEAMS) problems.push(`Only ${teams?.length ?? 0} teams, expected about 48.`);
  for (const t of Array.isArray(teams) ? teams : []) {
    if (typeof t.team !== 'string' || !t.team || !Array.isArray(t.players)) { problems.push(`A team without a name or players: ${JSON.stringify(t).slice(0, 80)}`); continue; }
    if (t.players.length !== 5) gaps.push(`${t.team} has ${t.players.length} players listed.`);
    for (const p of t.players) {
      if (typeof p.id !== 'string' || !p.id || /[|:]/.test(p.id) || typeof p.name !== 'string' || !p.name) problems.push(`Odd player in ${t.team}: ${JSON.stringify(p)}`);
      if (seen.has(p.id)) problems.push(`${p.id} is listed twice: ${seen.get(p.id)} and ${t.team}.`);
      seen.set(p.id, t.team);
    }
  }
  if (Array.isArray(teams) && teams.length < 48) gaps.push(`${48 - teams.length} teams have no roster yet.`);
  return { problems, gaps };
}
