/**
 * Request validation schemas and the domain types derived from them.
 *
 * These Zod schemas are the single source of truth for the shapes that
 * cross the HTTP boundary. Entity types are produced with `z.infer` so a
 * shape is never declared twice. Validation happens at the boundary (the
 * route handlers); code past that point trusts the parsed values.
 */
import { z } from "zod";

export const createPersonSchema = z.object({
  name: z.string().trim().min(1, "name is required"),
});

export const createRequirementSchema = z.object({
  name: z.string().trim().min(1, "name is required"),
  eventTypes: z.array(z.string().trim().min(1)).nonempty("at least one event type is required"),
  requiredCount: z.number().int().positive("requiredCount must be a positive integer"),
  windowDays: z.number().int().positive("windowDays must be a positive integer"),
});

export const createEventSchema = z.object({
  personId: z.string().min(1),
  eventType: z.string().trim().min(1),
  // Accept any ISO 8601 string; normalised to a UTC instant on storage.
  timestamp: z.string().datetime({ offset: true }),
});

// `asOf` is optional everywhere it appears and defaults to "now" upstream.
export const asOfQuerySchema = z.object({
  asOf: z.string().datetime({ offset: true }).optional(),
});

export type CreatePersonInput = z.infer<typeof createPersonSchema>;
export type CreateRequirementInput = z.infer<typeof createRequirementSchema>;
export type CreateEventInput = z.infer<typeof createEventSchema>;

export interface Person {
  id: string;
  name: string;
}

export interface Requirement {
  id: string;
  name: string;
  eventTypes: string[];
  requiredCount: number;
  windowDays: number;
}

export interface Event {
  id: string;
  personId: string;
  eventType: string;
  timestamp: string;
}
