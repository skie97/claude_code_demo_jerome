/**
 * Data access for persons, requirements, and events.
 *
 * Thin functions over prepared statements that translate between database
 * rows and the domain types from schemas.ts. The only non-trivial mapping
 * is the requirement's `event_types` column, which is JSON-encoded in the
 * row and an array in the domain type; that translation lives here so the
 * rest of the system never sees the encoded form.
 */
import { randomUUID } from "node:crypto";
import { db } from "./db.ts";
import type {
  CreateEventInput,
  CreatePersonInput,
  CreateRequirementInput,
  Event,
  Person,
  Requirement,
} from "./schemas.ts";

interface RequirementRow {
  id: string;
  name: string;
  event_types: string;
  required_count: number;
  window_days: number;
}

function toRequirement(row: RequirementRow): Requirement {
  return {
    id: row.id,
    name: row.name,
    eventTypes: JSON.parse(row.event_types) as string[],
    requiredCount: row.required_count,
    windowDays: row.window_days,
  };
}

export function createPerson(input: CreatePersonInput): Person {
  const person: Person = { id: randomUUID(), name: input.name };
  db.prepare("INSERT INTO persons (id, name) VALUES (?, ?)").run(person.id, person.name);
  return person;
}

export function listPersons(): Person[] {
  return db.prepare("SELECT id, name FROM persons ORDER BY name").all() as Person[];
}

export function getPerson(id: string): Person | undefined {
  return db.prepare("SELECT id, name FROM persons WHERE id = ?").get(id) as Person | undefined;
}

export function createRequirement(input: CreateRequirementInput): Requirement {
  const requirement: Requirement = { id: randomUUID(), ...input };
  db.prepare(
    "INSERT INTO requirements (id, name, event_types, required_count, window_days) VALUES (?, ?, ?, ?, ?)",
  ).run(
    requirement.id,
    requirement.name,
    JSON.stringify(requirement.eventTypes),
    requirement.requiredCount,
    requirement.windowDays,
  );
  return requirement;
}

export function listRequirements(): Requirement[] {
  const rows = db.prepare("SELECT * FROM requirements ORDER BY name").all() as RequirementRow[];
  return rows.map(toRequirement);
}

export function getRequirement(id: string): Requirement | undefined {
  const row = db.prepare("SELECT * FROM requirements WHERE id = ?").get(id) as RequirementRow | undefined;
  return row ? toRequirement(row) : undefined;
}

export function createEvent(input: CreateEventInput): Event {
  const event: Event = {
    id: randomUUID(),
    personId: input.personId,
    eventType: input.eventType,
    // Normalise to a UTC instant so stored timestamps compare consistently.
    timestamp: new Date(input.timestamp).toISOString(),
  };
  db.prepare("INSERT INTO events (id, person_id, event_type, timestamp) VALUES (?, ?, ?, ?)").run(
    event.id,
    event.personId,
    event.eventType,
    event.timestamp,
  );
  return event;
}

export function getEventsForPerson(personId: string): Event[] {
  const rows = db
    .prepare("SELECT id, person_id AS personId, event_type AS eventType, timestamp FROM events WHERE person_id = ?")
    .all(personId);
  return rows as Event[];
}
