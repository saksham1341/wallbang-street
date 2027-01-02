# Market API

Same-origin JSON. Coins and shares are plain numbers, times are milliseconds. Player and team ids can contain spaces and brackets: always `encodeURIComponent` them. Errors are `{ error, message, stockId?, max? }`; `message` is ready to show, `max` is the largest amount that would have worked (coins, or a fraction for sell and cover).

## Reading

| Call | Answer |
|---|---|
| `GET /api/market` | `{ season, now, phase, dates, checkpoints, accounts, money, rules, stocks, teams, swaps }` |
| `GET /api/stock?id=` | `{ stock, points: [[at, price]], trades }` |
| `GET /api/team?id=` | `{ team, points: [[at, level]], trades }` |
| `GET /api/boards` | `{ season: rows, checkpoint: { id, name, closesAt, rows } or null, closed: [{ id, name, closedAt, rows, results, season? }] }`; top 100 each. `results`: `{ fans, trades, climb: { id, change }, drop: { id, change }, held: { id, holders }, shorted: { id, shorted } }`, any of the last four may be null |
| `GET /api/profile?id=` | `{ id, name, avatar, joined, score, rank, finishes: [{ checkpoint, rank }] }` |
| `GET /api/recap?id=kickoff-<account id>` | A recap its owner shares, below; 409 `gone` for any other |
| `GET /api/mine?id=kickoff` | Your own recap, with `shared` |
| `GET /api/me` | The logged-in user, below. 401 `login` when logged out |

- `phase`: `soon` (before the IPO), `ipo`, `closed` (between IPO and opening), `live`, `ended`.
- `dates`: `{ ipoStart, pledgesLock, ipoEnd, open, end }`. After `pledgesLock`, pledges only go up.
- `checkpoints`: `[{ id, name, closesAt, closed }]`.
- `depth`: how many coins move a price by 1; during the IPO, what it would be if that closed now.
- `rules`: `{ startCash, fee, maxShares, maxMove, minOrder, floor, salary, ownCoins, pot, potWin, levels, marks }`; fractions are 0 to 1. `levels` is the match rules by result: `{ star: { weight, won, lost }, quiet, flop, disaster }`; `won` and `lost` are what is paid per coin put in, above 0 to holders and below 0 to shorts. `marks` is what a result takes, by role: `{ duelist: { star: [K/D, ACS], flop, disaster } }`.
- `matches`: `[{ id, at, teams, until }]`, soonest first. From `at` on, trading in both teams and their players is locked until the match leaves this list, or `until` at the latest.
- **stock**: `{ id, name, team, region, status, frozen, price, openPrice, issuePrice, change24h, holders, shorted, pledged, closesAt }`. `status` is `ipo` or `live`. `price` and `change24h` are null during an IPO; `issuePrice` is what its IPO investors paid and `openPrice` where it listed; `holders` then counts pledgers. `change24h` 0.05 means up 5%. `shorted` is the borrowed share of what holders own. `closesAt` is set only for a later listing with its own IPO.
- **team**: `{ id, name, region, tier, colours, tag, players: [stock id], level, change24h, holders, pledged }`. `tier` is `vct`, or `qualifier` for a team not in a main event yet. `colours` is `[main, second]` from its logo, or null. `tag` is its official short name (FNC), or null. `level` starts at 100. A team may have under five players.
- **swaps**: running roster changes, `[{ team, out: stock id, in: stock id, done }]`, `done` from 0 to 1.
- **trade**: `{ at, who: { id, name, avatar }, stockId, teamId, side, shares, coins, price, reason }`. `reason` is `order`, `liquidated`, `recalled`, `swap` or `match` (coins won or lost in a match, `who.name` is then "Match result"). For `swap`, `who.id` is null and `who.name` is the team's roster change. A team order shows as one trade per player.
- **board row**: `{ rank, id, name, avatar, score }`. `score` is the gain as a fraction (0.05 is 5%): since the checkpoint began, or on season boards since the start. Scores and ranks are as of the last full hour, to 0.1%; nobody else's worth is public. Your own `value` in `/api/me` is live and exact.
- `avatar` is a Discord hash: `https://cdn.discordapp.com/avatars/<id>/<avatar>.png?size=64`, or null.

`GET /api/me`: `{ id, name, avatar, cash, value, rank, frozen, positions, pledges, trades }`
- **position**: `{ target: 'stock' | 'team', id, side: 'long' | 'short', value, cost, profit, locked, closesAtPrice, players: [{ id, name, shares, value, closesAtPrice }] }`
- **pledge**: `{ target, id, coins }`
- `recaps`: ids of the finished checkpoints there is a recap for

**Recap**: `{ id, name, avatar, checkpoint: { id, name, closedAt }, rank, of, gain, start, value, trades, picks: [{ target, id, side, profit }] }`, best pick first. The profits add up to `value - start`. `rank` is null for someone who joined midway. A shared recap comes without `start` and `value`.

`GET /api/wallet?part=`: your own wallet history, newest first: `{ lines: [{ at, kind, target, id, coins, left, fee?, teams? }], older }`. `coins` is what went in (or out, below 0), `left` what was in the wallet then. `kind`: `start`, `invest`, `back`, `buy`, `sell`, `short`, `cover`, `match`, `closed`, `roster`, `correction`. Pass `older` as `part` for the piece before it.

**What stays private**: `trades` in public answers have `who: null` (roster changes keep their name), and nobody's positions are public.

## Acting (logged in)

| Call | Body | Answer |
|---|---|---|
| `POST /api/pledge` | `{ target, id, coins }`; sets the total, 0 removes it | `{ cash, pledges }` |
| `POST /api/share` | `{ checkpoint, on }` | `{ shared }` |
| `POST /api/quote` | `{ target, id, side, coins or fraction }` | `{ coins, shares, fee, expect, fills, closesAt }` |
| `POST /api/order` | the same plus `clientId` and `expect` | `{ coins, shares, fee, expect, fills }` |

- `side`: `buy` and `short` take `coins`; `sell` and `cover` take `fraction` (0 to 1, 1 is everything).
- For a short, `coins` is what the user puts in, fee included. It stays locked with the sale's coins.
- `expect` is in millionths of a coin or share; pass it on as it is. Send the quote's `expect` with the order: it is refused (`slippage`) if the price got over 2% worse.
- `clientId`: a fresh random string per order. Reuse the same one when retrying after a lost connection; it never trades twice.
- `fills`: `[{ stockId, shares, coins, averagePrice, priceBefore, priceAfter }]`. A quote for a short has `closesAt: [{ stockId, price }]`, where each player's short closes by itself.
- Error codes: `phase, frozen, cash, too_small, move_limit, slippage, locked, cap_shares, opposite_side, short_limit, gone, login, forbidden, bad_request, broken`.

## Live prices

WebSocket `/api/live`: `{ type: 'prices', at, money, prices: { stockId: price }, teams: { teamId: level } }`, only what changed, at most once a second. Send `ping`, get `pong`. After reconnecting, load `/api/market` again.

## Logging in

`GET /auth/login` goes to Discord, `GET /auth/google` to Google (only when `google` in `/api/market` is true; newcomers then pick a name at `POST /auth/name`); both return to `/`. `POST /auth/logout`. Locally: `/auth/dev?id=7&name=you`.
