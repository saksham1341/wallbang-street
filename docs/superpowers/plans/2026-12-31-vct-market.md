# VCT Market Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public play-money market where VCT players are stocks and teams are tradable indices, with the IPO open January 7 and trading open January 10, 2027.

**Architecture:** All market rules live in a pure JavaScript engine with no I/O, so tests, the simulator and production run the same code. One Cloudflare Durable Object holds the engine state in memory, handles orders one at a time, and saves each order's changes to SQLite in one transaction. A static site talks to it over JSON and one WebSocket. Rosters come from a new API on the calendar project.

**Tech Stack:** Node 25, ES modules, `node:test`, Cloudflare Workers + SQLite Durable Objects, wrangler 4, plain HTML/CSS/JS. No frontend framework, matching the calendar.

**Spec:** `docs/superpowers/specs/2026-12-31-vct-market-design.md`

## Global Constraints

- Price moves only through buys and sells: `p = F + R / k`. No performance input anywhere.
- Coins and shares are stored as integers in millionths. Round every result against the user.
- Starting values: floor 10, starting cash 10,000, fee 1%, minimum depth 300, target opening price 100, order move limit 15%, slippage limit 2%, maintenance 125%, new-short limit 20%, recall limit 25%, exposure cap 25% of account value, share cap 10%, always-allowed position 1,000, Discord age 90 days, new-account limit 500 per player per day for 7 days. All live in `src/engine/params.mjs`.
- Must run on Cloudflare's free plan: 100,000 requests and 100,000 rows written a day, shared with the calendar.
- No real money, prizes, Riot logos, team logos or player photos. Show "not affiliated with Riot Games" and the Liquipedia CC-BY-SA credit.
- Must work on a 360 px wide phone.
- All times UTC. IPO: 2027-01-07 00:00 to 2027-01-10 00:00. Trading opens 2027-01-10 12:00.
- Never commit secrets. Deploying and pushing need the owner's go-ahead.

## Review Focus

1. A double click or a retry after a lost connection sends the same order twice: it executes once and returns the first result. (Task 9)
2. A short is recalled or liquidated while its owner is covering it: the owner gets a clear "position already closed" answer and coins are paid once. (Task 4)
3. The Durable Object restarts between two orders, or after a phase change was due: state reloads exactly and the missed phase change runs once. (Task 9)
4. Two players share a nickname, or one is renamed: they stay separate stocks, and a rename keeps the stock. (Tasks 1 and 13)
5. A tiny order rounds to zero shares or zero coins: it is rejected with no fee taken. (Task 3)

## File Structure

```
vct-market/
  src/engine/params.mjs    tunable numbers and season dates
  src/engine/curve.mjs     price maths only
  src/engine/state.mjs     market state, atomic changes, invariants
  src/engine/trade.mjs     player buys, sells, shorts, covers, caps, forced closes
  src/engine/basket.mjs    team orders and index level
  src/engine/ipo.mjs       pledges and opening prices
  src/engine/value.mjs     account value, boards
  src/engine/swap.mjs      roster differences and index swaps
  sim/sim.mjs              simulated users and attacks
  worker/index.js          routes, static files
  worker/market.js         Durable Object: engine + storage + alarms + WebSocket
  worker/store.js          SQLite schema, load, save
  worker/auth.js           Discord login and sessions
  worker/admin.js          admin actions, alerts, backup
  site/                    index.html, style.css, app.js, api.js, chart.js, views/*.js
  test/*.test.mjs
```

---

### Task 1: Roster API in the calendar

Work on a branch of `/home/saksham1341/vct-2027-tree`.

**Files:**
- Modify: `src/wikitext.mjs` (`participants`), `src/season.mjs` (`buildGraph`), `src/assemble.mjs` (`assemble`), `worker/index.js`, `README.md`
- Create: `src/rosters.mjs`
- Test: `test/rosters.test.mjs`

**Interfaces:**
- Produces: `participants()` entries gain `players: [{ id, name }]`; season data gains top-level `rosters`.
- Produces: `buildRosters(events, now) -> [{ team, region, event, players: [{ id, name }] }]`
- Produces: `GET /api/rosters/<season>.json -> { season, generated, attribution, teams }`, where `teams` is that array.
- `id` is the normalised `link=` page title when present, otherwise the nickname.

- [ ] **Step 1: Write failing tests** using the existing 2027 Kickoff fixtures:

```js
const card = (page, team) => readPage(page, wiki(page)).participants.find((p) => p.team === team);
test('five players, staff and subs left out', () => {
  assert.deepEqual(card('VCT/2027/Pacific/Kickoff', 'T1').players.map((p) => p.name), ['stax', 'BuZz', 'iZu', 'crashies', 'TenZ']);
  const sen = card('VCT/2027/Americas/Kickoff', 'Sentinels').players;
  assert.equal(sen.length, 5);
  assert.ok(!sen.some((p) => p.name === 'Zellsis'));
});
test('a linked page is the id, so shared nicknames stay apart', () => {
  const all = ['Pacific', 'EMEA', 'Americas', 'China'].flatMap((r) => readPage(r, wiki(`VCT/2027/${r}/Kickoff`)).participants).flatMap((p) => p.players);
  assert.equal(all.find((p) => p.name === 'Neon').id, 'Neon (Argentine player)');
  assert.equal(all.find((p) => p.name === 'Ray').id, 'Ray (Korean player)');
});
```

- [ ] **Step 2: Add tests for `buildRosters`:** a team in two events uses the latest event with `sdate` no more than 7 days after `now` and a non-empty player list; an event with an empty list never replaces a filled one; blank team names are skipped.
- [ ] **Step 3: Run** `npm test`. Expected: the new tests fail, all existing ones pass.
- [ ] **Step 4: Implement.** Keep people with no `type=staff`, no `role=` and no `status=sub`. `buildRosters` considers `kickoff`, `cup`, `masters` and `champions` events only. The route reads `rosters` from the Season object's data and uses `edgeCached`.
- [ ] **Step 5: Add a test that a roster-only change** passes through `diffSeason` and `applyPatch` in `site/patch.js` unchanged.
- [ ] **Step 6: Run** `npm test`. Expected: all pass.
- [ ] **Step 7: Commit** `feat: serve team rosters`. Ask the owner before pushing and deploying. After deploy, `curl https://vct.sxm.li/api/rosters/2027.json` lists 48 teams.

### Task 2: Project and price curve

**Files:**
- Create: `package.json`, `.gitignore`, `src/engine/params.mjs`, `src/engine/curve.mjs`
- Test: `test/curve.test.mjs`

**Interfaces:**
- Produces: `U = 1_000_000`; `params` object with the Global Constraints values; `checkpoints: [{ id, name, closesAt }]`.
- Produces, with integer millionths for `R`, `coins`, `n` and plain numbers for `k`, `F`:
  - `price(R, k, F) -> number`
  - `buyQuote(R, k, F, coins) -> { n, R, price }`
  - `sellQuote(R, k, F, n) -> { coins, R, price }`
  - `coverCost(R, k, F, n) -> coins` (rounded up)
  - `coinsToMove(R, k, F, fraction) -> coins`

- [ ] **Step 1: Run `git init`, then write the failing tests:**

```js
const near = (a, b, e = 0.001) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
test('spec example: 15,000 into a 90,000 pool moves 100 to 115', () => {
  const q = buyQuote(90_000 * U, 1000, 10, 15_000 * U);
  near(q.price, 115); near(q.n / U, 139.762);
});
test('covering what was just sold costs what the sale paid', () => {
  const s = sellQuote(90_000 * U, 1000, 10, 50 * U);
  near(s.coins / U, 4877.058); near(s.price, 95.123);
  near(coverCost(s.R, 1000, 10, 50 * U) / U, 4877.058);
});
test('10,000 random round trips never profit and never empty a pool below zero', () => { /* seeded: buy then sell all; assert coins back <= coins in and R >= 0 */ });
```

- [ ] **Step 2: Run** `node --test test/curve.test.mjs`. Expected: fail, module missing.
- [ ] **Step 3: Implement.** Shares bought are `k * ln(q/p)`, coins paid are `k * p * (1 - e^(-n/k))`. Use `Math.log1p` and `Math.expm1`. Remove one extra millionth before rounding down, to absorb floating-point error.
- [ ] **Step 4: Checkpoint closes** in `params.mjs`, all at 00:00 UTC in 2027: Kickoff 02-10, Seoul 03-09, Cup 1 05-25, València 06-22, Cup 2 08-31, Champions 10-12.
- [ ] **Step 5: Run the tests.** Expected: pass. **Commit** `feat: price curve`.

### Task 3: Market state and buying and selling

**Files:**
- Create: `src/engine/state.mjs`, `src/engine/trade.mjs`
- Test: `test/state.test.mjs`, `test/trade.test.mjs`, `test/helpers.mjs`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `Market { season, phase, k, reserve, minted, seq, params, stocks, teams, accounts, legs, pledges, swaps }`, with Maps for the last six. `phase` is `'ipo' | 'closed' | 'live' | 'ended'`.
  - `Stock { id, name, teamId, label, status, R, longs, shorts, openPrice }`; `status` is `'ipo' | 'live' | 'frozen'`.
  - `Team { id, name, region, members: [stockId], level, basePrices }`
  - `Account { id, name, cash, createdAt, founder, frozen, excluded, dayUse }`
  - `Leg { id, accountId, stockId, teamId, side, n, locked, cost, seq }`. Long legs merge per account, stock and team. Each short order makes its own leg.
  - `transact(market, fn) -> { result, changes }`: undoes everything if `fn` throws. `changes` lists the touched records per Map, for storage.
  - `checkInvariants(market)`: throws on a mismatch.
  - `trade(market, order, now) -> { fills, forced, fee }`, where `order = { accountId, target: 'stock' | 'team', id, side: 'buy' | 'sell' | 'short' | 'cover', coins?, fraction?, expect? }`. Buy and short use `coins`, sell and cover use `fraction`.
  - `quote(market, order, now)`: same result as `trade`, no change.
  - `Fill { accountId, stockId, teamId, side, n, coins, fee, priceBefore, priceAfter, reason }`
  - `class OrderError extends Error { code }` with codes `phase, frozen, cash, too_small, move_limit, slippage, cap_value, cap_shares, new_account, opposite_side, short_limit, gone`.
  - `helpers.mjs`: `liveMarket({ stocks, pool, accounts })` building a live market whose `k` is 1000.

- [ ] **Step 1: Write failing tests:**
  - A 1,000 buy takes 1,000 cash, adds 990 to the pool and 10 to the reserve.
  - Buying then selling everything returns less than was spent. Total coins are unchanged.
  - Each limit gives its code: 15% move, 25% of account value, 10% of shares, 500 per player per day for an account that is not a founder and under 7 days old.
  - A position worth under 1,000 is allowed even above the share cap.
  - An `expect` more than 2% better than the actual fill gives `slippage`.
  - An order that rounds to zero gives `too_small` and leaves the account untouched.
  - An error thrown after a pool has changed leaves the market deep-equal to its earlier state.
- [ ] **Step 2: Run them.** Expected: fail.
- [ ] **Step 3: Implement.** Invariants: cash + locked coins + pools + pledges + reserve = 10,000 x accounts + `minted`; every pool is at least zero; each stock's `longs` and `shorts` equal the sum of its legs.
- [ ] **Step 4: Run them.** Expected: pass. **Commit** `feat: market state and long trades`.

### Task 4: Shorting

**Files:**
- Modify: `src/engine/trade.mjs`
- Test: `test/short.test.mjs`

**Interfaces:**
- Produces: `settle(market, stockId) -> [Fill]`, run after every pool change in `trade`; `liquidationPrice(market, leg) -> number`. Forced fills have `reason` `'liquidated'` or `'recalled'`.

- [ ] **Step 1: Write failing tests** on a stock with pool 90,000, depth 1,000 and 900 shares held:
  - Shorting 50 shares moves the price to 95.123, locks 9,754.12 (proceeds plus equal cash), and shows a liquidation price near 152.20.
  - Shorts past 180 borrowed shares give `short_limit`.
  - When buying pushes the price through the liquidation price, the leg closes in the same order, with no fee.
  - One liquidation that raises the price enough to trigger a second closes both.
  - When holders sell until borrowed shares exceed 25%, the newest short closes first, until it is back within 25%.
  - Covering a leg that was already force-closed gives `gone` and pays nothing.
  - A loss beyond collateral uses the reserve, then increases `minted`.
  - Holding a direct long and opening a direct short gives `opposite_side`.
- [ ] **Step 2: Run them.** Expected: fail.
- [ ] **Step 3: Implement.** Keep looping in `settle` until no leg is below 125% of its cover cost and the recall limit holds. Forced closes ignore the 15% move limit.
- [ ] **Step 4: Add a property test:** 20,000 seeded random orders across 20 stocks, with `checkInvariants` after each.
- [ ] **Step 5: Run all tests.** Expected: pass. **Commit** `feat: shorting`.

### Task 5: IPO

**Files:**
- Create: `src/engine/ipo.mjs`
- Test: `test/ipo.test.mjs`

**Interfaces:**
- Produces:
  - `setPledge(market, { accountId, target, id, coins }, now)`: sets the total for that target; coins move out of cash.
  - `closeIpo(market, now)`: sets `k`, opens every stock, moves `phase` to `'closed'`.
  - `openTrading(market)`: moves `phase` to `'live'`.
  - `listStocks(market, stocks, closesAt)` and `closeListing(market, stockId, now)` for later IPOs, using the locked `k`.

- [ ] **Step 1: Write failing tests:**
  - Two stocks with 180,000 pledged in total give `k = 1000`; the one with 90,000 opens at 100, and 9,000 pledged receives 90 shares.
  - 10,000 pledged in total gives `k = 300`.
  - A 2,500 team pledge puts 500 on each of five players and creates team legs.
  - More than 25% of starting cash on one player, counting team pledges, gives `cap_value`.
  - In the last 12 hours, raising works and lowering gives `phase`. For later listings the lock is 2 hours.
  - Pledge order does not change any opening price or share count.
  - A stock with no pledges opens at 10.
- [ ] **Step 2: Run, implement, run again.** Expected: fail, then pass, with `checkInvariants` holding after the close.
- [ ] **Step 3: Commit** `feat: IPO`.

### Task 6: Team indices

**Files:**
- Create: `src/engine/basket.mjs`
- Modify: `src/engine/trade.mjs` (route `target: 'team'`)
- Test: `test/basket.test.mjs`

**Interfaces:**
- Produces: `tradeTeam(market, order, now)`, same return shape as `trade`; `indexLevel(market, teamId) -> number`; `rebase(market, teamId, members)`, which changes members without moving the level.

- [ ] **Step 1: Write failing tests:**
  - A 1,000 team buy makes five fills of 200 each.
  - If one leg hits any limit, no leg changes, and the error names that player.
  - Selling half sells half of each leg. Direct holdings of the same players stay.
  - A team short makes five legs, and one can be liquidated alone.
  - Being long the team and short one of its players directly is allowed.
  - The index starts at 100, reads 110 when all five prices rise 10%, and is unchanged by `rebase`.
  - A four-player team splits four ways.
- [ ] **Step 2: Run, implement, run again.** Expected: fail, then pass. **Commit** `feat: team indices`.

### Task 7: Account value and boards

**Files:**
- Create: `src/engine/value.mjs`
- Test: `test/value.test.mjs`

**Interfaces:**
- Produces:
  - `accountValue(market, accountId) -> coins`: cash + pledges + sale value of longs + locked coins - cover cost of shorts. Same-player legs are combined before pricing. No fee is included.
  - `sampleValues(market) -> Map(accountId -> coins)`
  - `board(samples, { baseline }) -> [{ accountId, value, gain, rank }]`, where `samples` are the hourly ones from the last 72 hours. Excluded accounts are left out and ties share a rank.

- [ ] **Step 1: Write failing tests:**
  - Buying never raises the buyer's own value.
  - After a crash from 98 to 70 at depth 463, buying 2,500 leaves value no higher than before.
  - A one-hour doubling of an account changes its 72-hour average by 1/72 of the jump.
  - An account created after the baseline is missing from that checkpoint but present on the season board.
- [ ] **Step 2: Run, implement, run again.** Expected: fail, then pass. **Commit** `feat: scoring`.

### Task 8: Simulation and tuning

**Files:**
- Create: `sim/sim.mjs`, `docs/tuning.md`
- Modify: `src/engine/params.mjs`
- Test: `test/sim.test.mjs`

**Interfaces:**
- Consumes: the engine only through `setPledge`, `closeIpo`, `openTrading`, `trade` and `accountValue`.
- Produces: `simulate({ users, orders, seed, params, attack }) -> { medianDailyMove, forcedCloses, minted, attackProfit, invariantOk }`. `attack` is `null | 'alts' | 'squeeze' | 'score'`.

- [ ] **Step 1: Write a failing test:** `simulate({ users: 100, orders: 5000, seed: 1 })` has `invariantOk === true` and `minted === 0`.
- [ ] **Step 2: Implement** users with popularity-weighted picks, news shocks, team orders and shorts. Alt attacks obey the new-account limits.
- [ ] **Step 3: Run** `node sim/sim.mjs` for 100, 500 and 2,000 users with each attack and five seeds.
- [ ] **Step 4: Tune** until: no invariant failure; `minted` is 0; the attacking group as a whole always loses; the median daily move is between 2% and 10% at 500 users; and a main account backed by 5 day-old alts gains under 5% of its value. If no setting meets a target, record the closest result and bring the choice to the owner.
- [ ] **Step 5: Record** the results and chosen values in `docs/tuning.md` and update the spec's numbers. **Commit** `feat: simulation and tuned values`.

### Task 9: Durable Object, storage and API

**Files:**
- Create: `wrangler.jsonc`, `worker/index.js`, `worker/market.js`, `worker/store.js`
- Test: `test/store.test.mjs`, `test/api.test.mjs`

**Interfaces:**
- Consumes: the engine.
- Produces, in `store.js`: `load(sql) -> Market`, `save(sql, changes, fills)`.
- Produces HTTP, all under `/api`:

| Route | Purpose |
|---|---|
| `GET /market` | phase, dates, stocks, teams, prices, 24 h change, holders, short interest; cached 10 s |
| `GET /stock/:id`, `GET /team/:id` | detail, recent trades, hourly price points |
| `GET /me` | cash, legs, pledges, value, liquidation prices |
| `POST /pledge`, `POST /quote`, `POST /order` | `/order` takes the engine's order plus `clientId` |
| `GET /boards`, `GET /profile/:id` | leaderboards, public profile |
| `GET /live` | WebSocket: `{ type: 'prices', prices }`, at most once a second |

  Errors are `{ error: code, message, stockId? }` with status 400, 401, 403 or 409.

- [ ] **Step 1: Write failing tests** against `node:sqlite` for the store and `wrangler dev` for the API:
  - Save then load gives a deep-equal market, including after forced closes.
  - The same `clientId` sent twice executes once and returns the same body.
  - A restart after a due phase change runs it once.
  - One player order writes at most 8 rows and one team order at most 30, counting index rows.
  - An order in the wrong phase returns 409 `phase`.
- [ ] **Step 2: Implement.** Save inside `transactionSync`; if saving fails, reload from storage before the next order. One alarm drives phase changes, hourly samples, checkpoint closes, listings and swaps, always at the earliest due time.
- [ ] **Step 3: Keep writes low.** Hourly value samples are stored as one JSON row per 500 accounts, kept 120 hours. Hourly price points are one JSON row per hour for all stocks.
- [ ] **Step 4: Run all tests.** Expected: pass. **Commit** `feat: market service`.

### Task 10: Discord login

**Files:**
- Create: `worker/auth.js`
- Modify: `worker/index.js`
- Test: `test/auth.test.mjs`

**Interfaces:**
- Produces: `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`; `sessionAccount(req, env) -> { id, name } | null`; `discordCreatedAt(id) -> ms`.
- Needs secrets `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SESSION_KEY`.

- [ ] **Step 1: Write failing tests:** the Discord ID `175928847299117063` dates to 2016-04-30; an account 89 days old is refused with a page saying why and when it can join; a changed session cookie is rejected; a callback with the wrong `state` is rejected; a POST from another origin gets 403.
- [ ] **Step 2: Implement** with scope `identify` only. The session is an HMAC-signed, HttpOnly, Secure, SameSite=Lax cookie lasting 30 days. Do not store Discord tokens.
- [ ] **Step 3: Run the tests.** Expected: pass. **Commit** `feat: Discord login`.

### Task 11: Site shell and IPO board

**Files:**
- Create: `site/index.html`, `site/style.css`, `site/api.js`, `site/app.js`, `site/views/ipo.js`, `site/views/how.js`
- Test: `test/site.test.mjs`

**Interfaces:**
- Produces: `api.get(path)`, `api.post(path, body)`, `api.onPrices(fn)` with automatic reconnect; each view exports `render(root, params) -> cleanup`; hash routes `#/`, `#/player/:id`, `#/team/:id`, `#/portfolio`, `#/boards`, `#/profile/:id`, `#/how`.

- [ ] **Step 1: Build the shell** using the calendar's fonts and navy, bone and red palette. Footer: "Fan project. Play money only. Not affiliated with Riot Games. Roster data from Liquipedia, CC-BY-SA 3.0."
- [ ] **Step 2: Build the IPO board:** countdown, coins left, players grouped by team with running totals, search, region filter, pledging to a player or team, and a notice when lowering is locked.
- [ ] **Step 3: Write the "How it works" page** in plain words: the price rule with the 100 to 115 example, IPO, shorting risk, team indices, scoring and fair-play rules.
- [ ] **Step 4: Test** that player, team and Discord names containing HTML render as text.
- [ ] **Step 5: Check in a browser** at 360 px and 1440 px: log in, pledge, change it, reload, see it kept. **Commit** `feat: IPO site`.

### Task 12: Trading screens

**Files:**
- Create: `site/chart.js`, `site/views/market.js`, `site/views/player.js`, `site/views/team.js`, `site/views/portfolio.js`, `site/views/boards.js`, `site/views/profile.js`, `site/ticket.js`

**Interfaces:**
- Consumes: Task 9 routes, Task 11 `api`.
- Produces: `openTicket({ target, id, side })`, the one order form used everywhere; `lineChart(el, points)`.

- [ ] **Step 1: Build the order form.** It shows shares, average price, price after, fee, and for shorts the locked coins and liquidation price. It re-quotes as prices move, disables while sending, and reuses its `clientId` on retry. Every `OrderError` code has a plain-language message.
- [ ] **Step 2: Build the screens** as listed in the spec. Player and team pages link to `https://vct.sxm.li/#2027/team/<encoded name>`. Stocks with under 10 holders show "Thinly held: easy to pump".
- [ ] **Step 3: Check in a browser** at both widths, with two logged-in accounts: buy, sell, short, cover, team buy, a forced liquidation, and a price change appearing in the other window. **Commit** `feat: trading site`.

### Task 13: Roster intake, admin and backup

**Files:**
- Create: `worker/admin.js`, `scripts/restore.mjs`
- Modify: `worker/market.js`
- Test: `test/admin.test.mjs`

**Interfaces:**
- Consumes: `GET https://vct.sxm.li/api/rosters/2027.json`.
- Produces: `validateLaunch(teams) -> [problem]`; `POST /api/admin/:action` for `freeze-account, freeze-stock, exclude, relabel, move-checkpoint, cancel-swap, add-swap`; `GET /api/admin/backup`; `alertOwner(env, text)` through secret `ALERT_WEBHOOK`. Admins are the Discord IDs in `ADMIN_IDS`.

- [ ] **Step 1: Write failing tests:** launch data needs 48 teams, five players each and no repeated ID; a renamed player with the same ID keeps the stock and its holders; two players named the same with different IDs are two stocks; a failed or empty response changes nothing; a non-admin gets 403; a backup restored into an empty store gives a deep-equal market.
- [ ] **Step 2: Implement.** Poll every 15 minutes. Count rows written and requests handled each day, and alert once at 70% of the free limits. Save one backup a day outside the Durable Object; if that needs a new Cloudflare product, use a scheduled GitHub Action that downloads it.
- [ ] **Step 3: Run the tests.** Expected: pass. **Commit** `feat: rosters and admin`.

### Task 14: Launch

**Files:**
- Create: `sim/load.mjs`, `README.md`
- Modify: the calendar's `site/index.html` and `site/app.js` (menu link and followed-team link)

- [ ] **Step 1: Load test** locally: 200 connected clients and 50 orders a second for one minute, no failed order and 95% answered within 500 ms.
- [ ] **Step 2: Full rehearsal** on a preview deploy with dates compressed to minutes: IPO, close, trading, checkpoint, backup and restore.
- [ ] **Step 3: With the owner's go-ahead,** deploy by January 6, load the real player list and confirm `validateLaunch` returns nothing.
- [ ] **Step 4: January 7:** confirm the first real pledge. **January 10:** confirm the opening prices, `checkInvariants`, and the first trade.
- [ ] **Step 5: Add the calendar links,** then commit both repositories.

### Task 15: Automatic roster swaps

Starts after Task 14's rehearsal. Must be live before the first roster change or Cup 1.

**Files:**
- Create: `src/engine/swap.mjs`
- Modify: `worker/market.js`, `sim/sim.mjs`
- Test: `test/swap.test.mjs`

**Interfaces:**
- Produces:
  - `diffRosters(market, teams) -> [{ teamId, outId, inPlayer }]`. Unmatched departures stay in the index. An arrival with no departure joins only if the team has under five.
  - `observe(market, diffs, now)`: tracks how long each change has held and creates a swap after 6 hours.
  - `Swap { id, teamId, outId, inId, slices: [ms], done, status, proceeds: Map(accountId -> coins) }`
  - `runSlice(market, swapId, now)`, `finishSwap(market, swapId, now)`, `cancelSwap(market, swapId)`
  - `qualifiedTeams(market, teams) -> [team]`: new teams to list together with a 24-hour IPO.

- [ ] **Step 1: Write failing tests:**
  - A change seen for 5 h 59 min does nothing. At 6 h it creates a swap with 24 random times inside the next 24 hours.
  - Each slice sells `1 / slices left` of what the index still holds, including team shares bought mid-swap. After the last, none remain.
  - Index membership changes only at `finishSwap`, and the index level does not jump.
  - A replacement without a stock gets a 24-hour IPO. Holders' proceeds are pledged and get the same price as everyone.
  - A replacement with a stock is bought in matching slices.
  - Reverting the source cancels the remaining slices and keeps completed ones.
  - Team shorts are covered. They reopen when the short limit allows, otherwise the coins return to cash.
  - More than 6 teams changing in a day pauses swaps and alerts the owner.
  - A player moving between two listed teams keeps one stock and creates a swap on each side.
  - `checkInvariants` holds after every step.
- [ ] **Step 2: Run, implement, run again.** Expected: fail, then pass.
- [ ] **Step 3: Add swaps and a front-running attack** to the simulation. Record in `docs/tuning.md` what a front-runner gains and what index holders lose.
- [ ] **Step 4: Commit** `feat: automatic roster swaps`.

## Needed from the owner

| When | What |
|---|---|
| Before Task 10 is tested for real | A Discord application's client ID and secret |
| Before Task 14 | The web address and final name, and your Discord ID for admin |
| Tasks 1 and 14 | Go-ahead to push and deploy |
