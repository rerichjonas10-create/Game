#!/bin/bash
# Neue Spielversion fuer die PC-App bereitstellen.
# Die App (desktop/) schaut bei jedem Start alle Branches dieses Repos an, nimmt die hoechste Version
# aus game/manifest.json und laedt nur geaenderte Dateien. Es reicht also, game/ auf dem EIGENEN Branch zu pushen.
#
# Aufruf (im Repo-Klon, auf dem Branch, auf den du pushen darfst):
#   tools/publish-game.sh <dist-ordner mit apex-horizon.html + *.txt> <version> <apex-server.js> [zwei-spieler.js]
# Beispiel (Quellstand src-current):
#   cd src && python3 build.py && cp ../jungle.txt web/dist/
#   tools/publish-game.sh src/web/dist 1.0.91 src/srv/apex-server.js
# Optional: PUBLISH_MSG_EXTRA="Co-Authored-By: ..." haengt Zeilen an die Commit-Nachricht.
set -e
cd "$(dirname "$0")/.."
DIST=$1; VER=$2; shift 2
BR=$(git rev-parse --abbrev-ref HEAD)
# game/ vom letzten Stand holen, damit nur geaenderte Dateien hochgeladen werden
if [ ! -f game/manifest.json ]; then
  git fetch -q origin claude/project-thread-nt8teo
  git checkout FETCH_HEAD -- game tools desktop .gitignore README.md
fi
python3 tools/make-game-pack.py "$DIST" "$VER" "$@"
git add game
git commit -qm "Spiel v$VER fuer die PC-App" ${PUBLISH_MSG_EXTRA:+-m "$PUBLISH_MSG_EXTRA"} || true
for i in 1 2 3 4; do git push -u origin "$BR" && break; sleep $((i*4)); done
echo "Fertig: Die PC-App laedt v$VER beim naechsten Start."
