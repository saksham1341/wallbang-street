# Companies: match results move players

Approved by the owner on 2027-01-01. Must be live and announced before the IPO closes (2027-01-10 00:00 UTC).

## Why
Prices moved only on opinion, so nothing that happened in a match had consequences. Now the market and the winnings are two
separate things: a match moves price between the players in it, and pays people who were right about them.

## Rules
(Rewritten on 2027-01-02, before any match was played.)

**The pot, which moves prices.** All ten players put 40% of their price into one pot. 35% of it goes to the winning team, split
equally. The other 65% goes by how each of the ten played, with weights 7 for popping off, 4 for a normal game, 2 for a flop and 0 for
a disaster, so a level nobody reached leaves more for the others. Levels are K/D and ACS against others in the same role: the top
10% of games are a pop-off, the next 40% normal, the next 40% a flop, the last 10% a disaster.

With different prices, each player takes from those with a smaller share and pays those with a bigger one, always out of the payer's own
price: `net_i = sum over j of pot x (share_i - share_j) x (price of the one with the smaller share)`. With equal prices that is exactly
the pot. The ten prices always add up to what they were, nobody loses more than 40%, and beating a dearer team pays more. No limit on
jumps. It runs on prices and not on the coins behind players, because a coin or two in a player nobody backs would otherwise be worth
hundreds after one win. Everyone starts at 10, so nobody is ever empty.

The four numbers and the pot's size come from the fun score in `docs/tuning.md`. To be run again on all of 2026 before trading opens;
once a match has been played they can't change in the code, because the log is replayed with them.

**Winnings, which fill wallets.** New coins, as a part of what someone put in:

| | Team won | Team lost |
|---|---|---|
| Popped off | Holders +10% | Holders +6% |
| Normal | Holders +4% | Shorts +2% |
| Flop | Holders +2% | Shorts +4% |
| Disaster | Shorts +6% | Shorts +10% |

The other side gets and pays nothing.

- Everyone gets 500 coins a week while trading is open. Scores and ranks leave them out: they count as coins put in.
- A short closes when its stake is gone. What a jump takes past that, the game covers.
- Someone without numbers had a normal game. A walkover pays nobody and moves nothing.
- No limit on how much of their own coins someone puts in one player. One account can still hold at most 10% of a player's shares.
- From a match's scheduled start until its result is in, nobody can trade its teams or their players.

## How
- Every player has their own curve: `scale` (1 at the start) multiplies the floor and divides the depth, so price = scale * (F + R/k).
  A match changes `scale` and nothing else about it, and the pool gets what it then takes to pay for the same shares, or gives back what
  is too much. That comes from and goes to the reserve; only if it runs out does the game make coins. Nobody's number of shares changes.
- Winnings and the weekly coins are new (`minted`).
- The calendar reads match times, and each finished match's page on Liquipedia (`Match:ID_...`) for the player stats, and
  sends them at `/api/matches/<season>.json`. The market turns stats into results (`src/form.mjs`), so the rules live in one place.
- Everything is an event: `matches-set` (what is scheduled, for the lock) and `match-played`.
- Depth is set at the IPO's close from the coins invested: `max(150, invested / 1700)`.

## Left for later
Opening trading between maps; alerts for accounts that keep feeding one account; the season-end page of all trades.
