# Running the market

Every endpoint here needs the login of someone in `ADMIN_IDS` (Discord user ids, comma separated). For anyone else it does not exist.

## The page: `/admin`

Everything below can be done there, each action after a confirmation that says what will happen; most ask for a note, which stays in the log. Its files are in `worker/admin/` and not in `site/`, because files in `site/` are served to anyone without asking the Worker. For everyone but an admin `/admin` is the usual "wrong address" page, and only an admin's `/api/me` has `admin: true`, which shows the link in the top bar.

It reads `GET /api/admin/<overview|people|person|log|rosters|matches|season|names>` (`src/overview.mjs`): worked out from memory, and from counts that read each event once. "Same top holder" on a person compares whose holdings their buys add to: numbers to look into, not proof of anything.

## The event log

Everything that happens is one event in an append-only log: joining, pledges, orders, each slice of a roster swap, roster changes seen on the wiki, hours passing, checkpoints closing, and everything done here. An order's event also keeps what it did: fills, fees, forced closes. All other data (balances, prices, charts, leaderboards) is worked out from the log, by `src/engine/events.mjs`. Nothing else may change the market.

- `GET /api/admin/events?about=TenZ&type=order&by=<account id>&before=<seq>&limit=200`: look things up. `about` is any player, team or swap id.
- `POST /api/admin/verify`: replays the whole log and says whether it gives exactly the market that is running.
- `POST /api/admin/rebuild`: replaces the running market by the replay.

### Fixing a mistake

Say a vandalised wiki page caused a swap:

1. `pause-swaps`, so it can't start again while the wiki is wrong.
2. Find the events: `events?type=swap-started`.
3. `preview-fix {"void": [<seq>]}` shows who gains or loses how much, and `dropped`: later events that could not have happened without it (such as buying a player who never came).
4. `fix {"void": [<seq>], "note": "why"}` takes the events out and replays the rest. Voided events stay in the log, marked.

People's later orders are kept and re-run at the prices of the corrected history, so balances can change for others too. Always preview first. Joining, the IPO closing and trading opening can't be voided.

Changing engine code changes what a replay gives. After an engine change, run `verify`; `same: false` means old events now work out differently.

## Other actions: `POST /api/admin/<action>` with JSON

| Action | Body |
|---|---|
| `freeze-account`, `exclude` (from leaderboards) | `{ id, on }` |
| `freeze-stock` | `{ id, on }` |
| `relabel` (erase a player's name everywhere, history included) | `{ id, label }` |
| `roster` | `{}`: the exact changes waiting or approved. Look here before resuming |
| `pause-swaps`, `resume-swaps` | `{}`; resuming lets through the changes waiting now |
| `cancel-swap` | `{ id }` |
| `same-player` (someone only changed their name on the wiki) | `{ id, now }`: the player here, and their new id there. Within the 6 hours before the swap starts |
| `add-swap` | `{ team, out, in: { id, name } }` |
| `move-checkpoint` | `{ id, closesAt }` (ms) |
| `usage` | `{}`: requests, rows written and rows read today, against Cloudflare's free limits |
| `set-rule` | `{ key, value }`, for example `fee` |

These are events too (`src/engine/owner.mjs`, checked in `src/owner.mjs`), need a `note`, and can be taken back with `fix`:

| Action | Body |
|---|---|
| `halt` (everyone; matches, roster changes and the clock go on) | `{ what: 'trading' or 'investing', on }` |
| `give-coins` (negative takes; never below 0 cash) | `{ id, coins }` |
| `copy-account`: the account `to` gets exactly what `id` has invested in, on top of what it has: same shares, same buy-in, no price moves. It pays what `id` paid; coins it lacks are added and count as given, not gained. No limits, locks or fees. Not after the season. The one action here that can't be taken back | `{ id, to }` |
| `move-account`: the account `id` opens with the login `to` from now on, which has logged in once. What that one's own account holds stays behind, off the leaderboard | `{ id, to }` |
| `lock-match`, `unlock-match`, `follow-schedule` | `{ id }` or `{ teams }`, with `hours` to lock |
| `set-result` (enter, or correct with `void`) | `{ id, teams or void, players: [{ id, result }], score }` |
| `add-player`, `rename-player` (`name: null`: the wiki's again) | `{ id, name }` |
| `lineup` (a roster change when trading is open, at once during the IPO) | `{ team, out, in: { id, name } }` |
| `hold-team` (keep the line-up whatever the wiki says) | `{ id, on }` |
| `change-team` | `{ id, set: { name, tag, region, colours, tier } }` |
| `approve-change` (one waiting change) | `{ key }` |
| `move-date` (only to a time to come) | `{ id: 'ipoEnd' or 'open', at }` (ms) |

`read-rosters` `{}` reads the wiki's rosters now; `post` `{ text }` writes in #market.

Until the IPO closes, team investments follow the team's lineup (`team-pledges-followed` in the log): same coins, split over its players of now.

Roster changes pause by themselves when more than 6 VCT teams, or more than 40 qualifier teams (new ones included), change within a day. A qualifier team whose page has a mistake is skipped until it is fixed.

## Alerts and backups

Set the secret `ALERT_WEBHOOK` to a Discord webhook to hear, for yourself only, about roster changes that still wait (during the IPO they happen at once and are only in #market), paused swaps, unusable roster data and reaching 70% of Cloudflare's free daily limits.

`scripts/backup.mjs` saves the log; `scripts/restore.mjs` opens a backup locally to look into it, or puts it into a new, unused site. Backups contain Discord names and ids: keep them private.

## The Discord bot

With the secret `DISCORD_BOT_TOKEN` and the ids in `DISCORD` (wrangler.jsonc), the market gives the roles Investor (has coins in something) and IPO investor (had when the IPO closed; kept for good), and posts roster moves, new teams, the IPO's and the season's dates and a daily summary (12:00 UTC) in #market. Roles follow an investment at once and someone joining the server within a minute; everyone else is looked at every 15 minutes. It never says what anyone holds. The bot's own role must stay above the roles it gives. A local copy never talks to Discord.
