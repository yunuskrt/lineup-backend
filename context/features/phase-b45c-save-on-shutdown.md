# Phase B45c — Save Games on Shutdown

## Status

Not Started

## Goals

- **The database closes last**, `src/prisma/prisma.service.ts`: `$disconnect` moves from `onModuleDestroy` to `onApplicationShutdown`. Today it can close while a save is still running
- **Finished duels**, `src/duel/duel-persistence.service.ts`: `beforeApplicationShutdown` waits for saves already running, then tries everything still pending once more
  - `saving` becomes a map of id → promise, so a running save can be waited for and is still never sent twice
- **Solo runs**, `src/solo/solo.service.ts`: a `saveAll()`, called from `SoloModule.beforeApplicationShutdown`
  - a finished run that isn't saved yet is saved
  - a run in play is ended as a quit and saved, as starting a new run already does (D1)
  - offers with no side picked and practice runs are dropped, as always
- **Duels in play**, `src/duel/duel-play.service.ts`: in `beforeApplicationShutdown`, both players get an `error` event, `server_error`, "The server restarted, so this duel doesn't count.", and the room closes with nothing saved (D2)
- **Time limit:** each save step stops waiting after `SHUTDOWN_SAVE_MS` = 20 s. Render kills the process 30 s after `SIGTERM`
- **One log line** when done: how many runs and duels were saved, not saved, and dropped. Counts only
- **Clean exit**, `src/main.ts`: `enableShutdownHooks` with `useProcessExit`, so the process ends with code 0 rather than by its own signal
- **Unit tests**, with a stubbed Prisma:
  - duels: waits for a running save; retries a pending one; a save that never answers doesn't hold the shutdown past the limit
  - solo: in play → saved once as `quit`; over and unsaved → saved unchanged; already saved, practice and offers → no write; one failed save doesn't stop the rest
  - duels in play: both seats get the event, and `record` is never called
- **E2E**, `test/duel/shutdown.e2e-spec.ts`, using `app.close()`:
  - a solo run in play is in the player's history as `quit` afterwards
  - a duel that finished just before the close is saved for both players
  - a duel in play leaves no session row and no stats

## Decisions

Proposed, confirm at `/feature load`:

- **D1. A solo run in play is saved as a quit.** The player keeps the names they found, and the daily cap still counts the run after a restart
  - a deploy or restart therefore shows up as a quit the player didn't choose
  - alternative: drop it. The run then vanishes from the history
- **D2. A duel in play counts for nobody.** Neither player caused it, so no win, loss or draw is fair
  - alternative: save it as a draw. It keeps the history, but a player about to lose gets a draw, and it inflates the draw rate that B44 measures
- **D3. Nothing survives a restart.** Restoring games into the new process needs shared storage: B46

## When this runs

- **A deploy or a manual restart:** Render sends `SIGTERM`, 60 s after the new server takes over in a deploy. During that minute, new requests already reach the new server, which doesn't know the old one's games
- **Going to sleep:** only after 15 minutes without a request or a socket message. A connected player answers a ping every 10 s, so a duel or a queue keeps the server awake
- **At any moment:** Render says it may restart a free service whenever it wants
- **Not covered:** a crash or a kill for using too much memory. Games in play are lost then, and so is any finished duel still waiting for a retry

## Your part

1. **At `/feature load`:** confirm or change D1–D3. D2 is a game rule, so it matters most
2. **At `/feature test`:** `.env` must point at `dev`
3. **At `/feature complete`:** approve the commit, merge and push

## Out of Scope

- Refusing new games while shutting down: the window is a second or two
- Restoring games after a restart: B46
- Any web change. The web shows a server error during a duel, and already handles a reconnect that finds no duel. W35's checks should include one restart mid-duel

## Notes

- Depends on: B34 (solo saves), B41 (duel saves), B40 (reconnect)
- **Nest's order**, read in the installed 12.x code: every `onModuleDestroy`, then every `beforeApplicationShutdown`, then sockets and HTTP close, then every `onApplicationShutdown`. Each step waits for the one before. Saves in the second step therefore always have a database, and so do requests that are still finishing
- Existing timers are cleared in `onModuleDestroy`, so no round can expire during the save
- Both saves are already safe to repeat: a second write of the same id is read as "already saved"
- Existing e2e suites close the app with runs still open. Those will now be saved, or fail to save if the suite deleted the user first. Check each cleanup, and expect to delete users after closing
- Constraints:
  - HC 2: no squad, name or guess in a log line
  - HC 9: ending a run at shutdown never takes a life
  - the `error` event already exists, so no `PROTOCOL_VERSION` bump
  - comments single-line, at most 50 characters; `@/` imports; no `any`
- Verification:
  - `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm run test:e2e` on `dev`
  - the built server on `dev`: start a solo run, send `SIGTERM`, and check the exit code, the time taken, the log line and the saved run

## History
