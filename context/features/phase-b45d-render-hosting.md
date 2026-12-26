# Phase B45d — Render Hosting

## Status

Not Started

## Goals

- **`context/docs/deployment.md`**, the one place for how the backend is hosted: service settings, every variable for production and staging (names and rules, never a secret value), migrations, restarts and rollback
- **Production service on Render**, set as in Service settings, answering `/health`, `/config` and `/catalog/overview`
- **Real data shown:** the overview's counts match what the scraper loaded, and a crest, a player photo and a competition logo open from the `production` bucket
- **Staging service**, as in Staging
- **Checked on the real server** (Verification), with the results recorded here
- **Older docs corrected:** `context/docs/auth-setup.md` § Step 11 (Staging) says a web app on `*.vercel.app` can't stay signed in. With W35's `/api` rewrite the browser sees one site, so it can. `scraper-repo-setup.md` still names Railway and Fly.io
- **Checklist updated**, `../lineup-web/context/docs/deployment-checklist.md`: step 20 gains `PROXY_SECRET`, the build and start commands and the health path; `TRUST_PROXY_HOPS=1`; steps 19 and 20 point at `deployment.md`; Vercel's variables gain the secret

This phase is mostly settings and checks. Code changes only if a check fails.

## Service settings

| Setting | Value | Why |
| --- | --- | --- |
| Plan, region | Free, Frankfurt | Same region as Neon |
| Build command | `npm ci --include=dev && npm run build && npm run db:deploy` | `NODE_ENV=production` would skip the Prisma and Nest command-line tools. Render's pre-deploy command is for paid plans |
| Start command | `node dist/main` | Not through `npm`, so `SIGTERM` reaches the server directly |
| Health check path | `/health` | B45a |
| Auto-deploy | Production off, staging on | D2 |
| Shutdown delay | Default, 30 s | B45c needs at most about 20 s |
| Node | From `engines` | B45a |

**Production variables**

- `NODE_ENV=production`, `PRO_ENABLED=false`, `MATCH_POOL_INCLUDE_UNSCORED=false`, `RATE_LIMITS_ENABLED=true`, `TRUST_PROXY_HOPS=1`
- `DATABASE_URL`: Neon `production`, the **direct** host, not the pooled one: Prisma's migration lock needs it
- `BETTER_AUTH_URL`: the Render address. `WEB_APP_URL=https://play-lineup.vercel.app`
- `ASSET_BASE_URL`: the `production` bucket
- `BETTER_AUTH_SECRET` and `PROXY_SECRET`: new values, used nowhere else
- Unset: `COOKIE_DOMAIN`, `RESEND_API_KEY`, `MAIL_FROM`, `IS_STAGING`. `PORT` comes from Render

## Migrations

- They run at the end of the build: a failed one cancels the deploy, and the old server keeps running
- The old server still serves for a while on the new tables. So **every migration must work with the previous version of the code**: add first, remove in a later deploy
- Render's own docs suggest this place for the free plan. The start command would run them on every wake, and slow down a boot that already takes about a minute

## Staging

- Neon branch `staging`, made from `ingest`, with its own connection string
- A second free Render service in Frankfurt, with the same settings, plus `IS_STAGING=true` and `RATE_LIMITS_ENABLED=false`
- Its own secrets, `WEB_APP_URL` set to its own Vercel address, `ASSET_BASE_URL` on the `ingest` bucket
- **Free hours are shared:** 750 a month for the whole workspace, about one service running all month. Two sleeping services fit easily. If they run out, Render suspends both until the next month, so don't keep production awake with a pinger

## Decisions

Proposed, confirm at `/feature load`:

- **D1. Accept the slow wake for now.** A sleeping server needs about a minute to answer, then about 40 s of warm-up with freezes of up to 7 s (B26, measured in Docker at Render's limits)
  - a duel started in those 40 s can cost a player a life. It needs two players in the first minute after a wake, so it's rare
  - alternative: finish the warm-up before listening. No freezes, but the first visitor waits nearly 2 minutes, and Vercel gives up on a proxied request at 120 s
  - alternative: a paid instance, which doesn't sleep. The real fix once people play
- **D2. Production deploys by hand.** Every deploy ends the duels in play (B45c), so pushing to `main` shouldn't do it by itself. Staging deploys on each push
- **D3. Settings live in the dashboard and `deployment.md`**, not a `render.yaml`. Two services set up once don't need it

## Your part

1. **At `/feature load`:** confirm or change D1–D3
2. **Before this phase:** checklist steps 8–15, which fill the `production` database and bucket. The server reads the matches once at startup, so load first, then start it
3. **On Render, with your own login:** create both services, enter the variables, turn auto-deploy off for production, and start the first deploy. I write the exact values to enter, except the secrets, which you generate and enter
4. **On Neon:** create the `staging` branch from `ingest`
5. **Send me** the two service addresses, and the build log if a deploy fails (check it for secrets first)
6. **At `/feature complete`:** approve the commit, merge and push, and the B45 tick in `todo.md`

## Out of Scope

- Vercel: the `/api` rewrite, the socket address, `x-origin-secret`, and what a player sees while the server wakes are **W35**. Render shows browsers a loading page during a wake, so W35 has to expect an answer that isn't JSON
- Sentry and structured logs: B44
- Custom domain, email, a second instance: Deferred and B46

## Notes

- Depends on: B45a, B45b, B45c, B26. Next: W35, then W34 on staging
- Constraints:
  - I never run an e2e suite or a write against `production`, except the checks below, which you approve first
  - no secret, connection string or key in this file, `deployment.md`, the checklist or a commit
- Verification, on staging first, then production where marked:
  1. **Both:** `/health` answers and `/config` says `proEnabled: false`; the log holds no address, link or secret
  2. **Both:** the overview's counts, and one image of each kind
  3. **Staging, client IP** (B45b's open question): create a guest directly, sending the secret and a made-up `x-forwarded-for`, then read that session's `ip_address` in Neon. It must be the made-up address. Without the secret it must not be
  4. **Staging, shutdown:** a solo run in play, then a manual restart. The run is in the history as a quit
  5. **Staging, sleep and wake:** 15 minutes idle, then time the first answer and the `Warm-up finished` line. Compare with B26 and record both; if a wake passes 120 s, raise D1 again
  6. **Staging, a socket keeps it awake:** one player waits in a room or queue for over 15 minutes in total and stays connected
  7. **Staging:** memory in Render's dashboard after the warm-up, against 512 MB

## History
