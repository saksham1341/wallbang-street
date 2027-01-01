// The launch list, checked before anyone can pledge on it.
export const MIN_TEAMS = 40;
/** Ids and names become parts of keys, so no | or :, and nothing absurdly long. */
export const okId = (s) => typeof s === 'string' && s.length > 0 && s.length <= 60 && !/[|:]/.test(s);
/** A team's two logo colours as #RRGGBB, or null: they end up in pages and pictures, so nothing else gets through. */
export const okColours = (c) => (Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'string' && /^#[0-9A-F]{6}$/i.test(x)) ? c.map((x) => x.toUpperCase()) : null);
/** A team's official short name, like FNC, or null. */
export const okTag = (t) => (typeof t === 'string' && /^[\p{L}\p{N}.]{1,5}$/u.test(t) ? t : null);
/** What makes a list of teams unusable, whenever it arrives. */
export function oddities(teams) {
  const out = [], players = new Map(), names = new Set();
  for (const t of teams) {
    if (!okId(t.team) || !Array.isArray(t.players)) { out.push(`A team without a proper name or players: ${JSON.stringify(t).slice(0, 80)}`); continue; }
    if (names.has(t.team)) out.push(`${t.team} is listed twice.`);
    names.add(t.team);
    for (const p of t.players) {
      if (!okId(p?.id) || typeof p.name !== 'string' || !p.name || p.name.length > 60) { out.push(`Odd player in ${t.team}: ${JSON.stringify(p)?.slice(0, 80)}`); continue; }
      if (players.has(p.id)) out.push(`${p.id} is listed twice: ${players.get(p.id)} and ${t.team}.`);
      players.set(p.id, t.team);
    }
  }
  return out;
}
/** The list without qualifier teams that can't be used: their pages are edited by many, and one slip must not stop everyone's updates. */
export function withoutOddQualifiers(teams) {
  const seen = new Set(teams.filter((t) => t.tier !== 'qualifier').flatMap((t) => [`t:${t.team}`, ...t.players.map((p) => p.id)])), out = [];
  for (const t of teams) {
    if (t.tier === 'qualifier') { const ids = [`t:${t.team}`, ...t.players.map((p) => p?.id)]; if (oddities([t]).length || ids.some((id) => seen.has(id))) continue; ids.forEach((id) => seen.add(id)); }
    out.push(t);
  }
  return out;
}
/** { problems, gaps }: problems stop the launch, gaps are only worth knowing. */
export function validateLaunch(teams) {
  const list = Array.isArray(teams) ? teams : [], problems = oddities(list), gaps = [];
  if (list.length < MIN_TEAMS) problems.push(`Only ${list.length} teams, expected about 48.`);
  for (const t of list) if (Array.isArray(t.players) && t.players.length !== 5) gaps.push(`${t.team} has ${t.players.length} players listed.`);
  if (list.length < 48) gaps.push(`${48 - list.length} teams have no roster yet.`);
  return { problems, gaps };
}
