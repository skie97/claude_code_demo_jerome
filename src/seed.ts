/**
 * Seed script: populates the database with a realistic dataset.
 *
 * Produces 20 persons, 3 requirements, and ~200 events spanning the last
 * six months. A deterministic PRNG (seeded constant) drives event counts
 * and dates so the resulting mix of current/lapsed persons is reproducible
 * across runs — which is what the verify script relies on. Existing rows
 * are cleared first, so `npm run seed` is idempotent.
 */
import { db } from "./db.ts";
import * as store from "./store.ts";
import type { CreateRequirementInput } from "./schemas.ts";

const MILLISECONDS_PER_DAY = 86_400_000;
const SEED_HORIZON_DAYS = 180;

// mulberry32 — small, fast, deterministic PRNG. Fixed seed for reproducibility.
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = makeRandom(0x5eed);

function randomInt(minInclusive: number, maxInclusive: number): number {
  return minInclusive + Math.floor(random() * (maxInclusive - minInclusive + 1));
}

const PERSON_NAMES = [
  "Amelia Hartley", "Ben Castellano", "Chloe Ndiaye", "Diego Marquez",
  "Eithne O'Brien", "Farid Haddad", "Greta Lindqvist", "Hugo Tanaka",
  "Ines Vasquez", "Jamal Okafor", "Kira Volkova", "Liam Donnelly",
  "Mara Bianchi", "Noah Feldman", "Orla Quinn", "Priya Raman",
  "Quentin Lefebvre", "Rosa Mendoza", "Sven Andersson", "Tara Whitfield",
];

const REQUIREMENTS: CreateRequirementInput[] = [
  { name: "Night Landing Currency", eventTypes: ["night-landing"], requiredCount: 3, windowDays: 90 },
  { name: "Instrument Approach Currency", eventTypes: ["instrument-approach"], requiredCount: 6, windowDays: 180 },
  { name: "Takeoff & Landing Currency", eventTypes: ["takeoff", "landing"], requiredCount: 3, windowDays: 90 },
];

// Per-person upper bounds per event type. Uniform dates over the horizon
// combined with these ranges yield a realistic spread: prolific recent
// fliers come out current, sparse ones lapsed, against every requirement.
const EVENT_TYPE_MAX_PER_PERSON: Record<string, number> = {
  "night-landing": 5,
  "instrument-approach": 8,
  "takeoff": 4,
  "landing": 4,
};

function isoDaysAgo(now: number, days: number): string {
  return new Date(now - days * MILLISECONDS_PER_DAY).toISOString();
}

function seed(): void {
  db.exec("DELETE FROM events; DELETE FROM requirements; DELETE FROM persons;");

  for (const requirement of REQUIREMENTS) {
    store.createRequirement(requirement);
  }

  const now = Date.now();
  let eventCount = 0;

  for (const name of PERSON_NAMES) {
    const person = store.createPerson({ name });
    for (const [eventType, max] of Object.entries(EVENT_TYPE_MAX_PER_PERSON)) {
      const count = randomInt(0, max);
      for (let i = 0; i < count; i++) {
        store.createEvent({
          personId: person.id,
          eventType,
          timestamp: isoDaysAgo(now, randomInt(0, SEED_HORIZON_DAYS - 1)),
        });
        eventCount++;
      }
    }
  }

  console.log(
    `Seeded ${PERSON_NAMES.length} persons, ${REQUIREMENTS.length} requirements, ${eventCount} events.`,
  );
}

seed();
