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

## Deployment-Tipp

Fürs Büro reicht ein kleiner Server/Raspberry Pi/Container im Netzwerk:

```bash
PORT=8080 node server.js
```

Bei öffentlichem Hosting einen Reverse-Proxy mit HTTPS davorschalten
(z. B. Caddy oder nginx).
