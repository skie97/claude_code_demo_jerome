# Currency Tracking System

A backend HTTP API that tracks **currency** in the aviation sense: whether a
person remains qualified for an activity based on having performed enough
qualifying events within a recent time window (e.g. *"3 night landings in the
last 90 days"*), and when that qualification will lapse.

Backend service only — no UI, no frontend.

## Stack

TypeScript · Node 20+ · [Hono](https://hono.dev) · better-sqlite3 · Zod

## Domain

- **Person** — `{ id, name }`.
- **Event** — a qualifying activity logged against a person:
  `{ id, personId, eventType, timestamp }`.
- **Requirement** — defines what "current" means for a qualification:
  `{ id, name, eventTypes[], requiredCount, windowDays }`
  (e.g. event types `["night-landing"]`, required count `3`, window `90` days).

For any `(person, requirement, asOf)` the system answers:

- **Is the person current?** — `"current"` if at least `requiredCount`
  qualifying events fall within the trailing `windowDays` ending at `asOf`,
  otherwise `"lapsed"`.
- **When does currency expire?** — the instant the count would drop below
  `requiredCount` (see *Assumptions* below).

The currency rule lives in one pure, dependency-free module
(`src/currency.ts`) and is covered by unit tests (`src/currency.test.ts`).

## Prerequisites

- Node.js **20 or newer** (developed and verified on Node 24).
- A C/C++ toolchain is **not** required: `better-sqlite3` v12 ships prebuilt
  binaries for Node 20–24.

## Install

```sh
npm install
```

## Seed

Populates `./data/currency.db` with 20 persons, 3 requirements, and ~200
events spanning the last six months, with a realistic mix of current and
lapsed persons against each requirement. Re-running is safe — it clears and
repopulates.

```sh
npm run seed
```

## Run

Starts the API on **port 3000**.

```sh
npm run dev
```

```
Currency tracking API listening on http://localhost:3000
```

## Verify

`verify.ps1` (PowerShell) seeds the database, starts the server, hits all
seven endpoints with `curl`, prints each response, stops the server, and
exits `0` only if every endpoint returned a 2xx status.

```powershell
pwsh -File ./verify.ps1
```

## Test

Unit tests for the currency rule (Node's built-in test runner):

```sh
npm test
```

## API

`asOf` is an optional ISO 8601 query parameter; it defaults to the current
time when omitted.

| Method | Path | Body / Query | Returns |
|---|---|---|---|
| `POST` | `/persons` | `{ name }` | `201` created person |
| `GET` | `/persons` | — | `200` array of persons |
| `POST` | `/requirements` | `{ name, eventTypes[], requiredCount, windowDays }` | `201` created requirement |
| `GET` | `/requirements` | — | `200` array of requirements |
| `POST` | `/events` | `{ personId, eventType, timestamp }` | `201` created event |
| `GET` | `/persons/:id/status/:requirementId` | `?asOf=ISO8601` | `200` `{ status, expiresOn }` |
| `GET` | `/requirements/:id/roster` | `?asOf=ISO8601` | `200` array of `{ personId, name, status, expiresOn }`, sorted by `expiresOn` ascending |

`status` is `"current"` or `"lapsed"`. `expiresOn` is an ISO 8601 instant when
current, or `null` when lapsed.

### Examples

```sh
# Create a person
curl -X POST http://localhost:3000/persons \
  -H "Content-Type: application/json" \
  -d '{"name":"Amelia Hartley"}'

# Create a requirement
curl -X POST http://localhost:3000/requirements \
  -H "Content-Type: application/json" \
  -d '{"name":"Night Landing Currency","eventTypes":["night-landing"],"requiredCount":3,"windowDays":90}'

# Log an event
curl -X POST http://localhost:3000/events \
  -H "Content-Type: application/json" \
  -d '{"personId":"<id>","eventType":"night-landing","timestamp":"2026-05-01T20:00:00Z"}'

# Check status as of a given date
curl "http://localhost:3000/persons/<id>/status/<requirementId>?asOf=2026-05-30T00:00:00Z"

# Roster for a requirement
curl "http://localhost:3000/requirements/<requirementId>/roster?asOf=2026-05-30T00:00:00Z"
```

## Project structure

```
src/
  schemas.ts        Zod request schemas + derived domain types (single source of truth)
  db.ts             SQLite connection + idempotent schema creation
  store.ts          Data access (persons, requirements, events)
  currency.ts       Pure currency rule — the testable domain core
  currency.test.ts  Unit tests for the currency rule
  app.ts            Hono routes (thin adapters: validate -> store -> currency)
  server.ts         Process entry point (port 3000)
  seed.ts           Deterministic seed data
verify.ps1          End-to-end endpoint verification
```

## Assumptions

These choices resolve ambiguities in the brief; each is a deliberate, reasonable
default.

1. **Expiry = when currency lapses, not literally "oldest event falls out".**
   The brief parenthetically describes `expiresOn` as the date the *oldest*
   qualifying event leaves the window. Taken literally, that overstates expiry
   whenever a person has *more* than `requiredCount` events. The
   aviation-correct rule — and the one implemented — is the instant the count
   would drop below `requiredCount`: the timestamp of the **Nth-most-recent**
   qualifying event (N = `requiredCount`) plus `windowDays`. When a person has
   exactly `requiredCount` events the two interpretations coincide.

2. **Window boundary is half-open.** An event qualifies when
   `asOf - windowDays < timestamp <= asOf`. An event exactly `windowDays` old
   has just fallen out. This makes `expiresOn` self-consistent: at the returned
   instant, the sustaining event is no longer counted.

3. **`expiresOn` is a full ISO 8601 instant**, not a calendar date, so it is
   unambiguous and sorts correctly.

4. **Lapsed persons sort last in the roster.** They have no upcoming expiry
   (`expiresOn` is `null`); current persons are listed first, soonest expiry
   first, followed by lapsed persons.

5. **IDs are UUIDs** generated server-side.

6. **Event timestamps are normalised to UTC** on storage.

7. **Requirement `eventTypes` is stored as a JSON array** in a single column.
   At this scale a join table would add ceremony without query benefit.

8. **`POST /events` with an unknown `personId` returns `404`.** Invalid request
   bodies return `400` with Zod validation details.
```
