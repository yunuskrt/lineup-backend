# Deployment

How the backend is hosted. One free web service on Render: production. The settings live in Render's dashboard, and this file describes them.

There is no practice copy of the site. Test a change on your computer first: see [Testing a change](#testing-a-change).

**Never write a secret, a password or a connection string in this file.**

## At a glance

| | |
| --- | --- |
| Render service name | `play-lineup-api` |
| Git branch | `main` |
| Deploys | By hand |
| Neon branch | `production` |
| Image bucket | `images`, on the Neon branch `production` |
| Web app | `https://play-lineup.vercel.app` |

## Service settings

| Setting | Value |
| --- | --- |
| Language | Node |
| Region | Frankfurt, close to Neon |
| Compute plan | Free |
| Build command | `npx --yes npm@11.21.0 ci --include=dev && npm run build && npm run db:deploy` |
| Start command | `node dist/main` |
| Health check path | `/health` |
| Auto-deploy | Off: every deploy is by hand |

- **Why npm 11.21.0:** Node 22 comes with npm 10, which refuses our lockfile ("package.json and package-lock.json are not in sync"). The lockfile is written by npm 11. If you move to another npm major version locally, change the number here and on Render
- **Why `--include=dev`:** with `NODE_ENV=production`, npm would skip the Nest and Prisma command-line tools that the build needs
- **Why not `npm start`:** started directly, the server gets Render's stop signal itself, so it can save the games in play
- **Node version:** Render reads `engines` in `package.json`, `>=22.22.3 <23`, and takes the newest match. In December 2026 that is 22.24.0. Don't set `NODE_VERSION`: it would win over `engines`

## Variables

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Neon `production`, secret |
| `BETTER_AUTH_SECRET` | Its own secret |
| `BETTER_AUTH_URL` | This service's address |
| `WEB_APP_URL` | `https://play-lineup.vercel.app` |
| `PROXY_SECRET` | Its own secret |
| `TRUST_PROXY_HOPS` | `1` |
| `ASSET_BASE_URL` | The `images` bucket on `production` |
| `PRO_ENABLED` | `false` |
| `MATCH_POOL_INCLUDE_UNSCORED` | `false` |
| `RATE_LIMITS_ENABLED` | `true` |
| `SENTRY_DSN` | From Sentry |

**Leave out:** `COOKIE_DOMAIN`, `RESEND_API_KEY`, `MAIL_FROM` (no custom domain, no email yet), `IS_STAGING` (only for a second, practice service), `NODE_VERSION`, and `PORT`, which Render sets itself.

**Rules**

- **`DATABASE_URL`:** the direct host, with no `-pooler` in it, because migrations need it. End it with `sslmode=verify-full`. Neon shows `sslmode=require`, so change that word
- **`BETTER_AUTH_URL` and `WEB_APP_URL`:** `https`, no slash at the end
- **Secrets:** different on production and your computer
  - `BETTER_AUTH_SECRET`: `openssl rand -base64 32`
  - `PROXY_SECRET`: `openssl rand -hex 32`. The Vercel project `play-lineup` needs the same value, so keep it in your password manager
- **`TRUST_PROXY_HOPS`:** `1` is the safe value, not the exact one. Render passes a request through several proxies of its own, so a caller without the secret is stored as a private `10.x` address, and all such callers share one rate limit. None of them can fake an address. Players come through the web app, so this doesn't touch them. **Find the exact number before the mobile app ships,** because it calls this server directly
- **`SENTRY_DSN`:** copy it from the Sentry project's **Client Keys (DSN)** page. Without it the server runs and reports nothing. See [observability.md](observability.md)
- **If a variable is missing or wrong,** the server stops at startup and the log names it, never its value
- **Changing `BETTER_AUTH_SECRET` later** signs everyone out, and duels stop working until the old signing key is deleted (see The signing key)

## The signing key

`auth_jwks` holds the key that signs the short tokens used to enter a duel. It is encrypted with `BETTER_AUTH_SECRET`. With a different secret, `GET /auth/token` answers 500 and nobody can play a duel.

So after copying a Neon branch, or changing the secret, run this on that branch:

```sql
DELETE FROM auth_jwks;
```

The server makes a new key the next time one is needed. Nothing else is lost.

## Migrations

- They run at the end of the build. If one fails, the deploy is cancelled and the old server keeps running
- The old server still runs for a while on the new tables. So **every migration must also work with the previous version of the code**: add first, remove in a later deploy
- Never run `prisma migrate dev` against `ingest` or `production`. It is for `dev` only

## Testing a change

Do this before every deploy, from top to bottom. The `.env` file on your computer decides which database is used.

| `.env` points at | It holds | Use it for |
| --- | --- | --- |
| `dev` | Made-up matches | Daily work, and this repo's end-to-end tests |
| `ingest` | Real matches | Playing with real data, and the web's end-to-end tests |

1. **Checks:** `npm run lint`, `npm test` and `npm run build`. The build replaces `dist/`, which stops a running `start:dev`
2. **A migration, if there is one:** make it on `dev` with `npm run db:migrate`, then apply it to `ingest` with `npm run db:deploy`. Production gets it during the deploy
3. **This repo's end-to-end tests, on `dev`:** `npm run test:e2e`. **Never while `.env` points at `ingest`:** they write to the database
4. **The web's end-to-end tests, on `ingest`:** they play the real app on `http://localhost:3000` against this server on port 8080. The settings and commands are in `lineup-web/context/docs/e2e.md`. They leave a few duels without names on `ingest`
5. **Put `.env` back to `dev`**
6. **Deploy, then look at the live site:** `/health` answers, the log has no errors, and one solo run and one duel work

**What your computer can't show:** Render's build, its proxies (`TRUST_PROXY_HOPS`, `PROXY_SECRET`), secure cookies through Vercel, the small CPU, and waking from sleep. After a change to one of these, check it on the live site straight after the deploy, and roll back if it's wrong.

## Deploying

- **How:** on the service's **Deploys** page, **Manual Deploy → Deploy latest commit**. Test the change first, as above
- **Every deploy or restart ends the duels in play,** and they count for nobody. Solo runs are saved as a quit. Pick a quiet moment
- **Duel players aren't told why.** The server sends them "The server restarted, so this duel doesn't count.", but Render has already cut their connection. The web app reconnects and says the duel ended while they were away
- **After a data load:** **Manual Deploy → Restart service**. The server reads the matches once, at startup
- **After changing a variable:** choose **Save and deploy**. "Save only" and a plain restart keep the old values

## Clearing all players

> ⚠️ **The site is public now. Running this on production deletes real players:** every account, every game and all their history. It was written to remove the test data before launch. There is no practice copy to try it on, and Neon keeps only about 6 hours of history to restore from.

`npm run db:clear-players` empties the 9 player and game tables, and touches nothing else. The script is in `scripts/clear-players/`.

If you still need it, run it from `lineup-backend` when nobody is playing:

```bash
read -rs "DATABASE_URL?Paste the connection string, then Enter: " && export DATABASE_URL
npm run db:clear-players -- --target production
```

That is a dry run: it only counts. This one deletes:

```bash
npm run db:clear-players -- --target production --apply
unset DATABASE_URL
```

- **It recognises production by its Neon branch id,** which Neon sets inside the database (`neon.branch_id`), never by the address. The id is in `clear-players.ts`. Restoring the branch in Neon can give it a new id: the script then stops until the id is updated
- **It reads `DATABASE_URL` from the terminal only,** never from `.env`
- **One transaction.** If a table that must stay changes its row count, everything is rolled back
- **A new table in the schema** must be added to one of the script's two lists, or the script stops

## Rolling back

- On the **Deploys** page, **Rollback** next to an earlier deploy. The free plan offers the two before the current one
- It brings back the old code, **not the old tables**. That is why migrations must work with the previous code

## The free plan

- **It sleeps** after 15 minutes without a request or a socket message. The next visitor waits 25 to 31 seconds (measured in December 2026; Render says about a minute), and the server can be slow for a second or two while it warms up. A player waiting in a room or a queue keeps it awake
- **While it wakes,** a request that accepts HTML, as a browser page does, gets a `503` HTML page at once. A plain API request waits and then gets its normal answer
- **750 hours a month.** One service can't use them up, even awake all month (744 hours). A second one shares them, and if they run out, Render suspends both until the next month
- **Build minutes and traffic are limited too.** Without a payment method, Render blocks new builds or suspends the service when they run out
- **No shell and no pre-deploy command,** which is why migrations run in the build
- 0.1 CPU and 512 MB of memory, one instance

## If something goes wrong

| What you see | Cause and fix |
| --- | --- |
| Build: `npm ci` says the files are not in sync | The build command doesn't use npm 11. Copy it again from above |
| Build: `nest: not found` or `prisma: not found` | `--include=dev` is missing |
| Build: `P1000` or `P1001` | Wrong password or host in `DATABASE_URL` |
| Build: a timeout while waiting for a lock | `DATABASE_URL` has `-pooler` in it |
| Log: a list of variable names, then it stops | Those variables are missing or not valid |
| Log: `Failed to decrypt private key`, or `/auth/token` answers 500 | See The signing key |
| `/auth/...` answers 403 "Request refused." from the web app | `WEB_APP_URL` isn't exactly the web app's address |
| Players see "Too many attempts" straight away | `PROXY_SECRET` differs between Render and Vercel. To be sure, look at a new web player's `ip_address` in `auth_sessions`: a `10.x` address means the secret didn't match |
| Something failed and you don't know what | [observability.md](observability.md) |
| No pictures | `ASSET_BASE_URL` is wrong, or the bucket isn't public |

**Before you share a build log or a server log,** check it for secrets.
