# Phase B44b — Account Deletion

## Status

Complete

## Goals

- **Migration `account_deletion`**, `prisma/schema.prisma`: `game_participants.user_id` becomes nullable. A null means "a deleted player" (D1)
  - the foreign key stays `ON DELETE RESTRICT`, so a user can only be deleted by code that has dealt with their games first
- **Deletion**, `src/account/account-deletion.service.ts`, in a new `AccountModule` that imports `AuthModule`, `SoloModule` and `DuelModule` (as `ShutdownModule` does). One transaction:
  1. lock the user row (`FOR UPDATE`), so a game being saved finishes first
  2. delete the user's solo sessions; participants, rounds and guesses cascade
  3. in the user's duels, replace the text of their own guesses with `-` and set their `user_id` to null (D1)
  4. delete the user; sign-in sessions, the password and the stats cascade
- **Games in play**, right after the transaction, in memory (D4):
  - solo: every offer and run of the user is dropped, including finished ones not saved yet
  - queue, filter window or open private room: left, as when a connection closes
  - duel in play: forfeited, so the opponent gets `finished` with `forfeit_win`
  - the socket is disconnected
- **Saves that meet a deleted user** (`DuelPersistenceService`, `SoloPersistenceService`): each save first locks its users with `FOR KEY SHARE`, in id order, and sees who still exists
  - duel: saved, with a null `user_id`, `-` as guess text and no stats for the deleted seat. The other seat is saved as usual
  - solo: dropped and treated as done
  - today such a save fails and is retried every 60 s for ever, with a Sentry report each time (left open by B41)
- **Endpoint**, `POST /auth/delete-account`, in a guarded `src/account/account.controller.ts` (D2, D3). See Contract
  - the user comes from the session, never from the body
  - `deleteAccount` in `src/common/rate-limits.ts`: 5 per 15 minutes per user, because it checks a password
- **Daily clean-up**, `src/account/account-cleanup.service.ts`: once after the warm-up, then every 24 h (D5)
  - deletes guests with no games, no unexpired session, and created more than 24 h ago
  - deletes expired rows of `auth_sessions`, which hold IP addresses
  - one log line with the two counts. A failure is logged and reported, and never stops the server
- **Contract**: `DeleteAccountRequest` in `src/contract/auth.ts`, the OpenAPI document, and `context/api-contract.md` (new row 22, request type, errors per call)
- **Unit tests**, with a stubbed Prisma: password rules per kind of user; nothing in memory is touched when the transaction fails; each live state is ended; both saves with a missing user; the clean-up's failure path
- **E2E**, `test/account/`:
  - a registered player with solo runs and duels deletes the account. No row holds their id, email, handle or typed text. The opponent's history, found counts and stats are identical before and after
  - a guest deletes without a password
  - wrong or missing password: nothing changes and the session still works
  - afterwards: the old cookie, bearer token and duel token are all refused, and the same email and handle can sign up again
  - deleting mid-duel: the opponent wins, and the duel is saved once
  - deleting while the user's last game is being saved: no error and no leftover row
  - clean-up: an old unused guest goes; one with a game, with a live session, or created today stays

## Decisions

Confirmed at `/feature load` (2026-12-27), all five as proposed:

- **D1. Solo games are deleted; duels stay without the player.** A duel is also the opponent's history, and deleting it would change their record. What stays is a seat with lives, result and timings, and no link to a person
  - typed guesses are blanked because a player can type anything, including a name or an email
  - alternative: delete the duels too. Simpler, but the opponent loses games from their history while their win and loss counts stay
- **D2. Guests can delete too.** A guest also has stored data (IP address, games), so the same button works for everyone
  - alternative: registered accounts only. A guest's data then stays after they leave
- **D3. A registered player confirms with their password; a guest only confirms on screen.** This protects an account left open on a shared computer
  - deletion is immediate and final: no waiting period, and no confirmation email, since email is off until there is a domain
  - without password reset, someone who forgot their password can't delete the account themselves. You would do it by hand on request
  - alternative: no password for anyone. Easier, but anyone at an open browser can erase the account
- **D4. Deleting during a duel counts as a forfeit.** The opponent wins, exactly as when a player leaves
  - alternative: refuse until the duel is over
- **D5. Only guests who never played are cleaned up.** A guest's cookie lasts 30 days from its last renewal. After that nobody can get back in, so the row is useless
  - guests with games are kept: their duels belong to opponents too, and once their sessions are gone, a random handle is all that identifies them
  - alternative: also delete guests with games once their session has expired

## Contract

`POST /auth/delete-account`. Additive, so `PROTOCOL_VERSION` stays 1.

| | |
| --- | --- |
| Request | `DeleteAccountRequest` = `{ password?: string }`. Required for a registered account, ignored for a guest. A guest sends `{}` |
| Success | `data: null`, and the session cookie is cleared. A mobile client discards its bearer token |
| `unauthorized` | No session |
| `invalid_input` | Password missing or wrong: "That password is incorrect." |
| `rate_limited` | With `retryAfterMs` |

- A wrong password is `invalid_input`, not `unauthorized` as in sign-in. Here a 401 must mean only "you are signed out", because the web reacts to it by dropping the session
- An open duel socket is closed by the server

## Your part

1. **At `/feature load`:** done, D1–D5 confirmed
2. **At `/feature test`:** `.env` must point at `dev`
3. **At `/feature complete`:** approve the commit, merge and push, then start a Manual Deploy on staging. Render applies the migration there
4. **Staging check:** delete a test account in the middle of a duel and look at the opponent's result. The steps come with the phase
5. **Neon `ingest`:** apply the migration there too, before the scraper's next run
6. **Scraper:** copy `schema.prisma` into `lineup-scraper` before its next load. Until then its `db:check` stops on the difference. Its content tables don't change

Production gets the migration with checklist step 34.

## Out of Scope

- Password reset and any email: waits for the custom domain (Deferred)
- The button, the confirmation screen and the privacy page: web W33b
- Clearing the test data from production: checklist step 37c, a separate script
- Exporting one's data; changing email, handle or password

## Notes

- Depends on: B10–B13 (auth), B34 and B41 (saves), B40 (forfeit), R6 (rooms), B44 (reports)
- **Database first, memory second.** If the transaction fails, the player keeps the account and the duel. Once it commits, no request or handshake of that user is accepted, so nothing new can start between the two steps
- `(session_id, user_id)` stays unique. Postgres treats nulls as different, so a duel whose two players are both deleted is still valid
- `-` satisfies the CHECK on `guesses.text` (trimmed, 1–64 characters). Outcomes and `player_id` don't change, so found counts and the draw-rate query stay right
- Better Auth's own delete routes stay disabled: they know nothing about games
- The migration is safe under the older code still running during a deploy, which always writes a `user_id`. Going back to that older code after a deletion is only safe where it doesn't read `user_id`; check this before any rollback
- The free server sleeps, so in practice the clean-up runs at most starts and rarely on its 24 h timer. Both statements must be safe to repeat
- **For the privacy page (hand over to the web session):** traces remain for a short time after a deletion. Neon's Free plan keeps up to 6 hours of restore history, and Render keeps logs for 7 days
- **Deviations recorded during implementation:**
  - leaving live duels is its own small `src/duel/duel-exit.service.ts`, plus `DuelPlayService.leave`: a dropped connection opens the 20 s reconnect window, and a deletion must not
  - `FOR KEY SHARE` and the `-` text live in `src/users/live-users.ts`, shared by both saves and the deletion
  - the deletion re-checks under the lock that a guest is still a guest. One upgraded in another tab meanwhile gets "That password is incorrect."
  - the clean-up deletes expired sessions first, then guests with no session at all: the same guests as in the goal
  - the deletion's transaction may take 20 s instead of Prisma's 5 s, for a player with hundreds of runs
  - `sendCookies` moved from `AuthController` to `src/auth/send-cookies.ts`, so both controllers use it
- **The clean-up also runs on `dev`:** at every start of the local server, and in its e2e suite
- **Checked on the built server** (2026-12-27, `dev`): a deletion mid-duel took about 0.6 s, the opponent got `forfeit_win` and has it in their history, and the old cookie got a 401. The guest query took 0.1 ms on 92 users
- **Review** (2026-12-27): every goal met, no code change needed
  - measured on a throwaway Postgres: a player with 1,000 solo runs and 1,000 duels is deleted in 0.35 s, with five statements whatever the number of games. For an ordinary player the guess update reads only their own rows, through indexes
  - accepted: a request or handshake already under way at the moment of the commit can still finish. At worst a deleted player's socket stays open and can start a game; its save keeps no trace of them
- **Tests** (2026-12-27, `dev`): 1,664 unit and 540 e2e pass, with lint, types and build
  - 28 of 28 deliberate breaks are caught, among them each lock, the password rules and the erased text
  - one e2e case holds a save's lock for 1.5 s, so "a save under way" doesn't depend on timing
- **Checked on staging** (2026-12-27, `1a40e2a`): a registered player deleted the account mid-duel in 1.1 s. The opponent won by forfeit and has the duel in their history. The old cookie, bearer token, duel token and sign-in were refused, and the same email and handle signed up again. In Neon the player, their sessions and solo game are gone, and the duel keeps one empty seat. The clean-up line is in the log
- **Still to do:** the migration on Neon `ingest` and the scraper's `schema.prisma` copy, both before its next load. Production gets the phase with checklist step 34
- Constraints:
  - Hard Constraint 12: upgrading a guest still never loses history; only an explicit deletion does
  - never log an email, handle, password or guess
  - matches, players, clubs and competitions are never touched
  - comments single-line and short; `@/` imports; no `any`
- Verification:
  - `npm run lint`, `npm run build`, `npm test`, and the e2e suites on `dev`
  - `EXPLAIN` the clean-up's guest query on `dev`
  - the built server with two clients: one deletes mid-duel, the other sees the win and finds it in their history

## History
