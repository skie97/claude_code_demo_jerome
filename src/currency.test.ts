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

// --- Grace period and partial credit ----------------------------------
//
// Timelines are anchored to a fixed epoch T0 and expressed in day offsets,
// because grace/restoration behaviour is path-dependent over time. The
// requirement throughout is "3 night-landings in 90 days"; grace and the
// partial-credit period are both 30 days.

const T0 = new Date("2026-01-01T00:00:00.000Z").getTime();
const day = (n: number): Date => new Date(T0 + n * 86_400_000);
const nl = (n: number): QualifyingEvent => ({ eventType: "night-landing", timestamp: day(n) });

// Three landings at days 0/10/20 are current until the day-0 landing leaves
// the window at day 90; the lapse opens a grace window of [90, 120).
const lapsingTimeline = [nl(0), nl(10), nl(20)];

test("should_be_current_before_the_oldest_event_leaves_the_window", () => {
  assert.equal(evaluateCurrency(lapsingTimeline, nightLandings, day(80)).status, "current");
});

test("should_report_in_grace_within_30_days_of_lapsing", () => {
  assert.equal(evaluateCurrency(lapsingTimeline, nightLandings, day(95)).status, "in_grace");
  assert.equal(evaluateCurrency(lapsingTimeline, nightLandings, day(119)).status, "in_grace");
});

test("should_report_lapsed_once_the_grace_window_has_passed", () => {
  assert.equal(evaluateCurrency(lapsingTimeline, nightLandings, day(125)).status, "lapsed");
});

test("should_restore_currency_when_an_event_is_logged_during_grace", () => {
  // The day-100 landing falls inside grace [90, 120). On its own it is worth
  // only 0.5, which cannot reach the count of 3 — so restoration is an
  // explicit override, not a credit-sum effect.
  const restored = [...lapsingTimeline, nl(100)];
  const result = evaluateCurrency(restored, nightLandings, day(105));
  assert.equal(result.status, "current");
  assert.notEqual(result.expiresOn, null);
});

test("should_not_restore_when_the_event_is_logged_after_grace_has_passed", () => {
  // Day-130 landing is past grace [90, 120): it is an ordinary event that
  // begins rebuilding currency from scratch, not a restoration.
  const tooLate = [...lapsingTimeline, nl(130)];
  assert.equal(evaluateCurrency(tooLate, nightLandings, day(135)).status, "lapsed");
});

test("should_keep_a_restoration_event_current_only_while_genuinely_qualified_once_partial_credit_ages_to_full", () => {
  // Establish -> lapse -> restore during grace, then accumulate two ordinary
  // landings while the restoration override holds. After the override ends
  // (day 130) the person stays current ONLY because the restoration event has
  // aged past 30 days and now counts 1.0 (full), giving 3.0 in the window. At
  // 0.5 it would have been 2.5 and the person would have lapsed.
  const restoredThenFull = [nl(0), nl(10), nl(20), nl(100), nl(105), nl(110)];
  assert.equal(evaluateCurrency(restoredThenFull, nightLandings, day(125)).status, "current");
  assert.equal(evaluateCurrency(restoredThenFull, nightLandings, day(135)).status, "current");
});

test("should_answer_historical_queries_as_of_the_date_across_grace_transitions", () => {
  // Same person observed at three past dates spanning current -> in_grace ->
  // current (restored). Each query must reflect only events up to that date.
  const restored = [...lapsingTimeline, nl(95)];
  assert.equal(evaluateCurrency(restored, nightLandings, day(85)).status, "current");
  assert.equal(evaluateCurrency(restored, nightLandings, day(92)).status, "in_grace");
  assert.equal(evaluateCurrency(restored, nightLandings, day(100)).status, "current");
});
