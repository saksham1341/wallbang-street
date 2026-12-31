# Wallbang Street

A play-money stock market for Valorant esports. Players are stocks, teams are indices of their players, and prices move only when people buy, sell or bet against them. One season at a time, with a leaderboard per checkpoint. Fan project, not affiliated with Riot Games.

- [Design](docs/superpowers/specs/2026-12-31-vct-market-design.md), [API](docs/api.md), [running it](docs/admin.md), [tuning results](docs/tuning.md)
- `src/engine`: the rules, as handlers for an event log. `src/service.mjs`: log, clock and API answers. `worker/`: Cloudflare Worker and Durable Object. `site/`: the pages, without a build step. `sim/`: simulated crowds.

## Try it

```bash
npm install
npx wrangler dev --port 8790
node scripts/dev-setup.mjs live 60      # or soon, ipo, closed, ended
```

`.dev.vars` needs `DEV_LOGIN=on` and a random `SESSION_KEY`. Then log in at `http://localhost:8790/auth/dev?id=7&name=you`.

`npm test` runs the tests. `scripts/load.mjs` and `scripts/rehearsal.mjs` test a running local server (start it with `--var ADMIN_IDS:1`).

## Put it online

1. Create an application at discord.com/developers and add the redirect `https://<site>/auth/callback`.
2. Set the secrets with `npx wrangler secret put`: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SESSION_KEY`, and optionally `ALERT_WEBHOOK`, and `GOOGLE_CLIENT_ID` with `GOOGLE_CLIENT_SECRET` for Google login (redirect address: `/auth/google/callback`). Never set `DEV_LOGIN` there.
3. Set the secret `ADMIN_IDS` to your Discord user id, and check `ROSTERS_URL` and `SITE_ORIGIN` in `wrangler.jsonc`. The calendar with `/api/rosters/` must be online first.
4. `npx wrangler deploy`.
5. In the Cloudflare dashboard, under Security, add a rate limiting rule for the site's `/api/` paths (the free plan has one): 100 requests in 10 seconds from one address, then block. The Worker has the same limit of its own, but requests it refuses still count towards the 100,000 a day; the ones this rule blocks don't.

Season dates are in `src/engine/params.mjs`. Don't change them once the season has started; move a checkpoint with `move-checkpoint` instead.
