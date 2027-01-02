# Companies: match results move players

Approved by the owner on 2027-01-01. Must be live and announced before the IPO closes (2027-01-10 00:00 UTC).

## Why
Prices moved only on opinion, so nothing that happened in a match had consequences. Now a player is a company: results
bring it income from outside the market, or force it to sell shares. People still set every price by buying and selling;
the company is one more buyer or seller.

## Rules
(Changed on 2027-01-02, before any match was played.) Two parts that don't touch each other: the player's own game, from K/D
and ACS against others in the same role, and the team's win on top. Everything is a part of the player's price before the match.

| | Share of games | Team lost | Team won |
|---|---|---|---|
| Popped off | top 10% | price +20%, wallet +20% | +35%, +35% |
| Normal | next 40% | nothing | +15%, +15% |
| Flop | next 25% | price -15% | price stays, wallet +15% |
| Disaster | last 25% | price -30% | price -15%, wallet +15% |

- What a player earns goes to both: paid to holders in cash, and spent on buying back shares until the price is up by that much.
  After a drop the company sells new shares until the price is down by exactly that much.
- A flop and a team win cancel out. Fixed coins were tried and rescued players who had crashed: the lower the price, the more they meant.
- Five numbers, no exceptions: popped off +20%, normal 0, flop -15%, disaster -30%, team win +15%.
- Replaying China's 2026 season without trades: worst -80%, typical +38%, best +2,722%, 28 of 69 players end at a loss.
- No limit on earnings. No limit on how much of their own coins someone puts in one player. One account can still hold at most
  10% of a player's shares.
- Shorts win or lose on price only.
- From a match's scheduled start until its result is in, nobody can trade its teams or their players.

## How
- Every player has their own curve: `scale` (1 at the start) multiplies the floor and divides the depth, so price = scale * (F + R/k).
  A share sale of `d` takes the coins `d` of all shares would fetch out of the pool and multiplies `scale` by `1 - d`. A buyback puts
  coins in and raises `scale` so that everyone's shares stay covered. Nobody's number of shares changes, and every coin stays accounted for.
- Coins companies earn are new (`minted`); coins from share sales leave the market (`minted` goes down).
- The calendar reads match times, and each finished match's page on Liquipedia (`Match:ID_...`) for the player stats, and
  sends them at `/api/matches/<season>.json`. The market turns stats into results (`src/form.mjs`), so the rules live in one place.
- Everything is an event: `matches-set` (what is scheduled, for the lock) and `match-played`.
- Depth is set at the IPO's close from the coins invested: `max(150, invested / 1700)`.

## Left for later
Opening trading between maps; alerts for accounts that keep feeding one account; the season-end page of all trades.
