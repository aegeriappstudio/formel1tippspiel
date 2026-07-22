# 🏎️ Formel-1-Tippspiel

Ein Tippspiel für dich und deine Arbeitskollegen — mit automatischem Rennkalender,
Fahrerdaten und Ergebnis-Auswertung über die kostenlose [OpenF1-API](https://openf1.org).

Komplett ohne externe Abhängigkeiten: nur **Node.js ≥ 22** wird benötigt (kein `npm install`).

## Starten

```bash
node server.js
```

Danach im Browser öffnen: **http://localhost:3000**

Optionale Umgebungsvariablen:

| Variable   | Standard          | Beschreibung                          |
|------------|-------------------|---------------------------------------|
| `PORT`     | `3000`            | HTTP-Port                             |
| `SEASON`   | aktuelles Jahr    | F1-Saison, die getippt wird           |
| `DATA_DIR` | `./data`          | Ablageort für SQLite-DB und Secret    |

## So funktioniert's

- **Registrieren:** Jeder Kollege erstellt ein Konto (Name + Passwort).
  Der **erste registrierte Benutzer ist automatisch Admin** und kann den
  Daten-Sync manuell anstossen (läuft sonst automatisch alle 30 Minuten).
- **Tippen:** Pro Rennwochenende tippst du:
  - 🕐 **Pole-Position** — bis zum Start des Qualifyings
  - ⚡ **Sprint-Sieger** (nur an Sprint-Wochenenden) — bis zum Sprint-Start
  - 🏁 **Podium P1/P2/P3** — bis zum Rennstart
- **Fair play:** Die Tipps der anderen sind bis zur jeweiligen Frist verdeckt.
- **Auswertung:** Ergebnisse werden automatisch von OpenF1 geholt und die
  Punkte berechnet — keine manuelle Pflege nötig.

## Punktesystem

| Tipp                                            | Punkte |
|--------------------------------------------------|--------|
| Fahrer auf exakt richtiger Podiumsposition       | 5 (pro Position) |
| Fahrer auf dem Podium, aber falsche Position     | 2      |
| Pole-Position richtig                            | 3      |
| Sprint-Sieger richtig                            | 3      |

Maximal 18 Punkte pro normalem Wochenende, 21 an Sprint-Wochenenden.
Das Punktesystem lässt sich in `src/scoring.js` (Konstante `POINTS`) anpassen.

## Technik

- **Backend:** Node.js (eingebautes `node:sqlite`, kein Framework)
- **Frontend:** Vanilla-JS-Single-Page-App (`public/`)
- **Datenquelle:** [OpenF1 API](https://openf1.org/docs) — Kalender (`/meetings`, `/sessions`),
  Fahrer (`/drivers`), Ergebnisse (`/session_result`)
- **Datenbank:** lokal eine SQLite-Datei unter `data/tippspiel.sqlite`;
  alternativ [Turso/libSQL](https://turso.tech) via `TURSO_DATABASE_URL` +
  `TURSO_AUTH_TOKEN` (fürs Gratis-Hosting ohne persistente Disk)
- Sessions/Passwörter: HMAC-signierte Cookies + scrypt-Hashes (nur Node-Bordmittel)

## Tests

```bash
npm test
```

Startet den Server auf einem Testport und prüft Registrierung, Login,
Tippabgabe, Fristen-Sperren, Auswertung und Rangliste.

## Gratis-Deployment: Render Free + Turso (empfohlen)

Komplett kostenlos, keine Kreditkarte nötig. Die Daten liegen in einer
kostenlosen [Turso](https://turso.tech)-Cloud-Datenbank (SQLite-kompatibel),
weil der Render-Free-Plan keinen persistenten Speicher hat.

**Schritt 1 — Turso-Datenbank anlegen (~2 Minuten):**

1. Auf [turso.tech](https://turso.tech) mit GitHub einloggen (Free-Plan).
2. Im Dashboard eine neue Datenbank erstellen (Name egal, z. B. `tippspiel`).
3. Zwei Werte kopieren: die **Datenbank-URL** (`libsql://…turso.io`) und ein
   **Auth-Token** (im Dashboard unter „Generate Token" erzeugen).

**Schritt 2 — App auf Render deployen:**

1. Konto auf [render.com](https://render.com) erstellen (Login mit GitHub).
2. Im Dashboard **New → Blueprint** wählen.
3. Dieses GitHub-Repo (`formel1tippspiel`) verbinden und auswählen.
4. Render liest die `render.yaml` und fragt nach `TURSO_DATABASE_URL` und
   `TURSO_AUTH_TOKEN` → die Werte aus Schritt 1 eintragen → **Apply**.
5. Nach ein paar Minuten läuft die App unter
   `https://formel1-tippspiel.onrender.com` (URL steht im Dashboard) —
   HTTPS inklusive. Diesen Link an die Kollegen schicken.

Gut zu wissen:

- **Free-Plan-Kompromiss:** Nach 15 Minuten ohne Besucher schläft die App ein;
  der erste Aufruf danach dauert ~30–60 Sekunden. Die Daten sind davon nicht
  betroffen (liegen bei Turso). Wer das vermeiden will, richtet bei
  [cron-job.org](https://cron-job.org) (gratis) einen Ping alle 10 Minuten
  auf die App-URL ein — die 750 Gratis-Stunden pro Monat reichen für 24/7.
- Jeder Push auf den verbundenen Branch deployt automatisch neu.
- **Als Erstes selbst registrieren** — der erste Benutzer wird Admin.
- Ohne `TURSO_DATABASE_URL` nutzt die App automatisch eine lokale
  SQLite-Datei — lokal ist also weiterhin kein `npm install` nötig.

## Alternative: Docker (eigener Server / VPS / Firmenserver)

```bash
docker compose up -d
```

Die App läuft dann auf Port 3000, die Datenbank liegt im Docker-Volume
`tippspiel-data`. Bei öffentlichem Hosting einen Reverse-Proxy mit HTTPS
davorschalten (z. B. Caddy oder nginx).
