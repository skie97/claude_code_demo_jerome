/**
 * Currency evaluation — the pure domain core of the system.
 *
 * Models aviation "recency" / "currency" rules: a person is *current*
 * against a requirement when they have at least `requiredCount` qualifying
 * events within a trailing window of `windowDays` ending at `asOf`.
 *
 * This module is intentionally free of I/O, persistence, and wall-clock
 * access — `asOf` is always passed in — so the rules can be tested in
 * isolation. Callers (HTTP handlers) supply already-loaded events.
 *
 * Expiry semantics: currency lapses at the instant the count would drop
 * below `requiredCount`. Holding no new events, that is when the
 * Nth-most-recent qualifying event (N = requiredCount) leaves the window,
 * i.e. its timestamp + windowDays. When exactly `requiredCount` events are
 * present this coincides with the oldest event falling out. See README.
 */

const MILLISECONDS_PER_DAY = 86_400_000;

export interface QualifyingEvent {
  readonly eventType: string;
  readonly timestamp: Date;
}

export interface CurrencyRequirement {
  readonly eventTypes: readonly string[];
  readonly requiredCount: number;
  readonly windowDays: number;
}

export type CurrencyStatus = "current" | "lapsed";

export interface CurrencyResult {
  readonly status: CurrencyStatus;
  /** ISO 8601 instant the currency lapses, or null when already lapsed. */
  readonly expiresOn: string | null;
}

export function evaluateCurrency(
  events: readonly QualifyingEvent[],
  requirement: CurrencyRequirement,
  asOf: Date,
): CurrencyResult {
  const windowStart = new Date(asOf.getTime() - requirement.windowDays * MILLISECONDS_PER_DAY);
  const qualifyingTypes = new Set(requirement.eventTypes);

  const inWindow = events
    .filter(
      (e) =>
        qualifyingTypes.has(e.eventType) &&
        e.timestamp > windowStart &&
        e.timestamp <= asOf,
    )
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

  if (inWindow.length < requirement.requiredCount) {
    return { status: "lapsed", expiresOn: null };
  }

  // The Nth-most-recent event (N = requiredCount) is the one whose exit
  // from the window drops the count below the requirement.
  const sustainingEvent = inWindow[requirement.requiredCount - 1]!;
  const expiry = new Date(sustainingEvent.timestamp.getTime() + requirement.windowDays * MILLISECONDS_PER_DAY);

  return { status: "current", expiresOn: expiry.toISOString() };
}
