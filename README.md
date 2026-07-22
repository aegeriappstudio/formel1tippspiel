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
- **Datenbank:** SQLite-Datei unter `data/tippspiel.sqlite`
- Sessions/Passwörter: HMAC-signierte Cookies + scrypt-Hashes (nur Node-Bordmittel)

## Tests

```bash
npm test
```

Startet den Server auf einem Testport und prüft Registrierung, Login,
Tippabgabe, Fristen-Sperren, Auswertung und Rangliste.

## Deployment auf Render.com (empfohlen)

Das Repo enthält eine fertige `render.yaml` (Blueprint) mit persistentem
Speicher für die Datenbank. So geht's:

1. Konto auf [render.com](https://render.com) erstellen (Login mit GitHub).
2. Im Dashboard **New → Blueprint** wählen.
3. Dieses GitHub-Repo (`formel1tippspiel`) verbinden und auswählen.
4. Render liest die `render.yaml` und zeigt den Service an → **Apply** klicken.
5. Nach ein paar Minuten läuft die App unter
   `https://formel1-tippspiel.onrender.com` (URL steht im Dashboard) —
   HTTPS inklusive. Diesen Link einfach an die Kollegen schicken.

Wichtig:

- Der **Starter-Plan** (ca. 7 $/Monat) ist nötig, weil die SQLite-Datenbank
  eine persistente Disk braucht. Auf dem Free-Plan gehen bei jedem Neustart
  alle Tipps und Konten verloren.
- Jeder Push auf den verbundenen Branch deployt automatisch neu.
- **Als Erstes selbst registrieren** — der erste Benutzer wird Admin.

## Alternative: Docker (eigener Server / VPS / Firmenserver)

```bash
docker compose up -d
```

Die App läuft dann auf Port 3000, die Datenbank liegt im Docker-Volume
`tippspiel-data`. Bei öffentlichem Hosting einen Reverse-Proxy mit HTTPS
davorschalten (z. B. Caddy oder nginx).
