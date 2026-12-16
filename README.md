# APEX HORIZON

Open-World-Auto-Spiel von Jonas. Läuft im Browser (Claude-Artifact) und als eigenes PC-Spiel.

## PC-Spiel (Windows)
- `desktop/` – die App (Electron). Startmenü mit SPIELEN / ONLINE / ZU ZWEIT, Vollbild, starke Grafikkarte,
  eigener Online-Server (Port 8080, wie das alte `APEX HORIZON ONLINE.bat`), Spiel läuft auch ohne Internet.
  Übernimmt beim ersten Start den Spielstand aus dem alten Edge-/Chrome-Fenster (`http://localhost:8080`)
  und `zwei-spieler.js` / `auc-data.json` aus `Downloads\games\apex-horizon`.
- Installer bauen (Linux reicht, braucht `nsis`): `cd desktop && npm install && npm run dist:win` → `desktop/dist/APEX-HORIZON-Setup.exe`
- Spieldaten liegen nach der Installation in `%APPDATA%\APEX HORIZON\game`, Log in `%APPDATA%\APEX HORIZON\apex-app.log`.
- Tasten: F11 Vollbild an/aus, F10 zurück ins Startmenü.

## Updates für das PC-Spiel
- `game/` = die Spieldateien (apex-horizon.html, *.txt, apex-server.js) + `manifest.json` (Version, Größe, SHA-256).
- Die App prüft bei jedem Start **alle Branches** dieses Repos, nimmt die höchste Version und lädt nur geänderte Dateien
  (von raw.githubusercontent.com, nach Commit-SHA). Kein Merge nötig.
- Neue Version bereitstellen: `tools/publish-game.sh <dist> <version> <apex-server.js>` auf dem eigenen Branch.
