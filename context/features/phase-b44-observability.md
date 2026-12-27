# Phase B44 — Observability

Find out about a server failure from Sentry instead of from a player, read the log by field, and see how often duels end in a draw. Nothing private leaves the server.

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

**Staging** (2026-12-27, commit `97c8817`): passed.

- With the signing key broken on purpose, `/auth/token` answered 500 twice. Sentry got one issue with one event, `BetterAuthError` on `GET /auth/token`, marked `staging` with the right commit, and emailed it. The user read it through: no private data
- A wrong password, an unknown page, a bad form, a missing session and a refused link sent nothing, and the text planted in them isn't in the log
- After the key row was deleted, tokens and a duel connection worked again
- **`SENTRY_DSN` was added to staging before the push, not after,** so one deploy brought both
- **Render didn't deploy the push by itself,** though Auto-Deploy is On Commit. It was deployed by hand
- **Production has its DSN** ("Save only"). B44 itself goes live there at checklist step 34

## History
