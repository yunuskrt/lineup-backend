# Fix — Security Updates and Random E2E Failures

Checklist step 16. Branch: `fix/security-updates`.

## Status

Complete

## Summary

- 23 findings from `npm audit --omit=dev` (2026-12-27). **19 go away with updates inside the current major versions. 4 stay**, all inside the Prisma command-line tool (D1)
- **Two of them let anyone crash our server with one request, without signing in.** Reproduced on a local copy of the current code. A crash loses every game in play
- **No database migration**, so `production` isn't touched
- The random e2e failures are a local port clash, now proven, with a small fix in the tests

## Goals

- **Update these packages**, with plain `npm install` and `npm audit fix`, never `--force`:

  | Package | From | To |
  | --- | --- | --- |
  | `better-auth` (pinned) | 1.7.7 | 1.7.32 |
  | `prisma`, `@prisma/client`, `@prisma/adapter-pg` (pinned) | 7.10.0 | 7.10.1 |
  | `@nestjs/common`, `core`, `platform-express`, `platform-socket.io`, `websockets`, `testing` | 12.1.2 / 12.2.0 | 12.7.6 |
  | `@nestjs/swagger` | 12.0.2 | 12.2.0 |
  | `zod` | 4.6.5 | 4.6.7 |
  | `vitest`, `@vitest/coverage-v8` | 4.1.11 | 4.1.12 |
  | Indirect: `body-parser` 2.4.0, `engine.io` 6.6.13, `ws` 8.23.4, `express` 5.3.0, `multer` 2.5.0, `qs` 6.17.2, `vite` 8.4.6, `cross-spawn` 7.1.2 and the rest | | via the lockfile |

- **Regression tests** for the two crashes, `test/http/crash-safety.e2e-spec.ts`: send each bad request, then expect `GET /health` to answer
- **E2E ports:** the suites that call `app.init()` and let supertest open a port call `app.listen(0, '127.0.0.1')` instead, as `health` and `client-ip` already do. `player-directory` calls `app.listen(0)` and gets the address too
- **E2E setup:** `test/vitest.e2e.setup.ts` drops `ASSET_BASE_URL`. With it set in `.env`, the profile suite fails every time, not at random
- `npm audit --omit=dev` ends with only the 4 findings in D1
- **Added at approval (2026-12-27):**
  - a clean `npm ci` shows no `EBADENGINE` warning, and `engines` in `package.json` matches what the updated packages need
  - before the merge, the user tests the real web app on this branch: guest play, sign-up, a solo run, and a duel in two browsers

## Which findings matter

### Can affect the public server (5)

| Package | What an attacker can do | Checked |
| --- | --- | --- |
| `engine.io` | Send a broken upgrade request and drop the connection: **the process exits**. A second bug fills memory through many tiny chunks | Crash reproduced. The memory bug was not tested |
| `body-parser` | Send a gzip body with extra bytes after it: **the process exits** | Crash reproduced on `POST /auth/sign-in` |
| `ws` | Open a socket and send pings without reading the answers, until memory runs out. The JWT is checked after the socket opens, so no sign-in is needed | From the code and the advisory, not tested |
| `socket.io-adapter` | Listed only because it contains `ws` | Same fix |
| `zod` | Send a huge array of wrong values. Our 16 KB limit on bodies and socket messages keeps this small | Worst case about 12 ms and 8 MB, the same before and after the update |

### In the server, but the weak part is never used (6)

| Package | Why it doesn't reach us |
| --- | --- |
| `better-auth` | The bug is in the phone number plugin. We use email and password, `anonymous`, `jwt` and `bearer` |
| `multer`, and `@nestjs/platform-express` through it | We have no file uploads |
| `qs` | The bug is in writing query strings in one special format. The server only reads them |
| `es-toolkit`, and `@nestjs/swagger` through it | The bug is in `template()`, which Swagger doesn't call |

### Development tools only (12)

npm lists them under `--omit=dev` because `better-auth` and `@prisma/client` name `vitest` and `prisma` as optional companions. The running server loads none of them.

- **Tests:** `vitest`, `@vitest/mocker`, `@vitest/coverage-v8`, `vite`, `semver`. The critical `vite` finding needs its dev server open to a network, and we never run that server
- **Nest CLI:** `fast-uri`
- **Prisma CLI:** `prisma`, `@prisma/config`, `deepmerge-ts`, `effect`, `mysql2`, `cross-spawn`. The critical `cross-spawn` finding is Windows only

## Small or major

- **No direct dependency changes major version.** `better-auth` (25 patch releases) and NestJS (up to 6 minor releases) are the two big steps
- **`better-auth`:** none of the "action required" notes from 1.7.8 to 1.7.32 apply to our setup. Still the part to test most, because sign-in depends on it
- **NestJS:** the notes list new default limits and stricter behaviour, mostly for uploads, microservices and pipes we don't use. The middleware path rules changed, and `OriginCheckMiddleware` uses `*path`, so the CORS and origin suites matter here
- **Indirect packages that do change major version**, pulled in by their parents: `deepmerge-ts` 7 → 8, `content-type` 1 → 2, `content-disposition` 1 → 2, `argparse` 2 → 3. Our code imports none of them
- **Good side effect:** a broken gzip body gets `400 invalid_input`. Today it gets a 500

## Database

**No migration is needed for `better-auth` or Prisma.**

- Both `better-auth` versions were asked which tables and columns they expect with our plugins: the two answers are identical
- The full e2e suite passed on `dev` with the new packages and today's tables, sign-up, guest upgrade and tokens included
- On the branch, `npx prisma migrate status` on `dev` must say it is up to date, and `prisma/` must have no changes

## The random e2e failures

- **Cause:** supertest opens a random port on every network interface. macOS may pick a port that another program, such as VS Code, already holds on `127.0.0.1`. The test then talks to that program
- **Proof:** with 1,024 local ports held by another program, 14 of 63 tests failed in the guest, bearer, session-guard and `test/http` suites. With the fix below, all 63 passed under the same conditions
- **Fix:** open the port on `127.0.0.1` only. In 6,000 tries the system never picked a taken port that way, against 855 times the current way
- Only tests change. The real server uses a fixed port

## Decisions

Confirmed (2026-12-27), all three as proposed:

- **D1. Leave 4 findings for later:** `effect`, `mysql2`, and `prisma` and `@prisma/config`, which are listed because of them
  - Prisma 7.10.1 fixes neither, and npm's only offer is Prisma 8, a major version
  - they sit in the command-line tool that runs migrations. It reads only our own config, and we don't use MySQL
  - alternative: force newer copies with `overrides` in `package.json`. The audit then shows 0, but we'd run untested parts inside the tool that changes `production`. Not recommended
  - look again when Prisma 7 gets a new release, or plan Prisma 8 as its own task after launch
- **D2. Update all NestJS packages together**, not only the two in the audit. Otherwise `platform-express` would be 12.7.6 next to a 12.1.2 core
- **D3. Fix the ports in the suites**, 22 of them, one line each
  - alternative: change how Node opens ports in the setup file. One place, but it hides a trick inside every test

Also for later: `vitest` 5 and `vite-tsconfig-paths`, which Vite now calls unnecessary. Neither is a security matter.

## How it is checked

1. **Unit tests**, lint, types and `npm run build`
2. **E2E on `dev`**, the whole suite twice, without my port workaround. First check that `.env` points at `dev`
3. **Ports:** the auth and `test/http` suites again, with 1,024 local ports held
4. **The real build**, started locally: both crash requests, then `/health`. Also `SIGTERM` still saves a run and exits with code 0 (B45c)
5. **Sign-in across the update:** a guest and an account created on the old version stay signed in on the new one, get a gateway token and connect to a duel
6. **`npm audit --omit=dev`**, and `npx prisma migrate status` on `dev`

`production` is never used. Undoing the update is reverting one commit, because no data changes.

## Notes

**Deviations recorded during implementation**

- **`engines` changed** from `>=22.12.0 <23` to `>=22.22.3 <23`. The old range was already too wide before this update: `@thallesp/nestjs-better-auth` needs Node 22.22.1, and the Nest CLI's tools need 22.22.3. B45a's spec names the old range
- **`player-directory`** also names `127.0.0.1` in its own raw request, because the server no longer listens on every interface

**Results** (2026-12-27, on the branch)

- **Audit:** 23 findings before, 4 after, the ones in D1
- **Clean `npm ci`** on Node 22.22.3: no `EBADENGINE`. All 349 packages with a Node rule accept the whole new range
- **Unit tests** 1565, lint, types and build pass
- **E2E on `dev`:** 521 of 521, twice in a row, with `ASSET_BASE_URL` set in `.env` and no port workaround. With 1,024 local ports held, the auth and `test/http` suites pass, 132 of 132
- **Crash tests:** both fail with the old packages and pass with the new ones. The real build also survives both requests
- **Sign-in across the update:** a guest and an account made on the old version stayed signed in by cookie and by bearer token, and played a duel against each other, one over polling and one over WebSocket. The old password works
- **Shutdown (B45c):** `SIGTERM` saves the run in play and exits with code 0
- **Database:** `prisma migrate status` on `dev` says up to date, and `prisma/` is unchanged. `production` was never used
- **API document:** the same before and after, so the clients have nothing to change

- **The real web app** (by the user, 2026-12-27): `lineup-web` in real browsers against this branch, on `dev`. All passed, with no unexpected errors:
  - guest play and a reload, sign-up, sign-out, a wrong password, sign-in
  - a full solo run, and a guest upgrade that kept its history
  - a full duel in two browsers, with a reload in the middle

**Not tested**

- **The two memory bugs, in `ws` and in `engine.io`.** They were not reproduced before or after. Both packages were only updated to versions that their advisories list as fixed (`ws` 8.23.4, `engine.io` 6.6.13)
- **Private rooms in the browser.** The e2e suites cover them
- Anything on Render: that is B45d
