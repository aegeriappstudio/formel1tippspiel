'use strict';

const $ = (sel) => document.querySelector(sel);
const state = { me: null, drivers: new Map(), season: null, authMode: 'login', countdownTimer: null };

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

/* ---------- Hilfsfunktionen ---------- */

function fmtDate(iso) {
  return new Date(iso).toLocaleString('de-CH', {
    weekday: 'short', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}

function fmtDay(iso) {
  return new Date(iso).toLocaleDateString('de-CH', { day: '2-digit', month: 'long', year: 'numeric' });
}

function driverLabel(num) {
  if (num == null) return '—';
  if (num === 'hidden') return '🔒 verdeckt';
  const d = state.drivers.get(Number(num));
  return d ? d.full_name : `#${num}`;
}

function driverChip(num) {
  if (num == null) return '<span class="muted">—</span>';
  if (num === 'hidden') return '<span class="muted">🔒 verdeckt</span>';
  const d = state.drivers.get(Number(num));
  if (!d) return `#${num}`;
  const colour = d.team_colour ? `#${d.team_colour}` : 'var(--muted)';
  return `<span class="driver-chip"><span class="team-dot" style="background:${colour}"></span>${esc(d.full_name)} <span class="muted">(${esc(d.team_name || '')})</span></span>`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function driverOptions(selected) {
  let html = '<option value="">— kein Tipp —</option>';
  const sorted = [...state.drivers.values()].sort((a, b) =>
    (a.team_name || '').localeCompare(b.team_name || '') || a.driver_number - b.driver_number);
  for (const d of sorted) {
    const sel = Number(selected) === d.driver_number ? ' selected' : '';
    html += `<option value="${d.driver_number}"${sel}>${esc(d.full_name)} · ${esc(d.team_name || '')}</option>`;
  }
  return html;
}

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  $(`#view-${name}`).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
}

/* ---------- Auth ---------- */

function setupAuth() {
  $('#auth-switch').addEventListener('click', (e) => {
    e.preventDefault();
    state.authMode = state.authMode === 'login' ? 'register' : 'login';
    const isLogin = state.authMode === 'login';
    $('#auth-title').textContent = isLogin ? 'Anmelden' : 'Registrieren';
    $('#auth-submit').textContent = isLogin ? 'Anmelden' : 'Konto erstellen';
    $('#auth-switch-text').textContent = isLogin ? 'Noch kein Konto?' : 'Schon registriert?';
    $('#auth-switch').textContent = isLogin ? 'Jetzt registrieren' : 'Zum Login';
    $('#auth-error').classList.add('hidden');
  });

  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#auth-error').classList.add('hidden');
    try {
      const me = await api(`/api/${state.authMode}`, {
        method: 'POST',
        body: { name: $('#auth-name').value, password: $('#auth-pass').value },
      });
      state.me = me;
      await enterApp();
    } catch (err) {
      $('#auth-error').textContent = err.message;
      $('#auth-error').classList.remove('hidden');
    }
  });

  $('#btn-logout').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' });
    location.reload();
  });

  $('#btn-sync').addEventListener('click', async () => {
    const btn = $('#btn-sync');
    btn.disabled = true;
    btn.textContent = '⏳ Sync…';
    try {
      await api('/api/admin/sync', { method: 'POST' });
      await loadSeason();
      renderRaces();
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔄 Sync';
    }
  });
}

/* ---------- Daten laden ---------- */

async function loadSeason() {
  const [seasonData, drivers] = await Promise.all([api('/api/season'), api('/api/drivers')]);
  state.season = seasonData;
  state.drivers = new Map(drivers.map((d) => [d.driver_number, d]));
  $('#season-label').textContent = seasonData.season;
  $('#last-sync').textContent = seasonData.last_sync
    ? `Letzter Datenabgleich: ${fmtDate(seasonData.last_sync)}`
    : 'Noch kein Datenabgleich';
}

async function enterApp() {
  $('#nav').classList.remove('hidden');
  $('#user-box').classList.remove('hidden');
  $('#user-name').textContent = state.me.name;
  if (state.me.is_admin) $('#btn-sync').classList.remove('hidden');
  await loadSeason();
  renderRaces();
  showView('races');
}

/* ---------- Rennkalender ---------- */

function meetingStatus(m) {
  if (m.sessions && m.sessions.length && m.sessions.every((s) => s.is_cancelled)) return 'cancelled';
  const raceLock = m.locks.podium;
  if (m.results.Race) return 'finished';
  if (raceLock && raceLock.locked) return 'running';
  return 'upcoming';
}

function nextDeadline(m) {
  const now = new Date().toISOString();
  const candidates = [m.locks.pole, m.locks.sprint, m.locks.podium]
    .filter((l) => l && !l.locked && l.at > now)
    .map((l) => l.at)
    .sort();
  return candidates[0] || null;
}

function tipComplete(m) {
  const t = m.my_tip;
  if (!t) return false;
  const base = t.pole_driver != null && t.p1_driver != null && t.p2_driver != null && t.p3_driver != null;
  return m.has_sprint ? base && t.sprint_driver != null : base;
}

function renderRaces() {
  const { meetings } = state.season;
  const now = new Date().toISOString();

  // Banner: nächstes anstehendes Rennwochenende
  const next = meetings.find((m) => meetingStatus(m) !== 'finished' && nextDeadline(m));
  const banner = $('#next-race-banner');
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  if (next) {
    const deadline = nextDeadline(next);
    const deadlineLabel = !next.locks.pole.locked ? 'Tippfrist Pole (Quali-Start)'
      : (next.has_sprint && !next.locks.sprint.locked) ? 'Tippfrist Sprint-Sieger'
      : 'Tippfrist Podium (Rennstart)';
    banner.innerHTML = `
      <div class="card">
        <h2>Nächstes Rennen: ${esc(next.name)} ${flagImg(next)}</h2>
        <p class="muted">${esc(next.circuit_short_name || next.location || '')} · ${fmtDay(next.date_start)}</p>
        <p>${deadlineLabel}: <strong>${fmtDate(deadline)}</strong></p>
        <p class="countdown" id="countdown"></p>
        <button class="primary" onclick="openRace(${next.meeting_key})">${tipComplete(next) ? 'Tipp ansehen / ändern' : 'Jetzt tippen!'}</button>
      </div>`;
    const tick = () => {
      const ms = new Date(deadline) - new Date();
      if (ms <= 0) { $('#countdown').textContent = 'Frist abgelaufen'; return; }
      const d = Math.floor(ms / 86400000);
      const h = Math.floor(ms / 3600000) % 24;
      const mi = Math.floor(ms / 60000) % 60;
      const s = Math.floor(ms / 1000) % 60;
      $('#countdown').textContent = `⏱ ${d > 0 ? d + ' Tage, ' : ''}${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };
    tick();
    state.countdownTimer = setInterval(tick, 1000);
  } else {
    banner.innerHTML = '';
  }

  const list = $('#races-list');
  list.innerHTML = meetings.map((m) => {
    const status = meetingStatus(m);
    const badges = [];
    if (m.has_sprint) badges.push('<span class="badge sprint">Sprint</span>');
    if (status === 'cancelled') {
      badges.push('<span class="badge">Abgesagt</span>');
    } else if (status === 'finished') {
      const pts = m.my_score ? m.my_score.total : 0;
      badges.push(`<span class="badge gold">${pts} Pkt.</span>`);
    } else if (status === 'running') {
      badges.push('<span class="badge">Ergebnis ausstehend</span>');
    } else if (tipComplete(m)) {
      badges.push('<span class="badge ok">✓ Getippt</span>');
    } else if (m.my_tip) {
      badges.push('<span class="badge warn">Tipp unvollständig</span>');
    } else {
      badges.push('<span class="badge warn">Tipp fehlt</span>');
    }
    return `
      <div class="race-row ${status === 'finished' || status === 'cancelled' ? 'past' : ''}" onclick="openRace(${m.meeting_key})">
        ${flagImg(m)}
        <div class="race-main">
          <div class="race-name">${esc(m.name)}</div>
          <div class="race-date">${esc(m.circuit_short_name || '')} · ${fmtDay(m.date_start)}</div>
        </div>
        <div class="badges">${badges.join('')}</div>
      </div>`;
  }).join('');
}

function flagImg(m) {
  return m.country_flag
    ? `<img class="flag" src="${esc(m.country_flag)}" alt="${esc(m.country_code || '')}">`
    : '';
}

/* ---------- Renn-Detail ---------- */

async function openRace(meetingKey) {
  const data = await api(`/api/meeting/${meetingKey}`);
  const m = data.meeting;
  const myTip = data.tips.find((t) => t.user_id === state.me.id) || {};

  const field = (key, label, lock, value) => {
    if (!lock) return '';
    const locked = lock.locked;
    return `
      <div class="tip-field ${locked ? 'locked' : ''}">
        <label>${label}</label>
        <select id="tip-${key}" ${locked ? 'disabled' : ''}>${driverOptions(value)}</select>
        <div class="lock-info">${locked ? '🔒 Frist abgelaufen' : '⏳ bis ' + fmtDate(lock.at)}</div>
      </div>`;
  };

  const cancelled = data.sessions.length > 0 && data.sessions.every((s) => s.is_cancelled);
  const sessionRows = data.sessions
    .map((s) => `<tr><td>${esc(s.session_name)}</td><td>${fmtDate(s.date_start)}${s.is_cancelled ? ' <span class="badge warn">abgesagt</span>' : ''}</td></tr>`)
    .join('');

  // Ergebnisse
  let resultsHtml = '';
  const resultBlock = (title, rows, count) => {
    if (!rows) return '';
    const top = rows.slice(0, count);
    return `
      <h3>${title}</h3>
      <table>
        <tr><th>Pos.</th><th>Fahrer</th></tr>
        ${top.map((r) => `<tr><td class="pos-${r.position}">${r.position}.</td><td>${driverChip(r.driver_number)}${r.dsq ? ' <span class="badge warn">DSQ</span>' : ''}</td></tr>`).join('')}
      </table>`;
  };
  resultsHtml += resultBlock('🏁 Rennergebnis (Top 10)', data.results.Race, 10);
  resultsHtml += resultBlock('⚡ Sprint (Top 3)', data.results.Sprint, 3);
  if (data.results.Qualifying) {
    resultsHtml += resultBlock('🕐 Qualifying (Top 3)', data.results.Qualifying, 3);
  }

  // Tipps aller Mitspieler
  const scoreByUser = new Map(data.scores.map((s) => [s.user_id, s]));
  const hasAnyResult = Object.keys(data.results).length > 0;
  const tipsRows = data.tips.map((t) => {
    const sc = scoreByUser.get(t.user_id);
    return `<tr>
      <td><strong>${esc(t.user_name)}</strong>${t.user_id === state.me.id ? ' <span class="muted">(du)</span>' : ''}</td>
      <td>${driverChip(t.pole_driver)}</td>
      ${data.has_sprint ? `<td>${driverChip(t.sprint_driver)}</td>` : ''}
      <td>${driverChip(t.p1_driver)}</td>
      <td>${driverChip(t.p2_driver)}</td>
      <td>${driverChip(t.p3_driver)}</td>
      ${hasAnyResult ? `<td class="leader-total">${sc ? sc.total : 0}</td>` : ''}
    </tr>`;
  }).join('');

  $('#race-detail').innerHTML = `
    <div class="card">
      <h2>${esc(m.name)} ${flagImg(m)}</h2>
      <p class="muted">${esc(m.official_name || '')}</p>
      <p class="muted">${esc(m.circuit_short_name || '')}, ${esc(m.country_name || '')} · ${fmtDay(m.date_start)}</p>
      <table style="max-width:420px">${sessionRows}</table>
    </div>

    ${cancelled ? '<div class="card"><p class="muted" style="margin:0">🚫 Dieses Rennwochenende wurde abgesagt — hier gibt es nichts zu tippen.</p></div>' : `
    <div class="card">
      <h2>🎯 Dein Tipp</h2>
      <div class="tip-grid">
        ${field('pole_driver', 'Pole-Position', data.locks.pole, myTip.pole_driver)}
        ${data.has_sprint ? field('sprint_driver', 'Sprint-Sieger', data.locks.sprint, myTip.sprint_driver) : ''}
        ${field('p1_driver', '🥇 P1 (Sieger)', data.locks.podium, myTip.p1_driver)}
        ${field('p2_driver', '🥈 P2', data.locks.podium, myTip.p2_driver)}
        ${field('p3_driver', '🥉 P3', data.locks.podium, myTip.p3_driver)}
      </div>
      <p id="tip-msg"></p>
      <button class="primary" id="btn-save-tip">Tipp speichern</button>
    </div>`}

    ${resultsHtml ? `<div class="card">${resultsHtml}</div>` : ''}

    <div class="card">
      <h2>👥 Tipps aller Mitspieler</h2>
      ${data.tips.length === 0 ? '<p class="muted">Noch keine Tipps abgegeben.</p>' : `
      <div style="overflow-x:auto">
      <table>
        <tr><th>Name</th><th>Pole</th>${data.has_sprint ? '<th>Sprint</th>' : ''}<th>P1</th><th>P2</th><th>P3</th>${hasAnyResult ? '<th>Punkte</th>' : ''}</tr>
        ${tipsRows}
      </table>
      </div>`}
      <p class="muted" style="margin-bottom:0">🔒 Verdeckte Tipps werden sichtbar, sobald die jeweilige Frist abgelaufen ist.</p>
    </div>`;

  $('#btn-save-tip')?.addEventListener('click', async () => {
    const msg = $('#tip-msg');
    msg.className = '';
    const body = { meeting_key: meetingKey };
    for (const key of ['pole_driver', 'sprint_driver', 'p1_driver', 'p2_driver', 'p3_driver']) {
      const el = $(`#tip-${key}`);
      if (el && !el.disabled) body[key] = el.value === '' ? null : Number(el.value);
    }
    try {
      await api('/api/tips', { method: 'POST', body });
      msg.textContent = '✓ Tipp gespeichert!';
      msg.className = 'success';
      await loadSeason();
      renderRaces();
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'error';
    }
  });

  showView('race-detail');
}
window.openRace = openRace;

/* ---------- Rangliste ---------- */

async function renderLeaderboard() {
  const { rows } = await api('/api/leaderboard');
  if (rows.length === 0) {
    $('#leaderboard').innerHTML = '<p class="muted">Noch keine Mitspieler.</p>';
    return;
  }
  $('#leaderboard').innerHTML = `
    <div style="overflow-x:auto">
    <table>
      <tr><th>#</th><th>Name</th><th>Podium</th><th>Pole</th><th>Sprint</th><th>Total</th></tr>
      ${rows.map((r, i) => `
        <tr class="${i === 0 && r.total > 0 ? 'rank-1' : ''}">
          <td>${i + 1}.</td>
          <td>${esc(r.name)}${r.user_id === state.me.id ? ' <span class="muted">(du)</span>' : ''}</td>
          <td>${r.podium}</td>
          <td>${r.pole}</td>
          <td>${r.sprint}</td>
          <td class="leader-total">${r.total}</td>
        </tr>`).join('')}
    </table>
    </div>`;
}

/* ---------- Navigation & Start ---------- */

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const view = btn.dataset.view;
    if (view === 'leaderboard') await renderLeaderboard();
    if (view === 'races') { await loadSeason(); renderRaces(); }
    showView(view);
  });
});

$('#btn-back').addEventListener('click', async () => {
  await loadSeason();
  renderRaces();
  showView('races');
});

setupAuth();

(async () => {
  try {
    state.me = await api('/api/me');
    await enterApp();
  } catch {
    showView('auth');
  }
})();
