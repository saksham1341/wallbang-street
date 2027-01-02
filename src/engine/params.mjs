// Every tunable number and date in one place. Coins here are whole coins; the engine works in millionths (U).
export const params = {
  floor: 10,             // a stock with nothing in it costs this
  startCash: 10_000,
  fee: 0.01,             // of each buy, sell, short and cover; forced closes are free
  leastDepth: 150,
  coinsPerDepth: 1_700,  // the depth is the coins invested in the IPO over this, and at least the one above
  ownCoins: 500,         // what every player puts into themselves before anyone else; nobody can take it out
  salary: 500,           // coins for everyone, every week that trading is open
  // a match. Every player puts `pot` of the coins behind them in, and it is all paid back out: `potWin` of it to the winning team, the
  // rest by how each of them played, in these weights
  pot: 0.30,
  potWin: 0.30,
  weightStar: 6, weightQuiet: 4, weightFlop: 2, weightDisaster: 0,
  // new coins for people's wallets, in parts of what they put in: above 0 for holders, below 0 for shorts. Team won, team lost
  payStarWon: 0.10, payStarLost: 0.06,
  payQuietWon: 0.04, payQuietLost: -0.02,
  payFlopWon: 0.02, payFlopLost: -0.04,
  payDisasterWon: -0.06, payDisasterLost: -0.10,
  lowest: 0.01,          // bad matches never push the floor of a price below this
  lockHours: 12,         // without a result, a match stops blocking trades after this long
  maxMove: 0.15,         // one buy, short or cover moves a stock at most this much; selling what you own has no limit
  slippage: 0.02,        // how much worse than its quote an order may fill
  maintenance: 1,        // a short closes when its locked coins fall below this times the cost to buy back: when its stake is gone
  shortLimit: 0.50,      // no new shorts past this share of what holders own
  shortDepth: 0.10,      // nor past this times the depth, which bounds what the game pays when a price jumps past a short's stake
  maxShortLegs: 10,      // open shorts one account may have in one player
  minOrder: 1,           // coins per player
  recallLimit: 1,        // of what holders own: past this the borrowed shares no longer exist, and the newest shorts are closed
  capShares: 0.10,       // of a player's shares, for one account
  alwaysAllowed: 1_000,  // a position this small ignores the cap
  minDiscordAgeDays: 90,
  ipoLockHours: 12,      // pledges can't be lowered this close to the end
  listingHours: 24,
  listingLockHours: 2,
  scoreHours: 72,
  swapHoldHours: 6,      // how long a roster change must last before it counts
  swapMaxTeams: 6,       // more VCT teams than this changing at once pauses swaps
  swapMaxQualifiers: 40, // the same for qualifier teams, new ones included: a round of qualifiers brings many
};

const at = (s) => Date.parse(`${s}:00Z`);
export const season = { // configureSeason() replaces dates for rehearsals
  id: 2027,
  ipoStart: at('2026-12-31T12:00'), ipoEnd: at('2027-01-10T00:00'), open: at('2027-01-10T12:00'),
  checkpoints: [ // three days after the last match, so that what it paid is in the average
    { id: 'kickoff', name: 'Kickoff', closesAt: at('2027-02-13T00:00') },
    { id: 'seoul', name: 'Masters Seoul', closesAt: at('2027-03-12T00:00') },
    { id: 'cup1', name: 'Cup 1', closesAt: at('2027-05-28T00:00') },
    { id: 'valencia', name: 'Masters València', closesAt: at('2027-06-25T00:00') },
    { id: 'cup2', name: 'Cup 2', closesAt: at('2027-09-03T00:00') },
    { id: 'champions', name: 'Champions', closesAt: at('2027-10-15T00:00') },
  ],
};

/** 'ipoStart', 'ipoEnd' or 'open', as the owner may have moved it (owner.mjs). */
export const dateOf = (m, id) => m.closes[id] ?? season[id];

/** Replace dates (a rehearsal runs the whole season in minutes). Dates are ms. */
export function configureSeason(over) { Object.assign(season, over); }
