'use strict';
const { q } = require('./db');

// Punktesystem
const POINTS = {
  podiumExact: 5,   // richtiger Fahrer auf exakt richtiger Podiumsposition
  podiumWrongSpot: 2, // Fahrer ist auf dem Podium, aber falsche Position
  pole: 3,          // Pole-Position richtig getippt
  sprint: 3,        // Sprint-Sieger richtig getippt
};

async function getResultPositions(meetingKey, sessionName) {
  const row = await q.get(`
    SELECT r.payload FROM results r
    JOIN sessions s ON s.session_key = r.session_key
    WHERE s.meeting_key = ? AND s.session_name = ?
  `, [meetingKey, sessionName]);
  if (!row) return null;
  const data = JSON.parse(row.payload);
  // Map: Position -> Fahrernummer (nur klassifizierte Fahrer)
  const byPos = new Map();
  for (const e of data) {
    if (typeof e.position === 'number' && !e.dns && !e.dsq) byPos.set(e.position, e.driver_number);
  }
  return byPos;
}

function scoreTip(tip, raceResult, qualiResult, sprintResult) {
  const breakdown = [];
  let pole = 0, sprint = 0, podium = 0;

  if (qualiResult && tip.pole_driver != null) {
    if (qualiResult.get(1) === tip.pole_driver) {
      pole = POINTS.pole;
      breakdown.push({ what: 'pole', points: pole });
    }
  }
  if (sprintResult && tip.sprint_driver != null) {
    if (sprintResult.get(1) === tip.sprint_driver) {
      sprint = POINTS.sprint;
      breakdown.push({ what: 'sprint', points: sprint });
    }
  }
  if (raceResult) {
    const podiumDrivers = [raceResult.get(1), raceResult.get(2), raceResult.get(3)];
    const tipped = [tip.p1_driver, tip.p2_driver, tip.p3_driver];
    tipped.forEach((driver, i) => {
      if (driver == null) return;
      if (podiumDrivers[i] === driver) {
        podium += POINTS.podiumExact;
        breakdown.push({ what: `p${i + 1}_exact`, points: POINTS.podiumExact });
      } else if (podiumDrivers.includes(driver)) {
        podium += POINTS.podiumWrongSpot;
        breakdown.push({ what: `p${i + 1}_podium`, points: POINTS.podiumWrongSpot });
      }
    });
  }
  return { pole, sprint, podium, total: pole + sprint + podium, breakdown };
}

async function recomputeMeeting(meetingKey) {
  const raceResult = await getResultPositions(meetingKey, 'Race');
  const qualiResult = await getResultPositions(meetingKey, 'Qualifying');
  const sprintResult = await getResultPositions(meetingKey, 'Sprint');
  if (!raceResult && !qualiResult && !sprintResult) return;

  const tips = await q.all('SELECT * FROM tips WHERE meeting_key = ?', [meetingKey]);
  for (const tip of tips) {
    const s = scoreTip(tip, raceResult, qualiResult, sprintResult);
    await q.run(`
      INSERT INTO scores (user_id, meeting_key, points_pole, points_sprint, points_podium, total, breakdown)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, meeting_key) DO UPDATE SET
        points_pole = excluded.points_pole, points_sprint = excluded.points_sprint,
        points_podium = excluded.points_podium, total = excluded.total, breakdown = excluded.breakdown
    `, [tip.user_id, meetingKey, s.pole, s.sprint, s.podium, s.total, JSON.stringify(s.breakdown)]);
  }
}

async function recomputeAll() {
  const meetings = await q.all('SELECT DISTINCT meeting_key FROM tips');
  for (const m of meetings) await recomputeMeeting(m.meeting_key);
}

module.exports = { recomputeMeeting, recomputeAll, POINTS };
