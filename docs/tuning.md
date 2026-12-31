# Tuning results, 2026-12-31

From `node sim/sim.mjs <users>` and the comparison runs behind it. Simulated people chase news, short, back teams and trade at random. They are only a stand-in for real ones.

## Chosen values

| Setting | Start | Chosen | Why |
|---|---:|---:|---|
| Minimum depth | 300 | 1,500 | Small crowds were far too jumpy |
| Target opening price | 100 | 50 | Same coins, deeper market |
| Liquidation line | 125% | 130% | With the depth limit on shorts, closings are always covered |
| Shorts per player | 20% of shares | 50% of shares, and under 0.1 x depth | 20% left almost nothing to short in small crowds. The depth limit is what keeps losses covered |
| New-account limit | 500 a day | 200 a day | Weakens alts made after the IPO |

## What it looks like

| Users | Median opening price | Top | Typical daily move | Biggest mover of a typical day |
|---:|---:|---:|---:|---:|
| 100 | 11 | 33 | 1.2% | 24% |
| 500 | 18 | 138 | 2.1% | 68% |
| 2,000 | 37 | 488 | 3.5% | 170% |

Coins balanced in every run and none were created.

## Alt accounts

Gain of a main account that owns the maximum in one stock while its alts pump it for a week and nobody else trades. The group as a whole lost coins every time.

| Users | 5 new alts | 20 new alts | 5 alts from before the IPO | 20 alts from before the IPO |
|---:|---:|---:|---:|---:|
| 100 | 5.0% | 32% | 5.8% | 45% |
| 500 | 5.7% | 24% | 9.7% | 37% |
| 2,000 | 2.6% | 11% | 5.0% | 21% |

**Target missed:** the plan asked for under 5% with 5 alts. Rules cannot tell 20 alts from 20 real fans, so large rings have to be caught from the trade log and excluded from the leaderboards. More depth helps, but at 2,000 the market starts to feel flat for small crowds.

Not simulated here: roster swaps.
