/**
 * HTTP API for the currency tracking system (Hono).
 *
 * Route handlers are thin adapters: validate the request at the boundary
 * with the Zod schemas, call the data store, and — for the status/roster
 * endpoints — delegate the actual currency rule to the pure
 * `evaluateCurrency` core. No business logic lives here.
 */
import { Hono } from "hono";
import type { ZodError } from "zod";
import { evaluateCurrency } from "./currency.ts";
import type { CurrencyResult, QualifyingEvent } from "./currency.ts";
import {
  asOfQuerySchema,
  createEventSchema,
  createPersonSchema,
  createRequirementSchema,
} from "./schemas.ts";
import type { Event, Requirement } from "./schemas.ts";
import * as store from "./store.ts";

function validationResponse(error: ZodError): { error: string; details: ZodError["issues"] } {
  return { error: "Validation failed", details: error.issues };
}

function toQualifyingEvents(events: Event[]): QualifyingEvent[] {
  return events.map((e) => ({ eventType: e.eventType, timestamp: new Date(e.timestamp) }));
}

function statusFor(requirement: Requirement, personId: string, asOf: Date): CurrencyResult {
  const events = toQualifyingEvents(store.getEventsForPerson(personId));
  return evaluateCurrency(events, requirement, asOf);
}

// Lapsed persons have no upcoming expiry (null); sort them after everyone
// who is current, with the soonest-to-expire current person first.
function byExpiresOnAscending(
  a: { expiresOn: string | null },
  b: { expiresOn: string | null },
): number {
  if (a.expiresOn === b.expiresOn) return 0;
  if (a.expiresOn === null) return 1;
  if (b.expiresOn === null) return -1;
  return a.expiresOn < b.expiresOn ? -1 : 1;
}

export const app = new Hono();

app.post("/persons", async (c) => {
  const parsed = createPersonSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(validationResponse(parsed.error), 400);
  return c.json(store.createPerson(parsed.data), 201);
});

app.get("/persons", (c) => c.json(store.listPersons()));

app.post("/requirements", async (c) => {
  const parsed = createRequirementSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(validationResponse(parsed.error), 400);
  return c.json(store.createRequirement(parsed.data), 201);
});

app.get("/requirements", (c) => c.json(store.listRequirements()));

app.post("/events", async (c) => {
  const parsed = createEventSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(validationResponse(parsed.error), 400);
  if (!store.getPerson(parsed.data.personId)) {
    return c.json({ error: "Unknown personId" }, 404);
  }
  return c.json(store.createEvent(parsed.data), 201);
});

app.get("/persons/:id/status/:requirementId", (c) => {
  const query = asOfQuerySchema.safeParse({ asOf: c.req.query("asOf") });
  if (!query.success) return c.json(validationResponse(query.error), 400);

  const person = store.getPerson(c.req.param("id"));
  if (!person) return c.json({ error: "Unknown person" }, 404);

  const requirement = store.getRequirement(c.req.param("requirementId"));
  if (!requirement) return c.json({ error: "Unknown requirement" }, 404);

  const asOf = query.data.asOf ? new Date(query.data.asOf) : new Date();
  return c.json(statusFor(requirement, person.id, asOf));
});

app.get("/requirements/:id/roster", (c) => {
  const query = asOfQuerySchema.safeParse({ asOf: c.req.query("asOf") });
  if (!query.success) return c.json(validationResponse(query.error), 400);

  const requirement = store.getRequirement(c.req.param("id"));
  if (!requirement) return c.json({ error: "Unknown requirement" }, 404);

  const asOf = query.data.asOf ? new Date(query.data.asOf) : new Date();
  const roster = store.listPersons().map((person) => {
    const { status, expiresOn } = statusFor(requirement, person.id, asOf);
    return { personId: person.id, name: person.name, status, expiresOn };
  });
  roster.sort(byExpiresOnAscending);
  return c.json(roster);
});
