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

- **What is the person's status?** — one of `"current"`, `"in_grace"`, or
  `"lapsed"` (see *Grace and partial credit* below).
- **When does currency expire?** — the instant the current status would end
  (see *Assumptions* below).

Every query is evaluated **as of** a point in time, and historical queries are
exact: asking for a past `asOf` reflects only the events that existed by then.

The currency rule lives in one pure, dependency-free module
(`src/currency.ts`) and is covered by unit tests (`src/currency.test.ts`).

## Grace and partial credit

- When a person **lapses**, they enter a **30-day grace period** starting from
  the lapse date and are reported as `"in_grace"`.
- A qualifying event logged **during grace restores** currency from that
  event's timestamp. That event is a **partial-credit** event: it counts as
  **0.5** toward the requirement for its first 30 days, then **1.0**.
- After grace ends with no restoration, the person is `"lapsed"`.

Because whether an event is a restoration depends on the status at the moment
it was logged, status is derived by **replaying the person's timeline** rather
than by a point-in-time count. This is also what makes historical queries
exact.

One subtlety the brief leaves open is resolved deliberately (see *Assumptions*):
a lone 0.5 event can never reach the required count, yet a single grace event
must "restore" currency — so restoration is an explicit override that grants
current status for the 30-day partial-credit window. After that the event
counts 1.0 and currency continues only if the windowed credit-sum genuinely
meets the requirement.

## Prerequisites

- Node.js **20 or newer** (developed and verified on Node 24).
- A C/C++ toolchain is **not** required: `better-sqlite3` v12 ships prebuilt
  binaries for Node 20–24.

## Install

```sh
npm install
```

## Seed

Populates `./data/currency.db` with 24 persons, 3 requirements, and ~230
events spanning the last six months. Twenty persons are randomly generated
(producing a realistic mix of current, in-grace, and lapsed persons against
each requirement); the remaining **four are engineered** to exhibit the
grace / partial-credit scenarios on demand, against the "Night Landing
Currency" requirement:

- **Grace Gibson** — currently in grace.
- **Rusty Restored** — restored during grace, carrying a partial-credit event
  (and, historically, current then in-grace before the restoration).
- **Aged Ace** — a restoration event that has aged past 30 days and now counts
  as full credit.
- **Lapsed Larry** — never reached the count; lapsed with no grace.

Re-running is safe — it clears and repopulates.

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
seven endpoints with `curl`, and additionally exercises the four grace /
partial-credit scenarios against the engineered persons — asserting the exact
status each should report:

1. a person currently **in grace** (Grace Gibson),
2. a person **restored** during grace carrying a partial-credit event (Rusty),
3. a partial-credit event that has **aged to full** (Aged Ace),
4. a **historical** query crossing a grace transition (Rusty: current 15 days
   ago, in grace 8 days ago).

It prints each response, stops the server, and exits `0` only if every
endpoint returned 2xx **and** every asserted status matched.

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

`status` is `"current"`, `"in_grace"`, or `"lapsed"`. `expiresOn` is an ISO 8601
instant when current, or `null` when not current (both `in_grace` and
`lapsed`).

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
  currency.ts       Pure currency rule (grace + partial credit) — domain core
  currency.test.ts  Unit tests for the currency rule
  app.ts            Hono routes (thin adapters: validate -> store -> currency)
  server.ts         Process entry point (port 3000)
  seed.ts           Deterministic seed data, incl. engineered grace scenarios
verify.ps1          End-to-end endpoint + grace-scenario verification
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

4. **Non-current persons sort last in the roster.** Both `in_grace` and
   `lapsed` have `expiresOn: null`; current persons are listed first, soonest
   expiry first, followed by the non-current persons.

5. **Restoration is an explicit override lasting the 30-day partial-credit
   window.** The brief says a single grace event "restores" currency, but a
   lone 0.5-credit event can never reach the required count. The two are
   reconciled by treating a grace event as restoring current status for the
   30-day partial period; after that the event counts 1.0 and currency
   continues only if the windowed credit-sum (restoration counted at its
   current weight) genuinely meets the requirement. This is the only reading
   under which *both* "a single grace event restores" *and* "a partial event
   aging to full matters" are observable. If currency lapses again after the
   restoration window, a fresh grace period opens.

6. **Grace requires a prior currency.** A person who has never been current is
   `lapsed`, not `in_grace`.

7. **An event logged after grace has ended is an ordinary (1.0) event**, not a
   restoration — it begins rebuilding currency from scratch.

8. **`expiresOn` for a restored person is the end of the current interval**,
   computed by the same forward projection as any current person.

9. **IDs are UUIDs** generated server-side.

10. **Event timestamps are normalised to UTC** on storage.

11. **Requirement `eventTypes` is stored as a JSON array** in a single column.
    At this scale a join table would add ceremony without query benefit.

12. **`POST /events` with an unknown `personId` returns `404`.** Invalid request
    bodies return `400` with Zod validation details.
