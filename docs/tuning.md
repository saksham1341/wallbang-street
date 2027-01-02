# Tuning results

## Match pot, 2027-01-02: the fun score

Nine parts of a season, each scored from 0 to 1 and multiplied (a weighted geometric mean, times 100), so a zero in one can't hide behind the rest:

`fun = 100 x (thrill^2 x clarity^2 x upsets^1.5 x heartbreak^1.5 x race^1.5 x skill x shorts x fair x alive)^(1/12.5)`

| Part | Full marks when |
|---|---|
| Thrill | the typical move in a match is 20 to 35% |
| Clarity | the four levels are 12 points apart, a win is worth 20 points, and under 10% of winners fall |
| Upsets | the typical winner from the cheaper team gains 25%, the best tenth 80% |
| Heartbreak | the typical person is 30 to 50% down from their best at some point, and 15 to 35% of players drop 20% in a match |
| Race | the lead changes 5 times, 3 of the top 10 were outside it at half-time, latecomers break even |
| Skill | buying good players cheaply earns 1.3 to 2.5 times what random buying does |
| Shorts | the typical short loses under 2%, the best tenth make 35% |
| Fair | no recipe (holding and shorting the same player, all favourites, all underdogs) makes more than 0.9 of the typical result |
| Alive | under 10% of players lose 90% of their price, and the dearest grows under 100 times |

What counts as fun is a judgement. About 4,000 simulated seasons on China's 2026 results, with invented traders:

| Pot | Winners' part | Weights | Fun |
|---:|---:|---|---:|
| 40% | 30% | 6 / 4 / 2 / 0 | 95.0 |
| 43% | 34% | 6.9 / 4 / 2.5 / 1.1 | 96.7 |
| **40%** | **35%** | **7 / 4 / 2 / 0** | **96.4** |

The pot matters most: under 35% it gets dull, and at 50% backing every underdog beats playing normally. 27 to 42% for the winners and 5 to 12 for
a pop-off are all close to the best. Leaving out any one part barely moves the peak, except "fair": without it the pot goes to 50%.

## Before matches moved prices, 2026-12-31

The rules of now: `superpowers/specs/2027-01-01-company-game-design.md`.

From `node sim/sim.mjs <users>` and the comparison runs behind it. Simulated people chase news, short, back teams and trade at random. They are only a stand-in for real ones.

## Chosen values

| Setting | Start | Chosen | Why |
|---|---:|---:|---|
| Minimum depth | 300 | 1,500 | Small crowds were far too jumpy |
| Target opening price | 100 | 50 | Same coins, deeper market |
| Liquidation line | 125% | 130% | With the depth limit on shorts, closings are always covered |
| Shorts per player | 20% of shares | 50% of shares, and under 0.1 x depth | 20% left almost nothing to short in small crowds. The depth limit is what keeps losses covered |
| New-account limit | 500 a day | none | Turned real newcomers away and barely slowed alts: at 500 users, 5 alts gave their main 9.8% without it and 6.4% with 200 a day |

## What it looks like

| Users | Median opening price | Top | Typical daily move | Biggest mover of a typical day |
|---:|---:|---:|---:|---:|
| 100 | 11 | 33 | 1.0% | 19% |
| 500 | 18 | 138 | 1.7% | 68% |
| 2,000 | 37 | 488 | 2.8% | 134% |

Coins balanced in every run and none were created.

## Alt accounts

Gain of a main account that owns the maximum in one stock while its alts pump it for a week and nobody else trades. The group as a whole lost coins every time.

The columns for new alts were measured with a limit of 200 coins a day per player, since removed; without it they are close to the columns for alts from before the IPO.

| Users | 5 new alts | 20 new alts | 5 alts from before the IPO | 20 alts from before the IPO |
|---:|---:|---:|---:|---:|
| 100 | 5.0% | 32% | 5.8% | 45% |
| 500 | 5.7% | 24% | 9.7% | 37% |
| 2,000 | 2.6% | 11% | 5.0% | 21% |

**Target missed:** the plan asked for under 5% with 5 alts. Rules cannot tell 20 alts from 20 real fans, so large rings have to be caught from the trade log and excluded from the leaderboards. More depth helps, but at 2,000 the market starts to feel flat for small crowds.

## Trading ahead of a roster swap

Someone bets against the leaving player and buys the arriving one just before the index starts moving, at the largest sizes the limits allow, and closes afterwards.

| Users | Share of all users backing the team | Their gain | Loss to each team holder |
|---:|---:|---:|---:|
| 100 | 3% | 0.6% | 0.2% |
| 100 | 30% | 9.8% | 0.8% |
| 500 | 3% | 7.6% | 0.4% |
| 500 | 10% | 18% | 0.5% |
| 500 | 30% | 41% | 0.6% |
| 2,000 | 30% | 46% | 0.2% |

Holders barely notice. The gain is large for popular teams, and open to everyone: roster news is public hours before the swap starts. In the simulation one person has the news to themselves; real gains will be shared by everyone who reacts.

## Load

Local test, 200 people connected and 50 orders a second for 20 seconds: half answered within 30 ms, 99% within 210 ms. Each trade writes about 6 rows, so Cloudflare's free 100,000 rows a day allow roughly 16,000 trades a day.
