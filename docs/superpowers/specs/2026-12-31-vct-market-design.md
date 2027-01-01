# VCT Market: design

Status: approved by owner with two changes (free plan first, automatic roster swaps), 2026-12-31. "Market" is a working name.

Items marked **(call)** were chosen by Claude, not by the owner. Numbers marked **(tune)** are starting values to be set by simulation before launch.

## Intent

A play-money stock market for VCT, because it is fun. Pro players are the stocks. Teams are indices. People buy who they believe in and short who they don't. Match results are news: they move prices only when people trade on them.

The first audience is people who already play VFL (Valorant Fantasy League). The reference is the fan-run One Piece Stock Market.

## Goals

- Season-long competition with checkpoints and leaderboards.
- Prices move only because of buys and sells. Performance never enters the price.
- Every order fills instantly, with no matching counterparty needed.
- Zero-sum: trading only moves coins between accounts, minus fees.
- Cheating is low-profit and visible.
- Public before the first 2027 Kickoff match on January 11.

## Non-goals

- Real money, prizes, cash-in or cash-out.
- User-to-user orders or an order book.
- Match stats, player ratings or dividends.
- A living market that never resets.

## Anti-goals

- A price that moves when nobody traded.
- A pool that cannot pay its holders.
- An advantage for being first in the IPO queue.

## Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| Cash pool with a fixed price curve | Instant and zero-sum; depth needs tuning | **Picked by owner** |
| Performance value x hype | Hard to manipulate, but prices move without trades | Rejected by owner: "betting, not trading" |
| Order book between users | Most realistic; dead with a small crowd | Rejected by owner for now |
| Depth based on live holder count | Popularity lowers price; pool can fall short | Rejected; depth locks at the IPO |

## Season

One season is one VCT year. Cash, positions, prices and depth reset with each new IPO. Profiles, final ranks and price history stay forever.

| Phase | 2027 dates |
|---|---|
| IPO pledging | January 7 00:00 UTC to January 10 00:00 UTC |
| Trading opens | January 10, 12:00 UTC **(call)** |
| Checkpoints end with | Kickoff, Masters Seoul, Cup 1, Masters València, Cup 2, Champions |
| Season ends | After the Champions final, scheduled October 10 |

Regional events end on different days. A checkpoint closes automatically, at 00:00 UTC two days after its last scheduled match day **(call)**. An admin can move a close if the schedule changes.

Trading runs around the clock, including during matches. Reacting fast to a match is part of the game.

## Stocks and prices

Each player stock has a pool of coins `R`. Depth `k` and floor `F` are the same for every stock and locked for the season.

    price p = F + R / k

- **Buy with cash C (after fee):** new price `q = p + C/k`; shares received `k * ln(q/p)`; `R` rises by `C`.
- **Sell n shares:** new price `q = p * e^(-n/k)`; coins paid `k * (p - q)`; `R` falls by that amount.
- Quotes include the order's own price impact. Buying and immediately selling returns the same coins, minus fees.
- An order carries the quoted result and fails if the price has moved more than 2% against the user since the quote **(call)**.
- Round every result against the user, in integer micro-coins, so a pool can never go negative.
- `F` = 10 **(tune)**. Fee = 1% of each buy, sell, short and cover **(tune)**. Forced closes pay no fee.
- One order can move a stock by at most 15% **(tune)**. Bigger orders must be split.

## IPO

1. Each account starts with 10,000 coins.
2. During the IPO, users pledge coins to players or teams. Pledges can be added until it closes, but not reduced or moved in the final 12 hours, so nobody can inflate a total and pull out at the end **(call)**. A team pledge splits equally across its five players.
3. A user can pledge at most 25% of starting cash to one player, counting team pledges **(call)**. Running totals are public.
4. At close, depth is set once: `k = max(total pledged / (40 * number of stocks), 1500)` **(tuned)**. This targets an average opening price of 50. The minimum keeps a small launch from being wildly jumpy; with few users, opening prices are lower instead.
5. Each stock opens at `F + pledges / k`. Every pledger pays that same price and receives `pledge / price` shares. No fee.

Because everyone pays the closing price, a stock cannot fall all the way back to `F`: even if every holder sells, it loses at most about 63% from its opening price.

**Later listings (call).** A replacement player, or every player of a team that newly qualifies for a Cup, Masters or Champions, gets a 24-hour IPO under the same rules, using the season's locked depth. Teams that qualify together list together. No extra coins are given out: users pledge from their cash. The 25% pledge cap then uses current account value, and pledges cannot be reduced in the final 2 hours.

 Accounts that join mid-season get the same 10,000 coins and trade at current prices.

## Shorting

Available for players and teams once trading opens. Not available during the IPO.

- **Open:** the system borrows shares from existing holders in aggregate and sells them into the pool at the normal curve. Lenders do not have to do anything and can always sell.
- **Collateral:** sale proceeds are locked, plus an equal amount of the user's cash.
- **Cover:** buy the shares back at the normal curve from the locked coins. Whatever remains goes to the user.
- **Liquidation:** if locked coins fall below 130% of the cost to buy back, the position closes automatically **(tuned)**. Users see their liquidation price before confirming.
- **Limit:** new shorts are blocked when borrowed shares reach 50% of shares held by longs, or a tenth of the market's depth. The second limit guarantees that a chain of forced closes is always covered by collateral. One account can have 10 open shorts per player, and the smallest order is 1 coin per player. If holders sell and it passes 60%, the newest shorts are closed until it is back within 60% **(tuned)**. This guarantees enough shares always exist to repay lenders.
- **Squeezes are intended.** A forced buy-back pushes the price up and can trigger more. Liquidations run one at a time, inside the order that caused them.
- **Losses beyond collateral** are paid by the fee reserve. If the reserve is empty, the system covers it, logs it publicly, and it counts as the only case where coins are created.

A user cannot hold a direct long and a direct short in the same player. Being long a team and short one of its players is allowed.

## Team indices

A team index is an equal-cash basket of the team's current five.

- **Buying** splits the cash into five equal buys on the players' own curves. **Shorting** opens five equal shorts. All five legs succeed or none do.
- The position is stored as the user's own five legs, grouped under the team. There is no separate team price curve, so team trades move the players' prices and nothing else.
- **Selling** a fraction sells that fraction of every leg.
- Short legs carry their own collateral and can be liquidated one at a time.
- **Index chart:** starts at 100 and follows the average percentage change of the five prices. The level carries over unchanged when the roster changes.
- **Fewer than five confirmed players:** the index uses those it has.

**Roster change.** Swaps are automatic, with no admin confirmation (owner's decision). These checks guard against bad wiki edits **(call)**:

- A change must stay the same for 6 hours before a swap starts **(tune)**.
- If the source reverts during a swap, the remaining slices are cancelled. Completed slices stand. What they moved goes back as a change of its own in the other direction, with the same 6 hours and slices (owner's decision, 2027-01-01).
- A missing team, an empty roster, or a failed or malformed response is ignored, and the last good roster stays.
- If more than 6 teams change within one day, swaps pause and the owner is alerted **(tune)**.
- Admins can cancel a swap or enter one by hand.

The index follows every change (owner's decision, 2027-01-01; before, only one-for-one swaps). Squads can have more or fewer than five players. Someone who joins without anyone leaving gets an equal part of what the index holds in each player. What the index holds in someone who leaves without a replacement is spread evenly over the players who stay. Both run in random slices over a day, like a swap:

- A departing player stays in the index until the change is done, so an index never holds idle cash.
- The system sells the departing player's shares held through the index in 8 slices at random times over 24 hours (more would use up the free plan's daily writes).
- If the replacement has no stock yet, the proceeds go into their IPO as a pledge, at the same opening price as everyone else. If they already have a stock, the proceeds buy it in matching slices.
- Shares are credited to holders in proportion to what each had sold.
- Index shorts in the departing player are covered. They are re-opened in the replacement where the short limit allows; otherwise the coins return to cash.
- Rebalancing is fee-free and ignores ownership caps.

Traders can still trade ahead of a known swap, as in real index funds. Random timing and the shared IPO price limit it. Simulation must cover swaps before this ships.

Players who are benched, transferred or retired keep trading, with a label.

## Fair play

- Log in with Discord, requesting identity only. Discord accounts must be at least 90 days old **(tune)**.
- **Ownership cap:** one account's long exposure to one player, direct plus index, cannot be bought beyond 25% of the account's value, or beyond 10% of that player's shares. A position worth under 1,000 coins is always allowed. The short side has the same 25% limit on locked coins **(tune)**.
- **New accounts:** for the first 7 days, at most 200 coins of new exposure per player per day. This does not apply to accounts created before the season's IPO closes **(tune)**.
- **Holder count and short interest** are shown on each stock, as a warning about thin ones.
- **Trade log:** every order is stored permanently with account, time, price before and after, and reason. Admins can freeze an account, freeze a stock, and exclude an account from leaderboards. Trades are never rolled back **(call)**.

These rules reduce cheating and do not eliminate it.

## Scoring

Account value = cash + what all long shares would sell for now + locked short coins - what covering all shorts would cost now.

Sale values and cover costs include the account's own price impact, and combine direct and team holdings of the same player. Buying a stock therefore never raises the buyer's own score. This is also the value shown in the portfolio.

Final boards use the account's **average value over the last 72 hours** of the period, sampled hourly. Averaging the account, rather than prices, means that buying after a crash gives no instant gain, and a brief pump has little effect.

- **Season board:** ranked by final value.
- An hour before an account existed counts as its 10,000 starting coins.
- **Checkpoint boards:** ranked by percentage gain over the account's value at the start of the period. The account must have existed then. The first period starts at 10,000 coins.
- **Live boards:** current value, updated every few minutes.

Trading continues through checkpoint closes. It stops for good 24 hours after the Champions final ends, which also closes the season board.

## Screens at launch

- **Market:** all players with price, 24-hour change, holders and short interest; filter by region and team; biggest movers.
- **Player:** price chart, buy/sell/short/cover, holders, recent trades, team link.
- **Team:** index chart, its five players, buy/sell/short/cover, link to the team on the calendar.
- **IPO:** pledge board with running totals and countdown.
- **Portfolio:** cash, positions, profit, short collateral and liquidation prices.
- **Leaderboards** and a public **profile**.
- **How it works:** the price rule in plain words, with the "not affiliated with Riot Games" and Liquipedia credit lines.

It must work well on phones. Prices update live. Visual style should feel like a sibling of the calendar.

## Calendar links

The projects link to each other, and the calendar owns roster data.

- Market to calendar: `https://vct.sxm.li/#2027/team/<team name>` and `#2027/event/<id>`; both formats already work.
- Calendar to market: one menu link, and a link where a followed team is shown.
- **Roster API:** the calendar's scraper is extended to save players, served at `GET /api/rosters/<season>.json`: teams, players, and a stable ID per player so a rename does not create a new stock.
- The market never reads the calendar's storage directly. It keeps its own copy and checks for changes every few minutes. If the calendar is down, trading is unaffected.

## Player list

About 240 players from the 48 teams at the four 2027 Kickoffs. All 48 teams are confirmed. The calendar's scraper already reads the Liquipedia pages that list their rosters.

The roster API supplies the list. The launch list must pass automatic checks (48 teams, five players each, no duplicates); the owner may look it over but does not have to. Later changes apply automatically under the roster change rules. Admins can also enter a change by hand, because event pages may not show a mid-season benching.

Liquipedia text is CC-BY-SA and must be credited. Use no Riot or team logos, and no player photos, at launch **(call)**. If a player asks to be removed, their stock keeps trading under a neutral label with their name erased, so no payout is needed **(call)**.

## Technology **(call)**

- A new repository and a new Cloudflare Worker, following the calendar's setup.
- One Durable Object with SQLite storage holds the season's market. It processes orders one at a time, so a five-leg team order or a liquidation chain is atomic.
- Browsers receive price updates over WebSockets.
- Web address: a subdomain of `sxm.li`, chosen by the owner at deploy time.
- Start on Cloudflare's free plan (owner's decision). It allows 100,000 requests and 100,000 rows written a day, shared with the calendar. Keep writes per order low, track daily use, and alert the owner at 70% so they can upgrade in time.

## Build order **(call)**

1. Calendar roster API; price, IPO, short and index rules with simulation; Discord login.
2. IPO board, public by January 7.
3. Trading, shorting, team indices, portfolio, charts and leaderboards, by January 10.
4. Roster swaps and later listings, before the first roster change or Cup 1, whichever is first.

If time runs short, shorting opens a few days after trading. The IPO and trading dates hold.

## Checks before launch

- Property tests: coins conserved, no negative pool, order round trips never profit, short limit always holds.
- Simulation of 100, 500 and 2,000 users with news shocks, pumps, short squeezes, alt rings, roster swaps and score gaming, used to set every **(tune)** value.
- Load test of the opening minute.
- Backup and restore of the market's data tested once.

An early throwaway simulation (60,000 orders per run, 100 to 2,000 users) found no lost or created coins, no negative pool beyond rounding, and no uncovered short losses. It covered single-player stocks with the values above, not roster changes or ownership caps. It also showed that alt pumps can pay the main account, but only by taking slightly more from the alts.

## After launch

Badges, a "biggest haters" board, a borrow fee paid by shorts to holders, and alerts.

## Event log (added 2026-12-31 at the owner's request)

The market is a derivation of an event stream: every change, roster swaps included, is an event, and all state is what the events make of it in order. A wrong event is corrected by voiding it and replaying, never by editing balances. Handlers are deterministic: time and random choices are stored in the event, and logarithms and exponentials use our own arithmetic so that engine updates cannot change old results. See `docs/admin.md`.

## Name and addresses (decided by the owner, 2026-12-31)

The site is called **Wallbang Street**, at `wallbang.sxm.li` for now. Each game gets its own path: Valorant is at `/valorant`; others, such as CS2, may follow. The root is a front page for all of them. The address is a setting, so moving to an own domain later stays easy.
