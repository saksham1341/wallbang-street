// The orders the player and team lists can be in, by phase.
const LABELS = { invested: 'Most invested', least: 'Least invested', backed: 'Most held', fewest: 'Fewest holders', up: 'Up today', down: 'Down today', rise: 'Up since opening', drop: 'Down since opening', high: 'Highest price', low: 'Lowest price', hated: 'Most shorted', name: 'A to Z' };
const IPO = { backed: 'Most investors', fewest: 'Least investors' };
const LISTS = {
  soon: { players: ['name'], teams: ['name'] },
  ipo: { players: ['invested', 'least', 'backed', 'fewest', 'name'], teams: ['name', 'invested', 'least', 'backed', 'fewest'] },
  closed: { players: ['high', 'low', 'backed', 'name'], teams: ['invested', 'backed', 'name'] },
  live: { players: ['backed', 'fewest', 'up', 'down', 'rise', 'drop', 'high', 'low', 'hated', 'name'], teams: ['backed', 'fewest', 'invested', 'up', 'down', 'high', 'low', 'hated', 'name'] },
  ended: { players: ['high', 'low', 'rise', 'drop', 'backed', 'hated', 'name'], teams: ['high', 'low', 'invested', 'backed', 'hated', 'name'] },
};
/** [[key, label]] to choose from; the first is the one to begin with. */
export const sortsFor = (phase, kind) => LISTS[phase][kind].map((k) => [k, (phase === 'ipo' && IPO[k]) || LABELS[k]]);
/** Compares two players or two teams. stock(id): a team's player. */
export function sorter(phase, kind, sort, stock = () => null) {
  const team = kind === 'teams', list = LISTS[phase][kind], sum = (t, f) => t.players.reduce((n, id) => n + (f(stock(id) || {}) || 0), 0);
  const price = (x) => (team ? x.level : x.price), since = (x) => (x.price && x.openPrice ? x.price / x.openPrice : null);
  const invested = (x) => (phase === 'ipo' ? x.pledged : team ? sum(x, (s) => s.price) : x.price), shorts = (x) => (team ? sum(x, (s) => s.shorted) / (x.players.length || 1) : x.shorted);
  const [value, up] = { invested: [invested, -1], least: [invested, 1], backed: [(x) => x.holders, -1], fewest: [(x) => x.holders, 1], up: [(x) => x.change24h, -1], down: [(x) => x.change24h, 1], rise: [since, -1], drop: [since, 1], high: [price, -1], low: [price, 1], hated: [shorts, -1], name: [() => 0, 1] }[list.includes(sort) ? sort : list[0]];
  return (a, b) => { const x = value(a), y = value(b); return (x == null) - (y == null) || (x != null && (x - y) * up) || a.name.localeCompare(b.name); };
}
/** The orders that start with the least leave out those with nothing until asked: { none(x), word }, or null for other orders. */
export const emptyOnes = (phase, sort) => (sort === 'least' ? { none: (x) => !x.pledged, word: 'invested' } : sort === 'fewest' ? { none: (x) => !x.holders, word: phase === 'ipo' ? 'investors' : 'holders' } : null);
