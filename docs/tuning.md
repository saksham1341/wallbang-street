# Tuning results, 2026-12-31

From before matches moved prices. The rules of now: `superpowers/specs/2027-01-01-company-game-design.md`.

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
