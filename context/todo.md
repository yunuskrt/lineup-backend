# Lineup — Backend Build Phases

Phase IDs use the `B` prefix. Line order is build order; the current phase is the first `- [ ]` line.

Workflow per phase: `/todo current` → `/todo spec` → `/feature load <spec>` → `/feature start` → `/feature review` → `/feature test` → `/todo done` → `/feature complete`.

This todo file is for developer-side use.

**Order** (see `context/docs/build-order.md`):

1. **Gameplay on the seeded mock data:** B25–B43. Done.
2. **Real data:** B15–B22. Done in `lineup-scraper`, which loads its output into Neon; each line names the scraper phase.
3. **Release:** B26, B44, B44b, B45. B46 is optional.

## Backend (NestJS)

- [x] **Phase B01 — Repo & Scaffold**: NestJS, strict TS, eslint and prettier, `bodyParser: false` at bootstrap.
- [x] **Phase B02 — Config Module**: Zod-validated environment schema parsed at boot, failing fast on gaps.
- [x] **Phase B03 — Contract & OpenAPI**: Zod schema conventions, `PROTOCOL_VERSION`, Swagger doc at a fixed path.
- [x] **Phase B04 — Prisma & Neon**: Prisma 7 with the Neon adapter, `PrismaService`, migration workflow.
- [x] **Phase B05 — Club & Competition Schema**: competitions, seasons, clubs and club_aliases with migration.
- [x] **Phase B06 — Player & Alias Schema**: players and player_aliases, plus `pg_trgm` and `unaccent`.
- [x] **Phase B07 — Match & Lineup Schema**: matches, match_teams, match_events and lineups with migration.
- [x] **Phase B08 — Scoring & Session Schema**: memorability_scores, game_sessions, game_rounds, guesses, stats.
- [x] **Phase B09 — Seed Script**: Idempotent seed loading the web mock fixtures into a Neon dev branch.
- [x] **Phase B10 — Auth Module**: Better Auth in NestJS with email/password sign-up and sign-in.
- [x] **Phase B11 — Guest & Linking**: Anonymous plugin, guest-to-account linking, email verification.
- [x] **Phase B12 — Guards & JWT**: Route guards, session resolution and JWT issuance for the gateway.
- [x] **Phase B13 — CORS & Cookies**: Credentialed CORS, parent-domain cookie scope, bearer for mobile.
- [x] **Phase B14 — Users Module**: Profile, stats and guest-upgrade endpoints over the users schema.
- [x] **Phase B25 — Match Selector**: Stratified sampling across league, era and club for filtered retrieval.
- [x] **Phase B25b — Catalog Endpoint**: Filter options (competitions, clubs, era range) from the pool.
- [x] **Phase B27 — Name Normalization**: Unicode pipeline in `game/` with Turkish and diacritic handling.
- [x] **Phase B28 — Alias Matching**: Exact and fuzzy resolution with a tuned threshold, fully unit tested.
- [x] **Phase B29 — Squad Collision Rules**: Resolve ambiguous bare surnames within the current XI only.
- [x] **Phase B30 — Rules Engine**: Lives, turn order and round resolution state machine, pure and tested.
- [x] **Phase B31 — Server Timer Model**: Server-owned 15s rounds with timestamps and a fixed grace window.
- [x] **Phase B32 — Team Side Selection**: Server-weighted home/away pick by guessability and star power.
- [x] **Phase B33 — Solo Endpoints**: Start, guess and end-run REST endpoints validating server-side only.
- [x] **Phase B34 — Solo Persistence**: Persist sessions, rounds, guesses and the derived per-user stats.
- [x] **Phase B35 — REST Rate Limiting**: Throttler on guess and auth routes with an explained lockout.
- [x] **Phase B36 — Socket Gateway**: Socket.IO gateway with a JWT handshake and protocol version gate.
- [x] **Phase B37 — FIFO Matchmaking**: In-memory queue pairing the first two waiting clients into a room.
- [x] **Phase B38 — Duel Orchestration**: Filter coin flip, squad resolution and the alternating round loop.
- [x] **Phase B39 — Duel Events**: Typed emit and ack payloads for every state the duel screen can be in.
- [x] **Phase B40 — Disconnect Handling**: 20s reconnect window, running clock, forfeit and result routing.
- [x] **Phase B41 — Duel Persistence**: Write duel sessions, rounds, guesses and results from the gateway.
- [x] **Phase B42 — Socket Rate Limiting**: Per-connection guess throttling outside the HTTP pipeline.
- [x] **Phase B43 — Duel Integration Harness**: Two simulated clients covering win, loss, draw and forfeit.
- [x] **Phase B15 — Ingestion Harness**: Built in the scraper repo as S06.
- [x] **Phase B16 — Match Metadata Ingest**: Built in the scraper repo as S07.
- [x] **Phase B17 — Entity Resolution**: Built in the scraper repo as S08 (clubs, matches, players) and S12 (aliases).
- [x] **Phase B19 — Memorability Engine**: Built in the scraper repo as S10.
- [x] **Phase B20 — Lineup Ingest**: Built in the scraper repo as S11.
- [x] **Phase B21 — Guessability Gate**: Built in the scraper repo as S13.
- [x] **Phase B22 — Pool QA Report**: Built in the scraper repo, inside the S19 dashboard.
- [ ] **Phase B26 — Indexes & Performance**: Measure the pool query, which reloads every match per solo start, on real data; cache or index it.
- [ ] **Phase B44 — Observability**: Sentry, structured logs, health checks and draw-rate instrumentation.
- [ ] **Phase B44b — Account Basics**: Account deletion. Password reset waits for a custom domain (Deferred).
- [ ] **Phase B45 — Deployment**: No custom domain: `COOKIE_DOMAIN` unset, `WEB_APP_URL` on Vercel, real client IPs behind the web proxy. Email off without a key: `RESEND_API_KEY` optional in production, `MAIL_FROM` required only with it, and a no-op mailer that logs no address or link. Host with `migrate deploy` before start, staging env, `production` data load with its own public `images` bucket and `ASSET_BASE_URL` pointing at it (real crests, photos and logos shown), unsaved games flushed on shutdown.
- [ ] **Phase B46 — Redis Swap**: Move queue, sessions and rate limits to Upstash behind the same interfaces. Optional: only for a second instance.

---

## Prerequisite

- [x] **Phase P01 — Data Provider Trial**: Done in the scraper repo as S02. The 2000–01 to 2025–26 range holds.

---

## Dropped

- **B18 Cultural Footprint Signal** (2026-10-27, scraper S09): Wikipedia isn't part of the pipeline; scores come from match data.

---

## Deferred

Not phases yet — promoted into a part above only when scoped.

- Custom domain and password reset (user, 2026-12-26: launch without a domain): `COOKIE_DOMAIN`, a verified Resend domain, password reset by email. The move signs everyone out once, and guests lose their history
- Monetization: Pro subscription, RevenueCat entitlements
- Compliance: minors and COPPA decision
- Leaderboards, friend invites and private lobbies, ranked ELO, daily challenge, achievements
- Pro solo features: exact match selection, archive browse, practice mode, full post-game review
- Social sharing, push notifications, spectating
