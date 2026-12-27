# Current Feature: Phase B44 — Observability

Spec: `context/features/phase-b44-observability.md`. Branch: `feature/phase-b44-observability`.

## Status

In Progress

## Goals

**Errors to Sentry**

- **`src/config/env.schema.ts`:**
  - `SENTRY_DSN`, an optional `https` URL. Unset: the package isn't even loaded and nothing is sent
  - `RENDER_GIT_COMMIT`, optional, set by Render. It becomes the release, so an error names its deploy
- **`src/observability/error-report.ts`**, pure and unit tested: turns any thrown value into a safe report (What is sent), and decides whether to send it (at most one per hour for the same error, D3)
- **`src/observability/sentry.ts`:** loads `@sentry/node` 11.x only with a DSN, with every default integration off, and exposes one `reportError(where, error)`. It never throws and never delays an answer
- **Reported:** every unexpected failure, at the places that already log one:
  - `EnvelopeExceptionFilter` (the final "unexpected" branch), `SocketEnvelopeFilter`, `ContractResponseInterceptor`, `DuelNotifier`
  - failed saves (solo, duel), the solo sweep, warm-up steps, the player directory, duel start and duel events, unexpected Better Auth refusals
  - a crash (uncaught exception or unhandled rejection), and a failed startup once the variables are valid. The process still exits with code 1, as today
- **Not reported:** any `ApiException` (wrong password, rate limit, not found, not your turn), any 4xx, a refused socket handshake, "email is off", "showcase off"
- **Shutdown:** waiting reports get 2 s after the games are saved. With the 20 s for saves, that stays under Render's 30

**Structured logs**

- **`src/main.ts`:** in production, one JSON object per line (Nest's `ConsoleLogger` with `json: true`), from the first line on. Development keeps today's text
- **Request lines, production only** (`src/observability/request-log.middleware.ts`): `method`, `route`, `status`, `ms`, and `code` for a failure. `route` is the pattern (`/solo/sessions/:sessionId/guesses`), never the address, which can hold a search or an id. `/health` is left out
- **Error text leaves the log too** (D2): `EnvelopeExceptionFilter` logs the safe report instead of the whole stack
- **Better Auth's lines go through our logger:** its message and the class of any error, never the objects it prints today

**Draw rate**

- **`scripts/reports/draw-rate.sql`**, read-only, to paste into Neon's SQL Editor (D4). Per competition and per era (2000–07, 2008–15, 2016–25), and in total: duels, draws, forfeits, and draws as a share of the duels played to the end

**Documents**

- **`context/docs/observability.md`:** where to look when something breaks, what is and isn't sent, how to search the log, how to run the report
- **`context/docs/deployment.md`:** the `SENTRY_DSN` row and rules. `.env.example` gains the name, empty

## What is sent

Built from an allowlist, so a new Sentry version can't add a field.

| Sent | Example |
| --- | --- |
| Error class, and a database error's code | `TypeError`, `P2024` |
| Stack: file, function, line | `dist/solo/solo.service.js`, `guess`, 210 |
| Where it was caught | `Envelope`, `DuelPersistence` |
| Route pattern and method | `POST /solo/sessions/:sessionId/guesses` |
| Environment, release, time, Node version | `staging`, `d629c6e` |

**Never sent:** the error's own text, addresses, headers, cookies, tokens, request bodies, query strings, user, match or game ids, local variables, console lines, the machine's name.

**Environment:** `production` or `staging` (`IS_STAGING`) when `NODE_ENV=production`, else `development`.

## Decisions

Confirmed at `/feature load` (2026-12-27), all five as proposed:

- **D1. `@sentry/node` with everything automatic switched off,** not `@sentry/nestjs`. The Nest package adds tracing and its own error filter, and we have neither use nor room for them. The Sentry project's platform can stay "NestJS"
- **D2. The error's own text is never sent or logged.** Prisma puts query values in it, and a JSON error quotes the input, so it can hold an email, a guess or a player's name
  - the cost: we see `TypeError` at a file and line, not "Cannot read properties of undefined". File and line are usually enough
  - alternative: keep the text in Render's log only. More to go on, but the log could then hold a squad (project rule: never)
- **D3. The same error is sent at most once an hour.** A duel that can't be saved is retried every minute, which alone would be 1,440 reports a day. The log still shows each one
- **D4. The draw rate is a query, not a counter.** Every finished duel is already in Postgres with its match, so nothing new has to be recorded, and past duels count too. A counter in the log would be gone after 7 days
- **D5. Production gets its DSN in this phase, but B44 goes live there at checklist step 34,** with your manual deploy. Today's production code ignores a variable it doesn't know

## Your part

1. **At `/feature load`:** confirm or change D1–D5
2. **In Sentry,** once: switch on "Prevent Storing of IP Addresses" for the project, as a second lock, and check that new issues are emailed to you
3. **After the push to `main`:** add `SENTRY_DSN` to staging on Render, and run one command on Neon `staging` that breaks its signing key on purpose
4. **After staging passes:** add `SENTRY_DSN` to production with "Save only", so nothing restarts

I give the exact steps, one at a time. The DSN is never pasted here or written in a file.

## Out of Scope

- `GET /health`: done in B45a
- Tracing, profiling, Sentry logging, source maps (the built code is readable as it is)
- Sentry in the web app: W33
- Alerts on many `429` answers (B35, B42): they show in the request lines, no alert
- Deleting guests who never played (B11a left it to "B44's housekeeping"): it deletes user rows, so it belongs with account deletion, **B44b**
- A page or endpoint for the draw rate

## Notes

- Depends on: B45d. Next: B44b, then W33
- Constraints:
  - no email, address, cookie, token, secret, squad name or guess in a report or a log line
  - Sentry being slow or down never affects a player
  - local runs and tests work with no DSN, and the e2e setup deletes `SENTRY_DSN`, so tests never send
  - `src/game/` doesn't change, and no REST or socket shape does
- Tried on this Mac before writing: `@sentry/node` 11.29.0 has no known vulnerabilities, adds about 28 MB of memory and 60 ms of startup. With every default off, it still sends the error's text and the machine's address, hence the allowlist
- Verification:
  1. **Unit:** a report built from errors full of planted private text (email, token, guess, player name, address) holds none of it; the hourly limit; the environment; expected errors aren't reported
  2. **Local, against a fake Sentry on this Mac:** the built server sends one report for an unexpected REST error and one for a socket error, and none for a wrong password, a `404` or a `429`. A crash is reported and exits with code 1. With the fake Sentry frozen, answers take no longer
  3. **Local:** every log line parses as JSON in production mode, and planted private text appears in none
  4. **Draw rate:** the query against known duels in a throwaway database
  5. **Memory and startup** in Docker at Render's limits, before and after
  6. **Staging:** the broken signing key makes `/auth/token` fail, one error arrives in Sentry marked `staging` with the right commit, and you read through it for private data. Then the key row is deleted and tokens work again. A wrong password adds nothing
  7. Unit, e2e, lint and build

**Deviations recorded during implementation**

- **Sentry runs in its own worker thread** (`src/observability/sentry.worker.ts`), started after the warm-up. Loading the package took 5 s of the server's whole attention at Render's 0.1 CPU, 11 s measured on the running server. In its own thread the longest pause is under 0.2 s, and Sentry can't touch the game server's process. Reports made before it's up are held (20 at most) and sent then; a crash or a failed startup starts it and waits up to 10 s
- **Crash handling is ours,** not Sentry's (`src/observability/crash-handler.ts`), and only in production: Node would print the error's text. It logs, reports, and exits with code 1
- **Prisma's own log lines are off.** It printed the text of each database error, values included. Every caller already logs the code
- **Better Auth's failures reach us instead of its console:** with `onAPIError.throw`, an unexpected failure on `/api/auth/*` gets our own error answer. Expected answers there are unchanged
- **Mail failures** are logged by class and status (`MailRefusedError HTTP_403`), not by text
- **The error's text is still logged in one place:** a failed startup, as before. No player exists yet, and "can't reach the database" is what you need to know there
- **File paths** are cut to start at `dist/` or `node_modules/`: a full path can hold the name of a home folder
- **Also sent:** the name and version of the Sentry package (`sdk`). Sentry adds it after our allowlist has run, and a test pins down what it holds
- **File names:** the request lines are in `request-log.ts` (not `request-log.middleware.ts`), `reportError` is in `reporter.ts`, and the allowlist is in `sentry-event.ts`. `sentry.ts` only starts the thread
- **Shutdown takes up to 4 s for reports, not 2,** if Sentry isn't up yet: 2 s to start it and 2 s to send. With the 20 s for saves, still under Render's 30

**Results on this Mac** (2026-12-27; throwaway database, fake Sentry over HTTPS, built server in production mode)

- Four causes (REST, socket, Better Auth page, broken signing key) made one report each, and a repeat made none. Wrong passwords, a `404`, a `429`, a refused origin and a bad token made none
- Planted emails, names, tokens, passwords and secrets: none in the reports, none in the log. All 101 log lines are JSON
- A crash is reported and exits with 1, and so does a database that's down at startup. With Sentry frozen, answers take as long as before, and a stop takes 2 s longer
- At Render's limits: first answer after 86 s with Sentry and 84 s without (Docker is slower than Render), peak memory 254 MB against 242 MB of 512. The slowest answer in the 40 s after a start was 1.2 s with Sentry and 2.2 s without
- Draw rate: right for 9 planted duels (3 draws, 2 forfeits: 42.9%)
- 1613 unit and 521 e2e tests, lint, types and build pass

**Review** (2026-12-27): every goal is met except the staging check, which needs the push. Fixed, each checked on the built server or in a unit test:

- **A caller's text reached the log.** Better Auth writes `Invalid callbackURL: <address>` and once passes a whole error as its message. Error lines now stop before the value
- **A startup that failed while Nest was still building the server wasn't reported:** Nest exited by itself first. Now `abortOnError: false`, and our own handler reports it
- **A failed startup now exits at once.** With its port in use it took 10 s, waiting for database connections
- **Two sign-ups for one handle at the same moment** would have been reported. The second player gets a normal answer, so it no longer is
- **The crash handler always exits,** even if logging fails, and `reportError` can't throw even on an unreadable error
- Afterwards: 1618 unit and 521 e2e tests, lint, types and build pass. Left for `/feature test`: no automated test starts the Sentry thread

**Tests** (2026-12-27): 1628 unit and 524 e2e tests, lint, types and build pass.

- **New e2e:** `test/observability/sentry.e2e-spec.ts` starts the real Sentry thread against a local server and checks every field that arrives. `draw-rate.e2e-spec.ts` runs the real query file on planted duels, rolled back
- **Every place that reports** now has a test that fails without its report. Checked by removing each one in a copy
- **Only checked by running the built server:** the startup report and the order of steps in `main.ts`

## History

<!-- Keep this updated. Earliest to latest -->

- B01 Repo & Scaffold: bodyParser off, port 8080, @/ alias, oxlint no-any
- B02 Config Module: Zod env schema, fail-fast boot, ENV token, .env load
- B03a Contract Schemas: 53 Zod schemas, id registry, PROTOCOL_VERSION 1
- B03b OpenAPI & Envelope: /docs, envelope filter, fail-closed responses
- B04 Prisma & Neon: Prisma 7.10 + adapter-pg, startup probe, db:* scripts
- B05 Club & Competition Schema: 4 tables, first migration, 7 CHECKs
- B06 Player & Alias Schema: raw+normalized aliases, pg_trgm, unaccent
- B07 Match & Lineup Schema: matches, sides, XIs, events, 8 CHECKs
- B08 Scoring & Session Schema: 6 tables, 2 migrations, 17 CHECKs
- B09 Seed Script: web mock fixtures, idempotent diff-sync, db:seed
- B10a Better Auth Core: auth tables, uuid(7) users, handle rule, user FKs
- B10b Auth Endpoints: /auth session, sign-up/in/out, cookies, safe errors
- B11a Guest & Upgrade: anonymous plugin, in-place upgrade, 30-day sessions
- B11b Email Verification: Resend mailer, soft verify, emailVerified in User
- B12a Session Guard: global deny-by-default, @Public, @CurrentUser
- B12b Gateway JWT: GET /auth/token, 5-min sub-only JWT, auth_jwks table
- B13a CORS & Origin Check: own CORS, origin-checked writes, COOKIE_DOMAIN
- B13b Bearer for Mobile: signed bearer tokens, set-auth-token header
- B14a Profile & Stats: GET /profile, users module, zero stats when no row
- B14b Profile History: GET /profile/history, keyset cursor, MatchIdentity
- B25 Match Selector: sqrt-stratified pool, dev unscored flag, empty blame
- B25b Catalog Endpoint: public filter options from the pool, name-sorted
- B27 Name Normalization: NFKD ASCII normalizeName, seed uses it, CHECK
- B28 Alias Matching: exact + Damerau-Levenshtein 0.82, seeded-XI tuning
- B29 Squad Collision Rules: hybrid surname rule, classifyGuess verdicts
- B30 Rules Engine: pure seat-based state machine, effects in contract order
- B31 Server Timer Model: 15s+400ms deadlines, catch-up clock, late guess off
- B32 Team Side Selection: neutral 50/50 until signals.sides, 30-70% tilt
- B33a Solo Session Core: squad loader, in-memory runs, views, run figures
- B33b Solo Endpoints: 6 /solo/sessions routes, CLOCK, one open run a user
- B34 Solo Persistence: one-tx save at run end, stats upsert, minute sweep
- B35 REST Rate Limiting: throttler, user/IP/email keys, 429 with the wait
- B36 Socket Gateway: JWT + version gate, origin check, one socket a user
- B37 FIFO Matchmaking: queue:enter/leave, in-memory rooms, 60s timeout
- B38a Filters & Coin Flip: submit + pool check, 30s window, 2s reveal
- B38b Duel Round Loop: guess/forfeit, timer per duel, events to finished
- B39 Duel Events: typed socket maps, fail-closed emits, x-socket catalogue
- B40 Disconnect Handling: 20s window, rejoin snapshot, 10s/5s heartbeat
- B41 Duel Persistence: one-tx duel save after finished, W/L/D, 60s retry
- B42 Socket Rate Limiting: per-user limit on every command, 12/3s guesses
- B43 Duel Integration Harness: DuelHarness, 4 whole games, 5 suites moved
- R1 Transfermarkt Ids: nullable unique tm id on clubs, players, matches
- R2 Image URLs: ASSET_BASE_URL + bucket key = crestUrl, imageUrl, or null
- R3a Competition Filter Options: CompetitionOption clubIds, seasonStarts
- R3b Competition Logos: nullable logo_key, CompetitionRef.logoUrl or null
- R4a Solo Offer Match: SoloMatchOffer.match, home/away kept, deprecated
- R4b Named Order: order + elapsedMs on summary/result, duel events guard
- R5 Player Directory: GET /catalog/players, opaque keys, ETag 304, br/gzip
- R6a Private Rooms: room:create/join/leave, 6-char code, 10 min, source room
- R6b Room History: is_private on game_sessions, HistoryEntry.isPrivate
- R7 Catalog Overview: GET /catalog/overview, showcase off pool, 5m cache
- R8 Showcase Reveals: +Ramos, Navas, Marcelo; reveals 8,10,9,7,5,2,0,4
- R9 Pro Tier & Switch: users.tier, PRO_ENABLED, GET /config, reason
- R10 Room Hosting Gate: room:create needs Pro, fresh tier read, join open
- R11 Solo Daily Cap: 5 Free runs a UTC day, in-memory count, /allowance
- R12 Match Archive: GET /catalog/matches, in-memory word search, @ProGated
- R13 Exact Match Selection: matchId on solo start, Pro only, isPlayable
- R14 Practice Mode: no clock or life loss, never saved, 30-min idle drop
- R15 Archive Without Nicknames: q skips match nickname, still sent
- B26 Pool Cache & Warm-Up: caches kept until restart, built at startup
- B45a Production Config: email off without a key, GET /health, IS_STAGING
- B45b Real Client IPs: PROXY_SECRET marks our proxy, one IP per request
- B45c Save on Shutdown: runs saved as quit, duels dropped, 20s limit, exit 0
- Security Updates: 19 of 23 audit findings, 2 crash bugs, e2e port clash
- B45d Render Hosting: staging and production live, deployment.md
