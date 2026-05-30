/**
 * Currency evaluation — the pure domain core of the system.
 *
 * Models aviation "recency" / "currency" rules with a grace period and
 * partial credit. A person is *current* against a requirement when they have
 * at least `requiredCount` qualifying events within a trailing window of
 * `windowDays`. When currency lapses they enter a 30-day *grace* period; a
 * qualifying event logged during grace *restores* currency from that event's
 * timestamp but counts as only 0.5 toward the requirement until it is 30 days
 * old, after which it counts 1.0.
 *
 * The rule is path-dependent (whether an event is a restoration depends on the
 * status at the moment it was logged), so status is derived by simulating the
 * person's timeline rather than by a point-in-time count. This makes
 * historical queries exact: a query for a past `asOf` considers only the
 * events that existed by then and replays the same transitions.
 *
 * Restoration is an explicit override, not a credit-sum effect: a lone 0.5
 * event can never reach the count, yet the brief requires that a single grace
 * event restores currency. A restoration therefore grants current status for
 * the 30-day partial-credit window from its timestamp; once that window ends
 * the event counts 1.0 and currency continues only if the windowed credit-sum
 * genuinely meets the requirement. See README "Grace and partial credit".
 *
 * This module is free of I/O, persistence, and wall-clock access — `asOf` is
 * always passed in — so the rules can be tested in isolation.
 */

const MILLISECONDS_PER_DAY = 86_400_000;

// Fixed by the specification: grace lasts 30 days from the lapse date, and a
// restoration event counts as partial credit for its first 30 days.
export const GRACE_PERIOD_DAYS = 30;
export const PARTIAL_CREDIT_DAYS = 30;

export interface QualifyingEvent {
  readonly eventType: string;
  readonly timestamp: Date;
}

export interface CurrencyRequirement {
  readonly eventTypes: readonly string[];
  readonly requiredCount: number;
  readonly windowDays: number;
}

export type CurrencyStatus = "current" | "in_grace" | "lapsed";

export interface CurrencyResult {
  readonly status: CurrencyStatus;
  /** ISO 8601 instant the current status ends, or null when not current. */
  readonly expiresOn: string | null;
}

type EventKind = "normal" | "restoration";

interface ClassifiedEvent {
  readonly ts: number;
  readonly kind: EventKind;
}

interface Interval {
  start: number;
  end: number;
}

export function evaluateCurrency(
  events: readonly QualifyingEvent[],
  requirement: CurrencyRequirement,
  asOf: Date,
): CurrencyResult {
  const windowMs = requirement.windowDays * MILLISECONDS_PER_DAY;
  const qualifyingTypes = new Set(requirement.eventTypes);
  const asOfMs = asOf.getTime();

  // Only events that had occurred by `asOf` are visible — this is what keeps
  // historical queries exact.
  const timestamps = events
    .filter((e) => qualifyingTypes.has(e.eventType) && e.timestamp.getTime() <= asOfMs)
    .map((e) => e.timestamp.getTime())
    .sort((a, b) => a - b);

  const classified = classify(timestamps, requirement.requiredCount, windowMs);
  const intervals = currentIntervals(classified, requirement.requiredCount, windowMs);
  const { status, expiresOn } = statusAt(intervals, asOfMs);

  return { status, expiresOn: expiresOn === null ? null : new Date(expiresOn).toISOString() };
}

// Credit a single event contributes at instant `t`: 0 outside its window,
// 1.0 for an ordinary event, and 0.5 for a restoration event until it ages
// past the partial-credit period.
function creditAt(event: ClassifiedEvent, t: number, windowMs: number): number {
  if (t < event.ts || t >= event.ts + windowMs) return 0;
  if (event.kind === "normal") return 1;
  return t < event.ts + PARTIAL_CREDIT_DAYS * MILLISECONDS_PER_DAY ? 0.5 : 1;
}

function creditSum(events: readonly ClassifiedEvent[], t: number, windowMs: number): number {
  return events.reduce((sum, e) => sum + creditAt(e, t, windowMs), 0);
}

// A restoration event overrides the credit-sum and forces current status for
// its partial-credit window — this is how a single 0.5 event "restores".
function restorationActive(events: readonly ClassifiedEvent[], t: number): boolean {
  return events.some(
    (e) =>
      e.kind === "restoration" &&
      t >= e.ts &&
      t < e.ts + PARTIAL_CREDIT_DAYS * MILLISECONDS_PER_DAY,
  );
}

function isCurrentAt(
  events: readonly ClassifiedEvent[],
  requiredCount: number,
  windowMs: number,
  t: number,
): boolean {
  return creditSum(events, t, windowMs) >= requiredCount || restorationActive(events, t);
}

// The credit-sum is piecewise constant; it can only change at an event's
// entry, an event's exit, or a restoration's partial->full transition. Between
// consecutive breakpoints the status is constant, so evaluating at each
// breakpoint yields the exact set of maximal "current" intervals.
function currentIntervals(
  events: readonly ClassifiedEvent[],
  requiredCount: number,
  windowMs: number,
): Interval[] {
  if (events.length === 0) return [];

  const breakpoints = new Set<number>();
  for (const e of events) {
    breakpoints.add(e.ts);
    breakpoints.add(e.ts + windowMs);
    if (e.kind === "restoration") breakpoints.add(e.ts + PARTIAL_CREDIT_DAYS * MILLISECONDS_PER_DAY);
  }
  const sorted = [...breakpoints].sort((a, b) => a - b);

  const intervals: Interval[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i]!;
    if (!isCurrentAt(events, requiredCount, windowMs, start)) continue;
    const end = sorted[i + 1]!;
    const previous = intervals[intervals.length - 1];
    if (previous && previous.end === start) previous.end = end;
    else intervals.push({ start, end });
  }
  return intervals;
}

// An event is a restoration exactly when the person was in grace at the moment
// it was logged. That depends only on earlier events, so classification is a
// causal forward pass.
function classify(
  sortedTimestamps: readonly number[],
  requiredCount: number,
  windowMs: number,
): ClassifiedEvent[] {
  const classified: ClassifiedEvent[] = [];
  for (const ts of sortedTimestamps) {
    const intervals = currentIntervals(classified, requiredCount, windowMs);
    const kind: EventKind = statusAt(intervals, ts).status === "in_grace" ? "restoration" : "normal";
    classified.push({ ts, kind });
  }
  return classified;
}

// Status at instant `t`: current if inside a current interval (expiry = that
// interval's end); otherwise in_grace while within the grace period of the
// most recent lapse, else lapsed. Grace requires a prior currency: a person
// who has never been current is lapsed, not in grace.
function statusAt(intervals: readonly Interval[], t: number): { status: CurrencyStatus; expiresOn: number | null } {
  for (const interval of intervals) {
    if (t >= interval.start && t < interval.end) {
      return { status: "current", expiresOn: interval.end };
    }
  }

  let lastLapse: number | null = null;
  for (const interval of intervals) {
    if (interval.end <= t && (lastLapse === null || interval.end > lastLapse)) {
      lastLapse = interval.end;
    }
  }

  if (lastLapse !== null && t < lastLapse + GRACE_PERIOD_DAYS * MILLISECONDS_PER_DAY) {
    return { status: "in_grace", expiresOn: null };
  }
  return { status: "lapsed", expiresOn: null };
}
