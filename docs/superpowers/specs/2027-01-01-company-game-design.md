# Companies: match results move players

Approved by the owner on 2027-01-01. Must be live and announced before the IPO closes (2027-01-10 00:00 UTC).

## Why
Prices moved only on opinion, so nothing that happened in a match had consequences. Now a player is a company: results
bring it income from outside the market, or force it to sell shares. People still set every price by buying and selling;
the company is one more buyer or seller.

## Rules
Each match gives each player who played one result. It compares the player with others in the same role (K/D and ACS, 45%) and
adds whether their team won (55%).

| Result | Share of results | The company |
|---|---|---|
| Popped off | 12% | earns 40 coins a share |
| Good | 15% | earns 5 coins a share |
| Quiet | 50% | nothing |
| Flop | 13% | sells 20% new shares |
| Disaster | 10% | sells 50% new shares |

- Half of what a company earns is paid to holders in cash; the other half buys back shares until the price is up by that much.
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
