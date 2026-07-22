'use strict';
const { db } = require('./db');
const auth = require('./auth');
const { fullSync, SEASON } = require('./openf1');
const { recomputeAll, POINTS } = require('./scoring');

function json(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 100_000) { reject(new Error('Body zu gross')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Ungültiges JSON')); }
    });
    req.on('error', reject);
  });
}

function meetingSessions(meetingKey) {
  return db.prepare('SELECT * FROM sessions WHERE meeting_key = ? ORDER BY date_start').all(meetingKey);
}

function locksFor(sessions, now = new Date().toISOString()) {
  const find = (name) => sessions.find((s) => s.session_name === name && !s.is_cancelled);
  const lock = (s) => (s ? { at: s.date_start, locked: s.date_start <= now } : null);
  return {
    pole: lock(find('Qualifying')),
    sprint: lock(find('Sprint')),
    podium: lock(find('Race')),
  };
}

function resultSummary(meetingKey) {
  const rows = db.prepare(`
    SELECT s.session_name, r.payload FROM results r
    JOIN sessions s ON s.session_key = r.session_key
    WHERE s.meeting_key = ?
  `).all(meetingKey);
  const out = {};
  for (const row of rows) {
    const data = JSON.parse(row.payload);
    const top = data
      .filter((e) => typeof e.position === 'number' && e.position <= 10)
      .sort((a, b) => a.position - b.position)
      .map((e) => ({ position: e.position, driver_number: e.driver_number, dnf: !!e.dnf, dsq: !!e.dsq, points: e.points ?? null }));
    out[row.session_name] = top;
  }
  return out;
}

// Fremde Tipps erst zeigen, wenn das jeweilige Feld gesperrt ist (kein Abschreiben!)
function maskTip(tip, locks, isOwn) {
  const visible = (lock) => isOwn || (lock && lock.locked);
  return {
    user_id: tip.user_id,
    user_name: tip.user_name,
    pole_driver: visible(locks.pole) ? tip.pole_driver : (tip.pole_driver != null ? 'hidden' : null),
    sprint_driver: visible(locks.sprint) ? tip.sprint_driver : (tip.sprint_driver != null ? 'hidden' : null),
    p1_driver: visible(locks.podium) ? tip.p1_driver : (tip.p1_driver != null ? 'hidden' : null),
    p2_driver: visible(locks.podium) ? tip.p2_driver : (tip.p2_driver != null ? 'hidden' : null),
    p3_driver: visible(locks.podium) ? tip.p3_driver : (tip.p3_driver != null ? 'hidden' : null),
    updated_at: tip.updated_at,
  };
}

const handlers = {
  'POST /api/register': async (req, res) => {
    const { name, password } = await readBody(req);
    const trimmed = String(name || '').trim();
    if (trimmed.length < 2 || trimmed.length > 30) return json(res, 400, { error: 'Name muss 2–30 Zeichen lang sein.' });
    if (String(password || '').length < 6) return json(res, 400, { error: 'Passwort muss mindestens 6 Zeichen haben.' });
    const exists = db.prepare('SELECT id FROM users WHERE name = ?').get(trimmed);
    if (exists) return json(res, 409, { error: 'Dieser Name ist schon vergeben.' });
    const isFirst = db.prepare('SELECT COUNT(*) AS c FROM users').get().c === 0;
    const info = db.prepare('INSERT INTO users (name, pass_hash, is_admin) VALUES (?, ?, ?)')
      .run(trimmed, auth.hashPassword(String(password)), isFirst ? 1 : 0);
    const token = auth.createSessionToken(info.lastInsertRowid);
    json(res, 200, { id: Number(info.lastInsertRowid), name: trimmed, is_admin: isFirst ? 1 : 0 }, { 'set-cookie': auth.sessionCookie(token) });
  },

  'POST /api/login': async (req, res) => {
    const { name, password } = await readBody(req);
    const user = db.prepare('SELECT * FROM users WHERE name = ?').get(String(name || '').trim());
    if (!user || !auth.verifyPassword(String(password || ''), user.pass_hash)) {
      return json(res, 401, { error: 'Name oder Passwort falsch.' });
    }
    const token = auth.createSessionToken(user.id);
    json(res, 200, { id: user.id, name: user.name, is_admin: user.is_admin }, { 'set-cookie': auth.sessionCookie(token) });
  },

  'POST /api/logout': async (req, res) => {
    json(res, 200, { ok: true }, { 'set-cookie': auth.clearCookie() });
  },

  'GET /api/me': async (req, res) => {
    const user = auth.getUser(req);
    if (!user) return json(res, 401, { error: 'Nicht eingeloggt.' });
    json(res, 200, user);
  },

  'GET /api/drivers': async (req, res) => {
    if (!auth.getUser(req)) return json(res, 401, { error: 'Nicht eingeloggt.' });
    const drivers = db.prepare('SELECT * FROM drivers WHERE year = ? ORDER BY team_name, driver_number').all(SEASON);
    json(res, 200, drivers);
  },

  'GET /api/season': async (req, res) => {
    const user = auth.getUser(req);
    if (!user) return json(res, 401, { error: 'Nicht eingeloggt.' });
    const meetings = db.prepare('SELECT * FROM meetings WHERE year = ? ORDER BY date_start').all(SEASON);
    const myTips = db.prepare('SELECT * FROM tips WHERE user_id = ?').all(user.id);
    const myScores = db.prepare('SELECT * FROM scores WHERE user_id = ?').all(user.id);
    const tipByMeeting = new Map(myTips.map((t) => [t.meeting_key, t]));
    const scoreByMeeting = new Map(myScores.map((s) => [s.meeting_key, s]));

    const out = meetings.map((m) => {
      const sessions = meetingSessions(m.meeting_key);
      const locks = locksFor(sessions);
      const tip = tipByMeeting.get(m.meeting_key) || null;
      const score = scoreByMeeting.get(m.meeting_key) || null;
      return {
        ...m,
        sessions,
        locks,
        has_sprint: sessions.some((s) => s.session_name === 'Sprint'),
        my_tip: tip && {
          pole_driver: tip.pole_driver, sprint_driver: tip.sprint_driver,
          p1_driver: tip.p1_driver, p2_driver: tip.p2_driver, p3_driver: tip.p3_driver,
        },
        my_score: score && { total: score.total },
        results: resultSummary(m.meeting_key),
      };
    });
    const lastSync = db.prepare("SELECT value FROM kv WHERE key = 'last_sync'").get();
    json(res, 200, { season: SEASON, points: POINTS, meetings: out, last_sync: lastSync?.value || null });
  },

  'GET /api/meeting': async (req, res, params) => {
    const user = auth.getUser(req);
    if (!user) return json(res, 401, { error: 'Nicht eingeloggt.' });
    const key = Number(params.key);
    const meeting = db.prepare('SELECT * FROM meetings WHERE meeting_key = ?').get(key);
    if (!meeting) return json(res, 404, { error: 'Rennen nicht gefunden.' });
    const sessions = meetingSessions(key);
    const locks = locksFor(sessions);
    const tips = db.prepare(`
      SELECT t.*, u.name AS user_name FROM tips t JOIN users u ON u.id = t.user_id
      WHERE t.meeting_key = ? ORDER BY u.name COLLATE NOCASE
    `).all(key);
    const scores = db.prepare('SELECT user_id, points_pole, points_sprint, points_podium, total, breakdown FROM scores WHERE meeting_key = ?').all(key);
    json(res, 200, {
      meeting, sessions, locks,
      has_sprint: sessions.some((s) => s.session_name === 'Sprint'),
      tips: tips.map((t) => maskTip(t, locks, t.user_id === user.id)),
      scores: scores.map((s) => ({ ...s, breakdown: s.breakdown ? JSON.parse(s.breakdown) : [] })),
      results: resultSummary(key),
    });
  },

  'POST /api/tips': async (req, res) => {
    const user = auth.getUser(req);
    if (!user) return json(res, 401, { error: 'Nicht eingeloggt.' });
    const body = await readBody(req);
    const meetingKey = Number(body.meeting_key);
    const meeting = db.prepare('SELECT * FROM meetings WHERE meeting_key = ?').get(meetingKey);
    if (!meeting) return json(res, 404, { error: 'Rennen nicht gefunden.' });

    const sessions = meetingSessions(meetingKey);
    const locks = locksFor(sessions);
    const existing = db.prepare('SELECT * FROM tips WHERE user_id = ? AND meeting_key = ?').get(user.id, meetingKey);

    const validDriver = (n) => n == null || db.prepare('SELECT 1 FROM drivers WHERE year = ? AND driver_number = ?').get(SEASON, n);
    const norm = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

    const next = {
      pole_driver: existing?.pole_driver ?? null,
      sprint_driver: existing?.sprint_driver ?? null,
      p1_driver: existing?.p1_driver ?? null,
      p2_driver: existing?.p2_driver ?? null,
      p3_driver: existing?.p3_driver ?? null,
    };

    // Jedes Feld nur ändern, solange die zugehörige Session noch nicht gestartet ist
    const wants = (field) => Object.prototype.hasOwnProperty.call(body, field);
    const tryset = (field, lock, label) => {
      if (!wants(field)) return null;
      const value = norm(body[field]);
      if (value === next[field]) return null;
      if (!lock) return `${label}: für dieses Wochenende nicht verfügbar.`;
      if (lock.locked) return `${label}: Tippfrist ist abgelaufen.`;
      if (!validDriver(value)) return `${label}: unbekannter Fahrer.`;
      next[field] = value;
      return null;
    };

    const errors = [
      tryset('pole_driver', locks.pole, 'Pole'),
      tryset('sprint_driver', locks.sprint, 'Sprint'),
      tryset('p1_driver', locks.podium, 'P1'),
      tryset('p2_driver', locks.podium, 'P2'),
      tryset('p3_driver', locks.podium, 'P3'),
    ].filter(Boolean);
    if (errors.length) return json(res, 400, { error: errors.join(' ') });

    const podium = [next.p1_driver, next.p2_driver, next.p3_driver].filter((v) => v != null);
    if (new Set(podium).size !== podium.length) {
      return json(res, 400, { error: 'Ein Fahrer kann nur auf einer Podiumsposition stehen.' });
    }

    db.prepare(`
      INSERT INTO tips (user_id, meeting_key, pole_driver, sprint_driver, p1_driver, p2_driver, p3_driver, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, meeting_key) DO UPDATE SET
        pole_driver = excluded.pole_driver, sprint_driver = excluded.sprint_driver,
        p1_driver = excluded.p1_driver, p2_driver = excluded.p2_driver, p3_driver = excluded.p3_driver,
        updated_at = excluded.updated_at
    `).run(user.id, meetingKey, next.pole_driver, next.sprint_driver, next.p1_driver, next.p2_driver, next.p3_driver);

    json(res, 200, { ok: true, tip: next });
  },

  'GET /api/leaderboard': async (req, res) => {
    const user = auth.getUser(req);
    if (!user) return json(res, 401, { error: 'Nicht eingeloggt.' });
    const users = db.prepare('SELECT id, name FROM users ORDER BY name COLLATE NOCASE').all();
    const totals = db.prepare('SELECT user_id, SUM(total) AS total, SUM(points_pole) AS pole, SUM(points_sprint) AS sprint, SUM(points_podium) AS podium FROM scores GROUP BY user_id').all();
    const perMeeting = db.prepare(`
      SELECT s.user_id, s.meeting_key, s.total, m.country_code, m.circuit_short_name, m.date_start
      FROM scores s JOIN meetings m ON m.meeting_key = s.meeting_key ORDER BY m.date_start
    `).all();
    const totalMap = new Map(totals.map((t) => [t.user_id, t]));
    const rows = users.map((u) => ({
      user_id: u.id,
      name: u.name,
      total: totalMap.get(u.id)?.total || 0,
      pole: totalMap.get(u.id)?.pole || 0,
      sprint: totalMap.get(u.id)?.sprint || 0,
      podium: totalMap.get(u.id)?.podium || 0,
      races: perMeeting.filter((p) => p.user_id === u.id),
    })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    json(res, 200, { rows });
  },

  'POST /api/admin/sync': async (req, res) => {
    const user = auth.getUser(req);
    if (!user) return json(res, 401, { error: 'Nicht eingeloggt.' });
    if (!user.is_admin) return json(res, 403, { error: 'Nur für Admins.' });
    await fullSync();
    recomputeAll();
    json(res, 200, { ok: true });
  },
};

async function handleApi(req, res, pathname) {
  // /api/meeting/123 -> Handler mit Parameter
  const meetingMatch = pathname.match(/^\/api\/meeting\/(\d+)$/);
  if (meetingMatch && req.method === 'GET') {
    return handlers['GET /api/meeting'](req, res, { key: meetingMatch[1] });
  }
  const handler = handlers[`${req.method} ${pathname}`];
  if (!handler) return json(res, 404, { error: 'Nicht gefunden.' });
  try {
    await handler(req, res);
  } catch (err) {
    console.error(`API-Fehler ${req.method} ${pathname}:`, err);
    if (!res.headersSent) json(res, 500, { error: 'Serverfehler: ' + err.message });
  }
}

module.exports = { handleApi };
