# Lineup Backend

A real-time football trivia API built with NestJS, TypeScript, Socket.IO and PostgreSQL, for players who name the starting XI of historical matches.

![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma_7-4169E1?logo=postgresql&logoColor=white)

## Overview

In Lineup, players name the eleven starters of a real match against a 15-second clock, alone or in a live 1v1 duel. A game like this is easy to cheat if the browser holds the answers or the timer. This **NestJS** service keeps both on the server: it exposes a **RESTful API** for solo play and accounts, runs duels over **WebSockets (Socket.IO)**, and stores results in **PostgreSQL**. It is deployed on Render.

## Demo

- **Play the game:** [play-lineup.vercel.app](https://play-lineup.vercel.app)
- **API docs (Swagger UI):** [play-lineup-api.onrender.com/docs](https://play-lineup-api.onrender.com/docs)

The API runs on a free plan and sleeps when idle, so the first request can take about 30 seconds.

## Features

- **Runs live 1v1 duels** over **Socket.IO** with first-in, first-out matchmaking, private rooms and a 20-second reconnect window.
- **Enforces every rule on the server**: a pure TypeScript rules engine owns the timer, lives, turns and answer checks, and the unrevealed answers never reach a player during a game.
- **Matches typed names** despite accents, Turkish letters and typos, using Unicode normalization and Damerau-Levenshtein edit distance.
- **Handles authentication and authorization** with cookie sessions, bearer tokens, short-lived **JSON Web Tokens (JWT)** for sockets, and guest accounts that upgrade without losing history.
- **Validates requests, responses and socket events** with **Zod**, and publishes the contract as **OpenAPI / Swagger**.
- **Applies rate limiting** per user, IP address and email, on both HTTP routes and socket commands.
- **Saves each finished game in one database transaction**, with background jobs that retry failed saves and delete expired sessions.

## Tech Stack

| Layer | Technologies |
|---|---|
| Backend | Node.js 22, TypeScript, NestJS 12, RESTful API |
| Real-time | Socket.IO (WebSockets) |
| Database | PostgreSQL (Neon), Prisma ORM 7, SQL migrations |
| Auth | Better Auth, JWT, bearer tokens |
| Validation / Docs | Zod, OpenAPI / Swagger |
| Observability | Sentry, structured JSON logging, health check |
| Testing / Quality | Vitest, Supertest, oxlint, Prettier |
| Hosting | Render |

## Architecture

```mermaid
flowchart LR
  C[Client apps] -->|HTTP| R[REST controllers]
  C <-->|Socket.IO + JWT| G[Duel gateway]
  R --> S[Services]
  G --> S
  S --> E[Rules engine<br/>pure TypeScript]
  S --> P[(PostgreSQL<br/>via Prisma)]
```

- Live games and the matchmaking queue stay in memory on a single instance; finished games go to PostgreSQL.
- The match pool and player directory are cached in memory. The directory also supports `ETag` revalidation and Brotli or gzip compression.

## API Reference

| Endpoint | Purpose |
|---|---|
| `/auth/*` | Sign up, sign in, guest play, upgrade, socket token, account deletion |
| `/catalog/*` | Filter options, pool overview, match archive, player directory |
| `/solo/sessions/*` | Start a run, pick a side, guess, quit, read the summary |
| `GET /solo/allowance` | Solo runs left today |
| `GET /profile`, `GET /profile/history` | Stats and cursor-paginated game history |
| `GET /config`, `GET /health` | Public settings and health check |
| Socket.IO | `queue:*`, `room:*`, `filters:submit`, `duel:guess`, `duel:forfeit` |

## Getting Started

**Prerequisites:** Node.js 22 (22.22.3 or later), npm 11, and an empty PostgreSQL database (local or Neon).

```bash
git clone https://github.com/yunuskrt/lineup-backend.git
cd lineup-backend
npm install
cp .env.example .env    # then set DATABASE_URL and BETTER_AUTH_SECRET
npm run db:deploy       # apply the migrations
npm run db:seed         # load fictional sample matches
npm run start:dev       # http://localhost:8080, docs at /docs
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `BETTER_AUTH_SECRET` | Signs sessions, at least 32 characters (required) |
| `BETTER_AUTH_URL`, `WEB_APP_URL` | Addresses of this API and the web app (required) |
| `NODE_ENV`, `PORT` | Runtime mode and port |
| `PROXY_SECRET`, `TRUST_PROXY_HOPS` | Client IP detection behind a proxy; the secret is required in production |
| `MATCH_POOL_INCLUDE_UNSCORED` | Lets the sample matches be played, development only |
| `RATE_LIMITS_ENABLED`, `PRO_ENABLED`, `IS_STAGING` | Feature and environment switches |
| `RESEND_API_KEY`, `MAIL_FROM` | Verification email (optional) |
| `ASSET_BASE_URL`, `COOKIE_DOMAIN`, `SENTRY_DSN` | Image storage, cookie scope, error reports (optional) |

## Testing

```bash
npm test             # unit tests, no network or database
npm run test:e2e     # end-to-end tests, including two-player duels
npm run lint
```

The end-to-end tests write to the database in `.env`, so use a disposable, seeded Neon branch.

## Roadmap

- Move the queue, live sessions and rate limits to Redis, so the API can run on more than one instance.
- Add password reset by email.

## License / Author

All rights reserved. The code is public to read, not licensed for reuse.

Built by **Yunus Kerestecioglu** · [GitHub](https://github.com/yunuskrt) · Web client: [lineup-web](https://github.com/yunuskrt/lineup-web)
