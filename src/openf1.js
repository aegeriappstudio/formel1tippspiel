'use strict';
const { db } = require('./db');
const { recomputeMeeting } = require('./scoring');

const BASE = 'https://api.openf1.org/v1';
const SEASON = Number(process.env.SEASON || new Date().getFullYear());

// OpenF1 drosselt aggressiv: Anfragen serialisieren, Mindestabstand halten,
// bei HTTP 429 mit Backoff erneut versuchen.
const MIN_GAP_MS = 600;
let queue = Promise.resolve();
let lastRequestAt = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function apiGet(pathAndQuery) {
  const task = queue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const wait = lastRequestAt + MIN_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastRequestAt = Date.now();
      const res = await fetch(`${BASE}${pathAndQuery}`, { headers: { accept: 'application/json' } });
      if (res.ok) return res.json();
      if (res.status === 429 && attempt < 4) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt);
        continue;
      }
      throw new Error(`OpenF1 ${pathAndQuery} -> HTTP ${res.status}`);
    }
  });
  queue = task.catch(() => {});
  return task;
}

// Relevante Session-Typen fürs Tippspiel (Trainings brauchen wir nicht)
const RELEVANT_TYPES = new Set(['Race', 'Qualifying']);

async function syncCalendar() {
  const meetings = await apiGet(`/meetings?year=${SEASON}`);
  const sessions = await apiGet(`/sessions?year=${SEASON}`);

  const upsertMeeting = db.prepare(`
    INSERT INTO meetings (meeting_key, year, name, official_name, location, country_name,
                          country_code, country_flag, circuit_short_name, circuit_image, date_start)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(meeting_key) DO UPDATE SET
      name = excluded.name, official_name = excluded.official_name, location = excluded.location,
      country_name = excluded.country_name, country_code = excluded.country_code,
      country_flag = excluded.country_flag, circuit_short_name = excluded.circuit_short_name,
      circuit_image = excluded.circuit_image, date_start = excluded.date_start
  `);
  const upsertSession = db.prepare(`
    INSERT INTO sessions (session_key, meeting_key, session_type, session_name, date_start, date_end, is_cancelled)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_key) DO UPDATE SET
      meeting_key = excluded.meeting_key, session_type = excluded.session_type,
      session_name = excluded.session_name, date_start = excluded.date_start,
      date_end = excluded.date_end, is_cancelled = excluded.is_cancelled
  `);

  // Testfahrten (Pre-Season) haben keine Race-Session -> nicht speichern
  const raceMeetingKeys = new Set(
    sessions.filter((s) => s.session_type === 'Race').map((s) => s.meeting_key)
  );

  for (const m of meetings) {
    if (!raceMeetingKeys.has(m.meeting_key)) continue;
    upsertMeeting.run(
      m.meeting_key, m.year, m.meeting_name, m.meeting_official_name || null, m.location || null,
      m.country_name || null, m.country_code || null, m.country_flag || null,
      m.circuit_short_name || null, m.circuit_image || null, m.date_start
    );
  }
  for (const s of sessions) {
    if (!raceMeetingKeys.has(s.meeting_key)) continue;
    if (!RELEVANT_TYPES.has(s.session_type)) continue;
    upsertSession.run(
      s.session_key, s.meeting_key, s.session_type, s.session_name,
      s.date_start, s.date_end || null, s.is_cancelled ? 1 : 0
    );
  }
}

async function syncDrivers() {
  // Fahrer aus der zuletzt gestarteten Session der Saison (aktuellster Stand inkl. Ersatzfahrer)
  const now = new Date().toISOString();
  const latest = db.prepare(`
    SELECT session_key FROM sessions s JOIN meetings m ON m.meeting_key = s.meeting_key
    WHERE m.year = ? AND s.date_start <= ? ORDER BY s.date_start DESC LIMIT 1
  `).get(SEASON, now);
  const first = db.prepare(`
    SELECT session_key FROM sessions s JOIN meetings m ON m.meeting_key = s.meeting_key
    WHERE m.year = ? ORDER BY s.date_start ASC LIMIT 1
  `).get(SEASON);
  const key = (latest || first)?.session_key;
  if (!key) return;

  const drivers = await apiGet(`/drivers?session_key=${key}`);
  const upsert = db.prepare(`
    INSERT INTO drivers (year, driver_number, full_name, name_acronym, team_name, team_colour, headshot_url)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(year, driver_number) DO UPDATE SET
      full_name = excluded.full_name, name_acronym = excluded.name_acronym,
      team_name = excluded.team_name, team_colour = excluded.team_colour,
      headshot_url = excluded.headshot_url
  `);
  for (const d of drivers) {
    upsert.run(
      SEASON, d.driver_number, d.full_name || d.broadcast_name || `#${d.driver_number}`,
      d.name_acronym || null, d.team_name || null, d.team_colour || null, d.headshot_url || null
    );
  }
}

async function syncResults() {
  // Ergebnisse für beendete, noch nicht gespeicherte Sessions holen
  const now = new Date().toISOString();
  const pending = db.prepare(`
    SELECT s.session_key, s.meeting_key FROM sessions s
    LEFT JOIN results r ON r.session_key = s.session_key
    WHERE r.session_key IS NULL AND s.is_cancelled = 0 AND s.date_end IS NOT NULL AND s.date_end < ?
  `).all(now);

  const insert = db.prepare('INSERT OR REPLACE INTO results (session_key, payload, fetched_at) VALUES (?, ?, datetime(\'now\'))');
  const touchedMeetings = new Set();

  for (const s of pending) {
    try {
      const data = await apiGet(`/session_result?session_key=${s.session_key}`);
      if (Array.isArray(data) && data.length > 0) {
        insert.run(s.session_key, JSON.stringify(data));
        touchedMeetings.add(s.meeting_key);
      }
    } catch (err) {
      console.error(`Ergebnis-Sync für Session ${s.session_key} fehlgeschlagen:`, err.message);
    }
  }
  for (const mk of touchedMeetings) recomputeMeeting(mk);
  return touchedMeetings.size;
}

async function fullSync() {
  await syncCalendar();
  await syncDrivers();
  await syncResults();
  db.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('last_sync', ?)").run(new Date().toISOString());
}

function startSyncLoop() {
  const run = () => fullSync().then(
    () => console.log(`[sync] OK ${new Date().toISOString()}`),
    (err) => console.error('[sync] Fehler:', err.message)
  );
  run();
  setInterval(run, 30 * 60 * 1000); // alle 30 Minuten
}

module.exports = { fullSync, startSyncLoop, SEASON };
