import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateCurrency } from "./currency.ts";
import type { CurrencyRequirement, QualifyingEvent } from "./currency.ts";

// A requirement modelled on "3 night landings in the last 90 days".
const nightLandings: CurrencyRequirement = {
  eventTypes: ["night-landing"],
  requiredCount: 3,
  windowDays: 90,
};

const asOf = new Date("2026-05-30T00:00:00.000Z");

function daysBefore(reference: Date, days: number): Date {
  return new Date(reference.getTime() - days * 86_400_000);
}

function event(eventType: string, at: Date): QualifyingEvent {
  return { eventType, timestamp: at };
}

test("should_be_lapsed_when_no_qualifying_events_exist", () => {
  const result = evaluateCurrency([], nightLandings, asOf);
  assert.equal(result.status, "lapsed");
  assert.equal(result.expiresOn, null);
});

test("should_be_lapsed_when_fewer_than_required_events_in_window", () => {
  const events = [
    event("night-landing", daysBefore(asOf, 1)),
    event("night-landing", daysBefore(asOf, 2)),
  ];
  const result = evaluateCurrency(events, nightLandings, asOf);
  assert.equal(result.status, "lapsed");
  assert.equal(result.expiresOn, null);
});

test("should_ignore_events_whose_type_is_not_in_the_requirement", () => {
  const events = [
    event("night-landing", daysBefore(asOf, 1)),
    event("day-landing", daysBefore(asOf, 2)),
    event("day-landing", daysBefore(asOf, 3)),
  ];
  const result = evaluateCurrency(events, nightLandings, asOf);
  assert.equal(result.status, "lapsed");
});

test("should_ignore_events_older_than_the_recency_window", () => {
  const events = [
    event("night-landing", daysBefore(asOf, 10)),
    event("night-landing", daysBefore(asOf, 20)),
    event("night-landing", daysBefore(asOf, 100)), // outside 90-day window
  ];
  const result = evaluateCurrency(events, nightLandings, asOf);
  assert.equal(result.status, "lapsed");
});

test("should_be_current_when_exactly_required_events_are_in_window", () => {
  const oldest = daysBefore(asOf, 80);
  const events = [
    event("night-landing", daysBefore(asOf, 5)),
    event("night-landing", daysBefore(asOf, 40)),
    event("night-landing", oldest),
  ];
  const result = evaluateCurrency(events, nightLandings, asOf);
  assert.equal(result.status, "current");
  // With exactly 3 events, currency lapses when the oldest (3rd most
  // recent) leaves the 90-day window: its timestamp + 90 days.
  const expectedExpiry = new Date(oldest.getTime() + 90 * 86_400_000);
  assert.equal(result.expiresOn, expectedExpiry.toISOString());
});

test("should_expire_when_the_nth_most_recent_event_leaves_the_window", () => {
  // 4 qualifying events, requiredCount 3. Currency is sustained until the
  // 3rd-most-recent event falls out — NOT the literal oldest (4th).
  const nthMostRecent = daysBefore(asOf, 50); // the 3rd most recent
  const events = [
    event("night-landing", daysBefore(asOf, 5)),
    event("night-landing", daysBefore(asOf, 30)),
    event("night-landing", nthMostRecent),
    event("night-landing", daysBefore(asOf, 70)), // oldest, irrelevant to expiry
  ];
  const result = evaluateCurrency(events, nightLandings, asOf);
  assert.equal(result.status, "current");
  const expectedExpiry = new Date(nthMostRecent.getTime() + 90 * 86_400_000);
  assert.equal(result.expiresOn, expectedExpiry.toISOString());
});

test("should_count_any_of_several_qualifying_event_types", () => {
  const requirement: CurrencyRequirement = {
    eventTypes: ["takeoff", "go-around"],
    requiredCount: 2,
    windowDays: 30,
  };
  const events = [
    event("takeoff", daysBefore(asOf, 1)),
    event("go-around", daysBefore(asOf, 2)),
  ];
  const result = evaluateCurrency(events, requirement, asOf);
  assert.equal(result.status, "current");
});

test("should_exclude_events_in_the_future_relative_to_asOf", () => {
  const events = [
    event("night-landing", new Date(asOf.getTime() + 86_400_000)),
    event("night-landing", daysBefore(asOf, 1)),
    event("night-landing", daysBefore(asOf, 2)),
  ];
  const result = evaluateCurrency(events, nightLandings, asOf);
  assert.equal(result.status, "lapsed");
});
