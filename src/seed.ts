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

// Persons hand-engineered to exhibit specific grace / partial-credit states
// *as of now*, evaluated against "Night Landing Currency" (3 in 90 days; grace
// and partial-credit periods are both 30 days). Offsets are night-landings
// expressed in days before now. These guarantee the four scenarios verify.ps1
// exercises; the random persons above also produce a mix but not on demand.
const ENGINEERED_PERSONS: { name: string; nightLandingDaysAgo: number[] }[] = [
  // Three landings 80-100 days ago; the oldest left the window 10 days ago, so
  // currency lapsed and the 30-day grace window is still open -> in_grace now.
  { name: "Grace Gibson (in grace)", nightLandingDaysAgo: [100, 90, 80] },
  // Same, plus a landing 5 days ago logged during grace: currency is restored,
  // and that event is still partial credit (age 5 < 30 days) -> current now.
  // Also drives the historical query: current at now-15, in_grace at now-8.
  { name: "Rusty Restored (partial credit)", nightLandingDaysAgo: [100, 90, 80, 5] },
  // Restored during grace 35 days ago; the restoration has aged past 30 days
  // and now counts 1.0. With two later landings it totals 3.0 and is current --
  // had it stayed at 0.5 the total would be 2.5 and the person would be lapsed.
  { name: "Aged Ace (partial aged to full)", nightLandingDaysAgo: [135, 125, 115, 35, 30, 25] },
  // Only two landings, long ago: never reached the count -> lapsed, no grace.
  { name: "Lapsed Larry (control)", nightLandingDaysAgo: [200, 190] },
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

  for (const spec of ENGINEERED_PERSONS) {
    const person = store.createPerson({ name: spec.name });
    for (const daysAgo of spec.nightLandingDaysAgo) {
      store.createEvent({
        personId: person.id,
        eventType: "night-landing",
        timestamp: isoDaysAgo(now, daysAgo),
      });
      eventCount++;
    }
  }

  const personCount = PERSON_NAMES.length + ENGINEERED_PERSONS.length;
  console.log(
    `Seeded ${personCount} persons (${ENGINEERED_PERSONS.length} engineered for grace scenarios), ` +
      `${REQUIREMENTS.length} requirements, ${eventCount} events.`,
  );
}

seed();
