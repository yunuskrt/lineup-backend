# Phase B45b — Real Client IPs

## Status

Complete

## Goals

- **One resolved client IP per request**, `src/config/client-ip.ts`: a middleware installed by `applyTrustProxy`, so it runs before Better Auth and every Nest guard
  - **From our own proxy:** `x-origin-secret` equals `PROXY_SECRET` → the client is the first address in `x-forwarded-for`
  - **Anyone else:** the client is Express's `req.ip`, with `TRUST_PROXY_HOPS` as today
  - then `x-forwarded-for` is overwritten with that single address, and `x-origin-secret` is deleted from the request
- **Every reader agrees with no change of its own:** `RateLimitGuard` and `accountTracker` (through `req.ip`), and Better Auth, which reads `x-forwarded-for` for its own limiter and `auth_sessions.ip_address`
- **`PROXY_SECRET`** in `src/config/env.schema.ts`: at least 32 characters, required in production, optional elsewhere. Unset: the header is ignored and still deleted
- **`TRUST_PROXY_HOPS=1` in production** (D2)
- **Unit tests**, `client-ip.spec.ts`:
  - the right secret takes the first forwarded address, IPv4 and IPv6
  - a wrong, missing, repeated or different-length secret falls back, without throwing
  - the right secret with no valid forwarded address falls back
  - a direct caller's made-up `x-forwarded-for` never becomes the client
  - the secret is gone from the headers afterwards, whether or not it matched
- **E2E**, `test/http/client-ip.e2e-spec.ts`, limits on:
  - two visitors through the proxy have separate `guest` limits; one visitor over the limit is refused while the other still gets in
  - a direct caller changing `x-forwarded-for` on each call is still limited
  - a guest created through the proxy has the visitor's address in `auth_sessions.ip_address`
- **Docs:** `.env.example`, `context/docs/auth-setup.md`

## Why one hop count can't work

| Path | Used for | What the server sees |
| --- | --- | --- |
| Browser → Vercel `/api` rewrite → Render | all REST | Render's caller is Vercel, for every player |
| Browser → Render | sockets now, mobile later | Render's caller is the player |

- Count for the direct path, and every web player shares Vercel's addresses. `guest` allows 10 an hour, so the eleventh new guest is locked out for everybody
- Count for the Vercel path, and a direct caller can write any address into `x-forwarded-for` and avoid every per-IP limit
- So the server has to know which path a request took. A shared secret is Vercel's documented way: its proxy sets the header on each rewrite, replacing whatever a visitor sent. Vercel also overwrites `x-forwarded-for` with the visitor's address, so with the secret present the first entry can be trusted

## Decisions

Confirmed at `/feature load` (2026-12-26), all three as proposed:

- **D1. A shared secret marks requests from our proxy**
  - it grants nothing except a believable IP: a request without it is still served, so sockets, Swagger and mobile keep working
  - alternative: refuse REST calls without it. Stricter, but it blocks mobile later
  - alternative: accept shared limits and raise them. No secret, but the limits stop protecting sign-in and guest creation
- **D2. `TRUST_PROXY_HOPS=1`, the safe side.** Render's docs don't say how many addresses it adds. If the real number is higher, direct callers share limits with each other but can't fake an address. No player's REST call uses that path until mobile exists, so measure it then
- **D3. `PROXY_SECRET` is required in production**, so forgetting it stops the boot instead of quietly locking players out

## Your part

1. **At `/feature load`:** confirm or change D1–D3
2. **At `/feature test`:** `.env` must point at `dev`
3. **At `/feature complete`:** approve the commit, merge and push
4. **For B45d and W35:** the same `PROXY_SECRET` value goes on Render and on Vercel. Generate it with `openssl rand -hex 32`

## Out of Scope

- The Vercel side: **W35 must send `x-origin-secret` on the `/api` rewrite**, from a server-only variable, never `NEXT_PUBLIC_`
- Changing any limit's value
- Per-IP limits on sockets: they are per user (B42)

## Open Questions

- **Does Render keep the first `x-forwarded-for` entry as Vercel sent it?** The docs don't say; a 2021 staff reply and a user's test on Render's feedback board suggest addresses are only appended. B45d checks it on the real server. If it's wrong, use Vercel's `x-real-ip` instead: the header name is one constant

## Notes

- Depends on: B35 (rate limits), B10 (Better Auth), B45a
- Better Auth 1.7.7 ignores an `x-forwarded-for` with more than one address, so behind two proxies it would find no IP today
- Real addresses will now be stored in `auth_sessions`: W33b's privacy page has to say so
- Constraints:
  - compare the secret in constant time (`timingSafeEqual` over equal-length digests)
  - never log the secret or an address
  - no knowledge of which client called: only "came through our proxy"
  - comments single-line, at most 50 characters; `@/` imports; no `any`
- Verification: `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm run test:e2e` on `dev`; the existing `test/http/rate-limit` suite passes unchanged

**Deviations recorded during implementation**

- The middleware also sets `req.ip` itself, not only `x-forwarded-for`. Express works `req.ip` out from the hop count, so with `TRUST_PROXY_HOPS=0` a request through our proxy would still have read as the proxy's address
- With no address known at all (the socket already closed), `x-forwarded-for` is removed rather than passed on
- `PROXY_SECRET` is required with `IS_STAGING` too, so staging tests the same path

**Results (2026-12-26)**

- `npm test` 1536 passed (95 files); lint, `npx tsc --noEmit` and build clean
- `test/http`, including the unchanged `rate-limit` suite: 24 passed
- Full e2e on `dev`, `ASSET_BASE_URL` unset, in two halves: 517 of 518 passed. The one failure was a preflight in `test/http/cors`, a suite that doesn't install this middleware; it then passed three times out of three
- **The port clash behind these random failures, reproduced:** with another program on `127.0.0.1` and our server on every interface at the same port, the request goes to the other program. Eight programs were listening inside the random port range during the run, mostly VS Code
- The built server in production mode, against a throwaway Postgres in Docker:
  - without `PROXY_SECRET` it refuses to boot
  - 12 visitors through the proxy all got in, each with their own address on the session
  - a direct caller making up 12 addresses was refused from the 11th, and its real address was stored
  - neither the secret nor an address appears in the log

**Review (2026-12-26)**

- Fixed: `client-ip.ts` used one constant both to read the visitor's address and to write the resolved one. Reading `x-real-ip` instead (Open Questions) would then have stopped Better Auth from seeing any address. They are two constants now
- Checked that the tests notice a broken rule: six one-line faults put into the middleware, one at a time, and each failed at least one unit test
- Nothing else in `src/` reads an address header
- **For W35:** a `PROXY_SECRET` that differs between Vercel and Render fails quietly, with all web players sharing one set of limits. W35 must check a stored `ip_address` after a guest sign-in through the web app

**Test results (2026-12-26)**

- E2E on `dev`, `ASSET_BASE_URL` unset, in two halves at once: 518 passed (43 files)
- Unit: 1536 passed (95 files); lint, `npx tsc --noEmit` and build clean
- Unit coverage: 100% of lines and branches in `client-ip.ts`, `proxy.ts` and the env schema. No new tests needed

## History
