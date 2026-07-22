'use strict';
// Smoke-Test: startet den Server mit isolierter Test-DB (Fantasie-Saison 1999)
// und prüft Registrierung, Tippfristen, Verdeckung, Auswertung und Rangliste.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');

const TMP = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tippspiel-test-'));
process.env.DATA_DIR = TMP;
process.env.SEASON = '1999';
process.env.PORT = '3999';

const { q, ready } = require('../src/db');
const { recomputeMeeting } = require('../src/scoring');

const iso = (offsetHours) => new Date(Date.now() + offsetHours * 3600 * 1000).toISOString();

async function seed() {
  const drivers = [
    [1, 'Max Verstappen', 'VER', 'Red Bull Racing', '3671C6'],
    [16, 'Charles Leclerc', 'LEC', 'Ferrari', 'E8002D'],
    [44, 'Lewis Hamilton', 'HAM', 'Ferrari', 'E8002D'],
    [81, 'Oscar Piastri', 'PIA', 'McLaren', 'FF8000'],
  ];
  for (const [num, name, acr, team, colour] of drivers) {
    await q.run('INSERT INTO drivers (year, driver_number, full_name, name_acronym, team_name, team_colour) VALUES (1999, ?, ?, ?, ?, ?)',
      [num, name, acr, team, colour]);
  }

  await q.run("INSERT INTO meetings (meeting_key, year, name, location, country_name, country_code, circuit_short_name, date_start) VALUES (900, 1999, 'Vergangenheit GP', 'Testhausen', 'Testland', 'TST', 'Testring', ?)", [iso(-72)]);
  await q.run("INSERT INTO sessions (session_key, meeting_key, session_type, session_name, date_start, date_end) VALUES (901, 900, 'Qualifying', 'Qualifying', ?, ?)", [iso(-50), iso(-49)]);
  await q.run("INSERT INTO sessions (session_key, meeting_key, session_type, session_name, date_start, date_end) VALUES (902, 900, 'Race', 'Race', ?, ?)", [iso(-26), iso(-24)]);

  await q.run("INSERT INTO meetings (meeting_key, year, name, location, country_name, country_code, circuit_short_name, date_start) VALUES (910, 1999, 'Zukunft GP', 'Testhausen', 'Testland', 'TST', 'Testring', ?)", [iso(24)]);
  await q.run("INSERT INTO sessions (session_key, meeting_key, session_type, session_name, date_start, date_end) VALUES (911, 910, 'Qualifying', 'Qualifying', ?, ?)", [iso(24), iso(25)]);
  await q.run("INSERT INTO sessions (session_key, meeting_key, session_type, session_name, date_start, date_end) VALUES (912, 910, 'Race', 'Race', ?, ?)", [iso(48), iso(50)]);

  // Ergebnisse Vergangenheit: Pole = 16 | Rennen: 1., 16., 44.
  const quali = [{ position: 1, driver_number: 16 }, { position: 2, driver_number: 1 }, { position: 3, driver_number: 44 }];
  const race = [{ position: 1, driver_number: 1 }, { position: 2, driver_number: 16 }, { position: 3, driver_number: 44 }, { position: 4, driver_number: 81 }];
  await q.run('INSERT INTO results (session_key, payload) VALUES (901, ?)', [JSON.stringify(quali)]);
  await q.run('INSERT INTO results (session_key, payload) VALUES (902, ?)', [JSON.stringify(race)]);
}

async function main() {
  await ready;
  await seed();
  require('../server');
  await new Promise((r) => setTimeout(r, 400));

  const base = 'http://localhost:3999';
  const jar = {};
  const call = async (who, method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'content-type': 'application/json', ...(jar[who] ? { cookie: jar[who] } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) jar[who] = setCookie.split(';')[0];
    return { status: res.status, data: await res.json() };
  };

  // Registrierung: erster User wird Admin
  let r = await call('anna', 'POST', '/api/register', { name: 'Anna', password: 'geheim123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.is_admin, 1, 'Erster User muss Admin sein');
  r = await call('ben', 'POST', '/api/register', { name: 'Ben', password: 'geheim123' });
  assert.equal(r.data.is_admin, 0, 'Zweiter User darf kein Admin sein');

  // Doppelter Name abgelehnt
  r = await call('x', 'POST', '/api/register', { name: 'anna', password: 'geheim123' });
  assert.equal(r.status, 409, 'Namen sind case-insensitive eindeutig');

  // Login mit falschem Passwort
  r = await call('x', 'POST', '/api/login', { name: 'Anna', password: 'falsch123' });
  assert.equal(r.status, 401);

  // Saison enthält beide Meetings
  r = await call('anna', 'GET', '/api/season');
  assert.equal(r.status, 200);
  assert.equal(r.data.meetings.length, 2);

  // Tipp auf Zukunfts-GP klappt
  r = await call('anna', 'POST', '/api/tips', { meeting_key: 910, pole_driver: 16, p1_driver: 1, p2_driver: 44, p3_driver: 81 });
  assert.equal(r.status, 200, JSON.stringify(r.data));

  // Doppelter Fahrer auf dem Podium abgelehnt
  r = await call('anna', 'POST', '/api/tips', { meeting_key: 910, p1_driver: 1, p2_driver: 1, p3_driver: 81 });
  assert.equal(r.status, 400);

  // Tipp auf Vergangenheits-GP abgelehnt (Frist abgelaufen)
  r = await call('anna', 'POST', '/api/tips', { meeting_key: 900, p1_driver: 1, p2_driver: 16, p3_driver: 44 });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /frist/i);

  // Ben sieht Annas Zukunfts-Tipp nur verdeckt
  r = await call('ben', 'GET', '/api/meeting/910');
  const annaTip = r.data.tips.find((t) => t.user_name === 'Anna');
  assert.equal(annaTip.p1_driver, 'hidden', 'Fremde Tipps müssen vor der Frist verdeckt sein');
  assert.equal(annaTip.pole_driver, 'hidden');

  // Anna sieht ihren eigenen Tipp offen
  r = await call('anna', 'GET', '/api/meeting/910');
  assert.equal(r.data.tips.find((t) => t.user_name === 'Anna').p1_driver, 1);

  // Auswertung: Tipps für das vergangene Rennen direkt einfügen und neu berechnen
  // Anna: Pole 16 (+3), P1=1 exakt (+5), P2=44 Podium falscher Platz (+2), P3=81 daneben (0) => 10
  // Ben:  Pole 1 (0),  P1=16 Podium falscher Platz (+2), P2=1 Podium falscher Platz (+2), P3=44 exakt (+5) => 9
  await q.run('INSERT INTO tips (user_id, meeting_key, pole_driver, p1_driver, p2_driver, p3_driver) VALUES (1, 900, 16, 1, 44, 81)');
  await q.run('INSERT INTO tips (user_id, meeting_key, pole_driver, p1_driver, p2_driver, p3_driver) VALUES (2, 900, 1, 16, 1, 44)');
  await recomputeMeeting(900);

  r = await call('anna', 'GET', '/api/leaderboard');
  const rows = r.data.rows;
  assert.equal(rows[0].name, 'Anna');
  assert.equal(rows[0].total, 10, `Anna erwartet 10 Punkte, hat ${rows[0].total}`);
  assert.equal(rows[1].name, 'Ben');
  assert.equal(rows[1].total, 9, `Ben erwartet 9 Punkte, hat ${rows[1].total}`);

  // Nach Rennende sieht Ben Annas Tipp offen + Punkte im Renn-Detail
  r = await call('ben', 'GET', '/api/meeting/900');
  assert.equal(r.data.tips.find((t) => t.user_name === 'Anna').p1_driver, 1);
  assert.equal(r.data.results.Race[0].driver_number, 1);
  assert.equal(r.data.scores.find((s) => s.user_id === 1).total, 10);

  // Admin-Sync: Ben (kein Admin) abgelehnt
  r = await call('ben', 'POST', '/api/admin/sync');
  assert.equal(r.status, 403);

  // Logout
  r = await call('ben', 'POST', '/api/logout');
  r = await call('ben', 'GET', '/api/me');
  assert.equal(r.status, 401);

  console.log('✅ Alle Smoke-Tests bestanden');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Test fehlgeschlagen:', err);
  process.exit(1);
});
