# Phase B45a — Production Config

## Status

Complete

## Goals

- **Email off without a key**, `src/config/env.schema.ts` and `src/mail/`:
  - `RESEND_API_KEY` is optional in production: its "Required in production" refine goes
  - `MAIL_FROM` is optional, and required only when `RESEND_API_KEY` is set, in every environment
  - `src/mail/silent.mailer.ts`: `SilentMailer`, whose `send` does nothing and logs nothing
  - `createMailer` picks: a key → `ResendMailer`; no key in production → `SilentMailer`; no key elsewhere → `LogMailer`, as today
  - one boot warning in production without a key: `No RESEND_API_KEY: email is off`
- **Health check**, `GET /health`, `src/health/` (`HealthModule`, `HealthController`):
  - `@Public()`, not rate-limited, `Cache-Control: no-store`
  - `200` with `{ success: true, data: { status: 'ok' } }`, from `src/contract/health.ts`
  - touches nothing: no database, no cache (D1)
- **Staging switch**, `IS_STAGING` in the env schema, default `false` (D2): the only thing it does is let `RATE_LIMITS_ENABLED=false` boot with `NODE_ENV=production`
- **Node version**, `package.json`: `"engines": { "node": ">=22.12.0 <23" }`. Render defaults to 24, and everything so far was built and tested on 22
- **Drop Nest's own hosting:** remove `@nestjs/mau` and the `deploy` script (`backend-repo-setup.md`, step 7)
- **Unit tests:**
  - `parse-env.spec.ts`: production boots with neither mail key; a key without `MAIL_FROM` fails on `MAIL_FROM`; a malformed `MAIL_FROM` still fails; limits off in production fails without `IS_STAGING` and passes with it; `MATCH_POOL_INCLUDE_UNSCORED=true` still fails with it
  - `mail.module.spec.ts`: the three choices; `SilentMailer` writes no log line at all
- **E2E**, `test/http/health.e2e-spec.ts`: no session needed; the envelope; still `200` after more calls than the default limit allows
- **Docs:** `.env.example` (mail keys, `IS_STAGING`, "Railway or Fly" comments), `context/docs/auth-setup.md` § Email Verification, `context/api-contract.md` (the health route), `backend-repo-setup.md` step 7

## Decisions

Confirmed at `/feature load` (2026-12-26), both as proposed:

- **D1. The health check doesn't touch the database.** Render calls it every few seconds. A query each time would keep Neon awake for as long as the server is, and use up its free compute hours. A short Neon outage would also make Render restart the server, which loses every game in play
  - the database is already checked once at boot: with no connection the server never starts listening
  - alternative: a `SELECT 1` on each call. It notices a lost database, at the cost above
- **D2. `IS_STAGING`, instead of running staging as development.** W34's browser tests all come from one IP, and `guest` allows 10 an hour, so they need the limits off. Production refuses that today, and must keep refusing it
  - alternative: `NODE_ENV=development` on staging. No new key, but then staging doesn't test the production settings, and `LogMailer` writes verification links to its log

## Your part

1. **At `/feature load`:** confirm or change D1 and D2
2. **At `/feature test`:** `.env` must point at `dev` for the e2e run
3. **At `/feature complete`:** approve the commit, merge and push. The B45 tick in `todo.md` waits for B45d

## Out of Scope

- Client IPs: B45b. Saving games on shutdown: B45c. Render itself: B45d
- Password reset and real email: Deferred, with the custom domain
- Structured logs and Sentry: B44. Its "health checks" part is done here

## Notes

- Depends on: B02 (env), B11b (mail), B35 (limits)
- No payload changes for existing routes, so no `PROTOCOL_VERSION` bump
- With email off, `emailVerified` stays `false` for every account. Verification is soft (B11b), so nothing is blocked
- Constraints:
  - no log line may hold an address or a link in production
  - comments single-line, at most 50 characters; `@/` imports; no `any`
  - tests never send real mail: no test may set a `re_` key and reach `ResendMailer`'s real `fetch`
- Verification:
  - `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm run test:e2e` on `dev`
  - the built server with `NODE_ENV=production`, https URLs and no mail keys: it boots, warns once, `/health` answers, and an email sign-up works with no address or link in the output
  - `npm audit` before and after dropping `@nestjs/mau`, recorded here

**Deviations recorded during implementation**

- `src/contract/openapi.ts` imports the health contract too, as for every other named type
- Docs: `auth-setup.md` Step 9 (a verified sending domain) now says "with a custom domain (deferred)" instead of "before B45"

**Results (2026-12-26)**

- `npm test` 1512 passed (94 files); lint, `npx tsc --noEmit` and build clean
- E2E on `dev`, `ASSET_BASE_URL` unset: 513 of 515 passed (42 files). Both failures were in `rate-limit`, from one request that got a 404; that suite then passed three times out of three. It fits the port clash described in B26 (`phase-b26`), which isn't fixed yet
- The built server in production mode, against a throwaway Postgres in Docker:
  - no mail keys: it boots, warns once `No RESEND_API_KEY: email is off`, `/health` answers `200` with `no-store`, and an email sign-up works. The log holds no address and no link
  - refused as they should be: limits off without `IS_STAGING`, and a key without `MAIL_FROM`
  - with `IS_STAGING=true` and limits off: 12 guests in a row from one address, over the limit of 10
- **`npm audit`:** 31 findings before dropping `@nestjs/mau`, 26 after. The production set stays at 23. The note in `backend-repo-setup.md` that production had none was out of date, so it's gone
  - some of them matter for a public server: `ws` and `engine.io` (memory exhaustion, sockets), `body-parser` (denial of service), `zod` (memory, oversized input)
  - not fixed here: package updates are their own change, to do before B45d

**Review (2026-12-26)**

- Removed: an extra e2e case, "answers with the database gone". Prisma reconnects by itself, so it would have passed even with a query in the route
- D1 checked on the built server instead: 200 `/health` calls ran no SQL statement, and with Postgres stopped it still answered `200` in 1 ms, while `POST /auth/guest` failed with a safe `500`
- Fixed: the order of the new imports in `openapi.ts` and `registry.spec.ts`
- Moved to B45d: `auth-setup.md` § Step 11 says a `*.vercel.app` web app can't stay signed in. That's true without the `/api` rewrite, and wrong with it

**Test results (2026-12-26)**

- E2E on `dev`, `ASSET_BASE_URL` unset, in two halves at once: 514 passed (42 files), `rate-limit` included
- Unit: 1512 passed (94 files); lint, `npx tsc --noEmit` and build clean
- Unit coverage: 100% of the env schema, the contract and every mailer. The health controller is covered by its e2e suite. No new tests needed

## History
