# Companies: match results move players

Approved by the owner on 2027-01-01. Must be live and announced before the IPO closes (2027-01-10 00:00 UTC).

## Why
Prices moved only on opinion, so nothing that happened in a match had consequences. Now the market and the winnings are two
separate things: a match moves coins between the players in it, and pays people who were right about them.

## Rules
(Rewritten on 2027-01-02, before any match was played.)

**The pot, which moves prices.** All ten players put 30% of the coins behind them into one pot. 30% of it goes to the winning team,
split equally. The other 70% goes by how each of the ten played, with weights 6 for popping off, 4 for a normal game, 2 for a flop and
0 for a disaster, so a level nobody reached leaves more for the others. Levels are K/D and ACS against others in the same role: the top
10% of games are a pop-off, the next 40% normal, the next 40% a flop, the last 10% a disaster.

With different coins behind the players, each takes from those with a smaller share and pays those with a bigger one, always out of the
payer's own coins: `net_i = sum over j of pot x (share_i - share_j) x (coins of the one with the smaller share)`. With equal coins that is
exactly the pot. It always adds up to zero, nobody loses more than 30%, and beating a bigger team pays more. No limit on jumps.

**Winnings, which fill wallets.** New coins, as a part of what someone put in:

| | Team won | Team lost |
|---|---|---|
| Popped off | Holders +10% | Holders +6% |
| Normal | Holders +4% | Shorts +2% |
| Flop | Holders +2% | Shorts +4% |
| Disaster | Shorts +6% | Shorts +10% |

The other side gets and pays nothing.

- Every player puts 500 coins into themselves when they list, before anyone else, so nobody is ever empty. Those coins can be lost in
  matches like any others and are not topped up.
- Everyone gets 500 coins a week while trading is open. Scores and ranks leave them out: they count as coins put in.
- A short closes when its stake is gone. What a jump takes past that, the game covers.
- Someone without numbers had a normal game. A walkover pays nobody and moves nothing.
- No limit on how much of their own coins someone puts in one player. One account can still hold at most 10% of a player's shares.
- From a match's scheduled start until its result is in, nobody can trade its teams or their players.

## How
- Every player has their own curve: `scale` (1 at the start) multiplies the floor and divides the depth, so price = scale * (F + R/k).
  Coins won or lost change `scale` too, so that the pool can always pay for the same number of shares. Nobody's number of shares changes.
- Winnings, the weekly coins and the players' own coins are new (`minted`). The pot makes none.
- The calendar reads match times, and each finished match's page on Liquipedia (`Match:ID_...`) for the player stats, and
  sends them at `/api/matches/<season>.json`. The market turns stats into results (`src/form.mjs`), so the rules live in one place.
- Everything is an event: `matches-set` (what is scheduled, for the lock) and `match-played`.
- Depth is set at the IPO's close from the coins invested: `max(150, invested / 1700)`.

## Left for later
Opening trading between maps; alerts for accounts that keep feeding one account; the season-end page of all trades.
