# Phase B26 — Indexes & Performance

## Status

Complete

## Goals

- **Shared cache helper**, `src/common/timed-cache.ts`: `TimedCache<T>`, plain TypeScript, no NestJS (D3)
  - built from a `Clock`, a lifetime in ms and a `build: () => Promise<T>`; one method, `get(): Promise<T>`
  - one build at a time: concurrent callers wait on the same one
  - a failed build keeps nothing, and the next call retries
  - the age counts from the start of the build, as the overview and the archive do today
- **Pool cache**, `src/matches/match-selector.service.ts`:
  - `candidates()` answers from a `TimedCache`, so `select`, `check`, `filterOptions`, the overview and the archive all share one pool
  - it returns `readonly PoolCandidate[]`, since callers now share the array
  - `isPlayable()` stays a fresh query: one match, 5 ms of CPU
  - the constructor gains `CLOCK`; `MatchesModule` provides `SYSTEM_CLOCK`
- **One lifetime**, `CATALOG_TTL_MS` (D2), used by the pool, `CatalogService.overview()` and `ArchiveService`. It replaces `OVERVIEW_TTL_MS` and `ARCHIVE_TTL_MS`, and both services move to `TimedCache`
- **Player directory**, `src/catalog/player-directory.service.ts`: `BROTLI_QUALITY` 11 → 9 (D4)
- **No new index and no migration** (D1)
- **Unit tests:**
  - `timed-cache.spec.ts`: a hit inside the lifetime; a rebuild at its end; one build for concurrent calls; a failed build keeps nothing
  - `match-selector.service.spec.ts`: two `select` calls and a `check` run one pool query; a rebuild after the lifetime; `isPlayable` always queries
  - the overview and archive cache cases keep passing on the new constant
- **E2E:** the five suites that construct `MatchSelectorService` pass a clock (`test/catalog/overview`, `archive` and `catalog`, `test/matches/selector`, `test/solo/exact-match`)
- **Measured under Render's limits**, before and after (see Measurements)
- **Docs:** `context/api-contract.md`: the freshness lines of `CatalogOverview` and `ArchivePage`

## Baseline

Measured 2026-12-26 on `ingest`, SELECTs only, from a Mac (median round trip to Neon 45 ms). CPU is what matters on Render: at 0.1 CPU, 100 ms of CPU takes at least 1 s, and a Render core may be slower than this one.

| Work | When it runs today | Wall | CPU |
| --- | --- | --- | --- |
| Pool read, `candidates()` | every solo start, filter submit, duel match pick, room creation, `filterOptions` | 270–570 ms, first 1,560 ms | 70–130 ms, first 305 ms |
| `selectFrom` over the pool | every pick | 0.25 ms | 0.25 ms |
| `isPlayable` | exact match start | 107 ms | 5 ms |
| `filterOptions` | each call | 476 ms | 100 ms, mostly the pool |
| Overview build | every 5 minutes with traffic | 1,300 ms | 343 ms |
| Archive build | every 5 minutes with traffic | 950 ms | 183 ms |
| Directory build | first request after a boot, or a data change | 1,960 ms | 1,386 ms |
| Directory, unchanged | each call | 60 ms | 2 ms |
| Boot, built server | every deploy and every wake | about 2 s | 1,340 ms |

- The pool: 1,924 matches of 1,925, about 410 KB as JSON
- Memory: 293 MB RSS after boot, of 512 MB. macOS and Linux count differently, so the container figure decides
- The same pool as one SQL query: 81 ms in Postgres with today's indexes

## Decisions

Confirmed at `/feature load` (2026-12-26), all five as proposed. **D2 and D5 changed at `/feature test`**, see Notes:

- **D1. Cache the pool; add no index**
  - the pool reads nearly every row: 1,924 of 1,925 matches pass. `matches`, `memorability_scores` and `seasons` are scanned whole in under 1 ms each, and an index can't beat that
  - the `match_teams` and `lineups` lookups already use their unique indexes
  - the cost is building the rows in Node, which an index doesn't touch
  - rejected: one raw SQL query. It takes about 35 ms of CPU instead of 70–130, but still runs on every start, and it would write the pool's rules a second time beside `poolWhere`
- **D2. The lifetime is 1 hour, not 5 minutes**
  - the data changes only when the scraper loads it, which is rare and by hand. Rebuilding every 5 minutes would spend about 0.5 s of CPU, or 5 s at 0.1 CPU, while duels are running
  - a restart shows new data at once, so restarting the Render service becomes a step after each load
  - the overview and the archive are built over the cached pool, so without a restart they can be up to 2 hours behind
  - alternative: keep 5 minutes. Fresher, but it pays that cost all day
- **D3. One helper instead of a third copy.** `CatalogService` and `ArchiveService` hold the same cache code today, and the selector would be the third. It touches two working services, whose cache tests already pin the behaviour
  - alternative: copy it once more and leave them alone
- **D4. Brotli 9 for the directory.** R5 measured the real body on `ingest`: quality 11 is 193,083 bytes in 1,188 ms, quality 9 is 211,528 bytes in 35 ms. That's 9.5% more to download, once per data change for each player, to save most of the build
  - R5 kept 11 because the build ran once per data change, off the event loop. On Render it runs after every wake, and the thread pool shares the same 0.1 CPU
- **D5. Nothing is built at boot.** The home page asks for the overview, which fills the pool cache before anyone starts a game. Building at boot would compete with the request that woke the server

## Measurements

Run the built server in a container limited to `--cpus=0.1 --memory=512m`, against `ingest`, `GET` calls only. Use throwaway scripts and commit nothing. Before and after the change, record:

- boot to the first `200`, and memory after boot
- the first and second `GET /catalog/overview`, `/catalog/filter-options` and `/catalog/matches`
- the pool read, cold and cached, in process: a solo start over HTTP needs a user, and none is written to `ingest`
- the first `GET /catalog/players` build, in process for the same reason, and peak memory during it
- **event-loop delay while each cache builds.** A guess's receipt time is read on this loop, so a stall longer than the 400 ms grace window can cost a duel player a life. If a build still stalls it that long, record it and raise it before `/feature complete`

## Your part

1. **At `/feature load`:** confirm or change D1–D5. D2 is the one that changes how you work
2. **At `/feature test`:**
   - start Docker Desktop (it wasn't running on 2026-12-26)
   - `.env` points at `ingest` today. Switch it to `dev` for the e2e run, then back for the measurements. You edit `.env` yourself
3. **At `/feature complete`:** approve the commit, the merge and the push, and the tick in `todo.md`
4. **Afterwards, required now that caches never expire:** add "restart the Render service" after the data load in `lineup-web/context/docs/deployment-checklist.md`

## Out of Scope

- The health check, shutdown flush, sleep behaviour and a faster boot: B45. The boot time measured here feeds it
- Redis or a second instance: B46
- Pool thresholds and stratification: unchanged

## Notes

- Scope: caching what is already read, one compression setting, and measurements. No route, payload or game rule changes, so no `PROTOCOL_VERSION` bump
- Depends on: B25 (selector), R5 (directory), R7 (overview), R12 (archive)
- **Why:** the backend runs on Render's free plan: 0.1 CPU, 512 MB, one instance, asleep after 15 minutes without traffic. Every wake starts with empty caches
- **Accepted edge:** a match that a load removes or breaks can still be offered until a restart. The squad loader then refuses it, and the player sees an error. A restart after the load avoids it
- Constraints:
  - HC 2 and HC 20: the cache holds `PoolCandidate` only (ids and the season start), never a lineup or a score
  - HC 6: the cache is safe to lose
  - comments single-line, at most 50 characters; `@/` imports
  - on `ingest`, SELECTs only, and never an e2e suite; never touch `production`
- Verification:
  - `npm test`, `npm run lint`, `npm run build`, `npx tsc --noEmit`
  - `npm run test:e2e` on `dev`
  - the before and after numbers, recorded here

**Deviations recorded during implementation**

- `CATALOG_TTL_MS` lives in `src/common/timed-cache.ts`, beside the helper, since both `src/matches/` and `src/catalog/` read it
- `test/catalog/overview.e2e-spec.ts`: one helper now takes a `readonly` list, because `candidates()` returns one
- `test/duel/socket-client.ts`: `removeGuests` retries for 10 s, not Vitest's default 1 s. The duel suite's early cases leave duels running, which save 20 s later when the reconnect window closes. The cached pool makes the suite about 4 s faster, so its cleanup now meets those saves: 1,022 ms on this branch, 609 ms on `main`
- **D2 changed at `/feature test` (user, 2026-12-26):** caches are kept until the server restarts, not for an hour. The measurements showed each rebuild freezing the server for seconds, and hourly rebuilds would land in duels. `CATALOG_TTL_MS` and `TimedCache` are gone: `src/common/cached.ts` holds `Cached<T>`, which builds once and needs no clock, so `CLOCK` left the selector, the overview, the archive and their e2e suites
- **D5 changed with it:** `CatalogWarmupService` (`src/catalog/`) builds everything right after the server starts listening, one by one: overview (with the pool), filter options, directory, archive. A failed build is logged by kind and built on request instead
- **Added:** `filterOptions()` is kept in memory too. It still froze the server for 450–900 ms a call over the cached pool
- The overview's "Showcase back on" log is gone: a finished overview is never rebuilt

**Results so far (2026-12-26)**

- `npm test` 1497 passed (93 files); lint, build and `npx tsc --noEmit` clean
- Built `main` and this branch, over HTTP on `ingest`, `GET` only, on the Mac with no CPU limit. The overview, filter options and first archive page are byte for byte the same in both:

| Call | Before | After |
| --- | --- | --- |
| `/catalog/overview`, first | 2,025 ms, 580 ms CPU | 1,682 ms, 500 ms CPU |
| `/catalog/filter-options`, each | 370–1,070 ms, about 100 ms CPU | 50–56 ms, about 15 ms CPU |
| `/catalog/matches`, first | 1,021 ms, 410 ms CPU | 688 ms, 140 ms CPU |

- **Still to do at `/feature test`:** the e2e suites on `dev`, and everything under Measurements (the Docker limits, the directory build, the event-loop delay)

**Review (2026-12-26)**

- Fixed: the comment on `CATALOG_TTL_MS` now says the overview and the archive can lag by two lifetimes; `context/api-contract.md` says `FilterOptions` can be an hour old, since it used to be read fresh
- Accepted: a pool read before the data is loaded is kept until a restart, even an empty one. Load first, then start or restart the server. The same goes for `npm run db:seed` with a dev server running
- Afterwards, in the web: `backend-requests.md` § R7 and R8 still promise new data within 5 minutes

**Test results (2026-12-26)**

- E2E on `dev`, `ASSET_BASE_URL` unset: 512 passed (41 files). Unit: 1497 passed. `npx tsc --noEmit` and lint clean
- Unit coverage: 100% of lines in every changed service and in `timed-cache.ts`. No new tests needed
- With `ASSET_BASE_URL` set in `.env`, one `test/users/profile` case fails: it expects no crest URL. Not from this phase
- **An existing weakness in the e2e setup, not from this phase:** now and then a request gets an empty 404, a hang-up or no data (seen in `rate-limit` and `practice`). Supertest opens a random port on every interface; if another program, such as VS Code, listens on the same port on `127.0.0.1`, macOS sends the request there. Reproduced outside the suites. Listening on `127.0.0.1` in every suite, as `DuelHarness` does, would fix it: a separate fix

**Measured under Render's limits (2026-12-26)**

The built server in Docker at 0.1 CPU and 512 MB, `NODE_ENV=production`. Not `ingest`, as planned: a throwaway Postgres 17 with made-up data of the same size (1,924 matches, 42,328 starters, 3,787 players, 9,468 aliases), so solo starts could be measured and nothing was written to a real branch. One run of `main`, two of this branch. Docker on a Mac only approximates Render's CPU. "Freeze" is the longest wait another request saw meanwhile.

| Step | `main`: time | freeze | This branch: time | freeze |
| --- | --- | --- | --- | --- |
| Solo start | 2.0–3.8 s | 1.0–3.1 s | 0.4–0.9 s | 0.1–0.3 s |
| Filter options, each | 3.9–5.2 s | 1.6–3.8 s | 0.3–0.6 s | 0.1–0.4 s |
| Overview, first | 26.0 s | 7.4 s | 17.2–22.1 s | 6.8–7.3 s |
| Archive, first | 9.4 s | 5.3 s | 4.4–7.6 s | 2.7–6.3 s |
| Directory, first | 62.0 s | 6.8 s | 12.4–14.7 s | 5.4–8.2 s |
| Boot to first `200` | 59.7 s | | 58.6–60.0 s | |

- Peak memory: 246 MB on `main`, 231–266 MB here, of 512 MB. No out-of-memory kill
- Boot takes 53–54 s with the packages on Docker's own disk, and 1.6 s with a full CPU. For B45
- **Over the limit, settled below:** each first build still freezes the server far longer than the 400 ms grace window. With D2, the pool, overview and archive are rebuilt every hour, possibly during a duel. With D5, the directory and the archive are built on their first request after a wake, possibly during a duel too

**After the change to D2 and D5 (2026-12-26)**

Same setup, two runs of the final code. Nothing measured after the warm-up freezes the server past the 400 ms grace window.

| Step, after the warm-up | Time | Freeze |
| --- | --- | --- |
| Solo start | 0.1–1.1 s | up to 0.3 s |
| Filter options | under 0.1 s | up to 0.27 s |
| Overview | under 0.01 s | none |
| Archive | 0.3 s | 0.2 s |
| Directory | 0.1–0.2 s | under 0.1 s |
| Guest sign-up | 0.1–0.8 s | up to 0.38 s |

- **The warm-up takes about 40 s after the first `200`, with freezes up to 6.8 s.** The first visitor's overview takes 14–16 s. A duel started in those 40 s can still be hit
- Boot to the first `200`: 68–70 s in these runs. With the warm-up, a sleeping server needs nearly two minutes to be fully ready. For B45
- Email sign-up takes about 4 s and sign-in 2.4–2.8 s (password hashing), with freezes up to 0.3 s
- Peak memory: 228–277 MB of 512 MB
- Final code: 1500 unit tests and 512 e2e tests on `dev` (`ASSET_BASE_URL` unset) passed; lint, build and `npx tsc --noEmit` clean

## History
