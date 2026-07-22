'use strict';
// Datenbank-Adapter: lokal die eingebaute SQLite (node:sqlite, keine Abhängigkeiten),
// oder Turso/libSQL wenn TURSO_DATABASE_URL gesetzt ist (fürs Gratis-Hosting,
// wo es keinen persistenten lokalen Speicher gibt).
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS meetings (
    meeting_key INTEGER PRIMARY KEY,
    year INTEGER NOT NULL,
    name TEXT NOT NULL,
    official_name TEXT,
    location TEXT,
    country_name TEXT,
    country_code TEXT,
    country_flag TEXT,
    circuit_short_name TEXT,
    circuit_image TEXT,
    date_start TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    session_key INTEGER PRIMARY KEY,
    meeting_key INTEGER NOT NULL,
    session_type TEXT NOT NULL,
    session_name TEXT NOT NULL,
    date_start TEXT NOT NULL,
    date_end TEXT,
    is_cancelled INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS drivers (
    year INTEGER NOT NULL,
    driver_number INTEGER NOT NULL,
    full_name TEXT,
    name_acronym TEXT,
    team_name TEXT,
    team_colour TEXT,
    headshot_url TEXT,
    PRIMARY KEY (year, driver_number)
  );

  CREATE TABLE IF NOT EXISTS tips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    meeting_key INTEGER NOT NULL,
    pole_driver INTEGER,
    sprint_driver INTEGER,
    p1_driver INTEGER,
    p2_driver INTEGER,
    p3_driver INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, meeting_key)
  );

  CREATE TABLE IF NOT EXISTS results (
    session_key INTEGER PRIMARY KEY,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS scores (
    user_id INTEGER NOT NULL REFERENCES users(id),
    meeting_key INTEGER NOT NULL,
    points_pole INTEGER NOT NULL DEFAULT 0,
    points_sprint INTEGER NOT NULL DEFAULT 0,
    points_podium INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    breakdown TEXT,
    PRIMARY KEY (user_id, meeting_key)
  );

  CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`;

// Einheitliche async-Schnittstelle: q.all / q.get / q.run
let q;
let ready;

if (process.env.TURSO_DATABASE_URL) {
  const { createClient } = require('@libsql/client');
  const client = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
  q = {
    all: async (sql, args = []) => (await client.execute({ sql, args })).rows,
    get: async (sql, args = []) => (await client.execute({ sql, args })).rows[0],
    run: async (sql, args = []) => {
      const r = await client.execute({ sql, args });
      return { lastInsertRowid: Number(r.lastInsertRowid ?? 0), changes: r.rowsAffected };
    },
  };
  ready = client.executeMultiple(SCHEMA);
  console.log('[db] Turso/libSQL:', process.env.TURSO_DATABASE_URL.replace(/\/\/.*@/, '//'));
} else {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(DATA_DIR, 'tippspiel.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  q = {
    all: async (sql, args = []) => db.prepare(sql).all(...args),
    get: async (sql, args = []) => db.prepare(sql).get(...args),
    run: async (sql, args = []) => {
      const r = db.prepare(sql).run(...args);
      return { lastInsertRowid: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
  };
  ready = Promise.resolve();
}

module.exports = { q, ready, DATA_DIR };
