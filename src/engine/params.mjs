// Every tunable number and date in one place. Coins here are whole coins; the engine works in millionths (U).
export const params = {
  floor: 10,             // a stock with nothing in it costs this
  startCash: 10_000,
  fee: 0.01,             // of each buy, sell, short and cover; forced closes are free
  leastDepth: 150,
  coinsPerDepth: 1_700,  // the depth is the coins invested in the IPO over this, and at least the one above
  earnStar: 40,          // coins a share a company earns when its player pops off in a match...
  earnWin: 5,            // ...and what each player of a winning team earns on top: half paid to holders, half spent on buying back shares
  sellFlop: 0.20,        // new shares it sells after a flop, as a part of all...
  sellDisaster: 0.50,    // ...and after a disaster
  lowest: 0.01,          // share sales never push the floor of a price below this
  lockHours: 12,         // without a result, a match stops blocking trades after this long
  maxMove: 0.15,         // one buy, short or cover moves a stock at most this much; selling what you own has no limit
  slippage: 0.02,        // how much worse than its quote an order may fill
  maintenance: 1.30,     // a short closes when its locked coins fall below this times the cost to buy back
  shortLimit: 0.50,      // no new shorts past this share of what holders own
  shortDepth: 0.10,      // nor past this times the depth: 1.15 (one order) x e^0.10 (every short bought back) < 1.30, so
                         // collateral always covers a chain of forced closes
  maxShortLegs: 10,      // open shorts one account may have in one player
  minOrder: 1,           // coins per player
  recallLimit: 0.60,     // past this, the newest shorts are closed
  capShares: 0.10,       // of a player's shares, for one account
  alwaysAllowed: 1_000,  // a position this small ignores the cap
  minDiscordAgeDays: 90,
  ipoLockHours: 12,      // pledges can't be lowered this close to the end
  listingHours: 24,
  listingLockHours: 2,
  scoreHours: 72,
  swapSlices: 8,         // a roster swap is spread over this many random moments of listingHours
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
