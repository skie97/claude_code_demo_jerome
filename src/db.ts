/**
 * SQLite connection and schema bootstrap.
 *
 * Opens (creating if absent) the single database file at ./data/currency.db
 * and ensures the schema exists. Importing this module is sufficient to get
 * a ready-to-use connection; the schema is created idempotently on first
 * touch. Requirement event types are stored as a JSON array in a single
 * column — a join table would add ceremony with no query benefit at this
 * scale.
 */
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const DB_PATH = resolve(process.cwd(), "data", "currency.db");

mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS persons (
    id   TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS requirements (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    event_types    TEXT NOT NULL,            -- JSON array of event-type strings
    required_count INTEGER NOT NULL,
    window_days    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id         TEXT PRIMARY KEY,
    person_id  TEXT NOT NULL REFERENCES persons(id),
    event_type TEXT NOT NULL,
    timestamp  TEXT NOT NULL                 -- ISO 8601 UTC instant
  );

  CREATE INDEX IF NOT EXISTS idx_events_person ON events(person_id);
`);
