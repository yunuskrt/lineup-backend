# Observability

How to find out what went wrong on the server. Built in B44.

| Question | Where to look |
| --- | --- |
| Did something fail? | Sentry, project `lineup-backend`. It emails you about new issues |
| What happened around that time? | Render, the service's **Logs**. They go back 7 days |
| How often do duels end in a draw? | `scripts/reports/draw-rate.sql` in Neon |

## Error reports

An unexpected failure goes to Sentry with the class of the error, the file and line, the route or event, and where it was caught. `environment` says `staging` or `production`, and `release` is the commit that was running.

- **Never sent:** the error's own text, addresses, cookies, tokens, request bodies, searches, user, match or game ids. The list of what may leave is in `src/observability/sentry-event.ts` (`onlyAllowed`)
- **Never reported:** answers meant for a player, such as a wrong password, "too many attempts" or "not found"
- **The same failure is sent at most once an hour,** so the number in Sentry isn't how often it happened. The log has every one
- **Sentry runs in its own thread, started after the warm-up,** because loading it would freeze a small server for seconds. Failures before that are held, then sent
- **A crash** is reported as `fatal`, and Render starts the server again
- Without `SENTRY_DSN` nothing is loaded or sent. Local runs and tests don't need it

**Reading one:** find the last line marked as our code (`dist/...`). The built files keep the names in `src/`. If more is needed, take its time and search Render's log for the same minute.

**Reporting a new failure from code:** call `reportError(where, error)` where it is logged, and never put a player's data in `on` or `code`.

## The log

In production each line is one JSON object. In development it's plain text, with no request lines.

| Field | Meaning |
| --- | --- |
| `level` | `log`, `warn`, `error`, `fatal` |
| `context` | The part of the server, such as `Http`, `DuelPersistence`, `GameShutdown` |
| `message` | What happened |
| `method`, `route`, `status`, `ms`, `code` | Request lines only (`context` is `Http`). `code` is our error code |
| `isAborted` | The player left before the answer |

- `route` is a pattern, such as `/solo/sessions/:sessionId/guesses`. `unmatched` is an address we don't have, or a request refused before it reached a route
- `/health` has no line, because Render asks every few seconds

**Useful searches on Render:** `"level":"error"`, `"status":500`, `"code":"rate_limited"`, `Warm-up finished`, `GameShutdown`

## Draw rate

1. Open Neon's **SQL Editor** and pick the branch, `production` for real players
2. Paste the whole of `scripts/reports/draw-rate.sql` and run it. It only reads

`draw_percent` is the share of draws among duels played to the end, so forfeits are left out. A high number means those line-ups are too well known: the memorability threshold needs a look, not the rules.
