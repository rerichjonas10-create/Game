#!/usr/bin/env python3
"""Fuellt den Ordner game/ (das, was die PC-App spielt und per Update laedt).

Aufruf: python3 tools/make-game-pack.py <dist-ordner> <version> [server.js] [zusatzdatei ...]
  <dist-ordner>  enthaelt apex-horizon.html (oder index.html) und alle *.txt
  <version>      sichtbare Version, z. B. 1.0.91
  server.js      Online-Server (Standard: game/apex-server.js bleibt wie er ist)
  zusatzdatei    z. B. zwei-spieler.js
Schreibt game/manifest.json mit Groesse + SHA-256 jeder Datei. Danach committen + pushen
(siehe tools/publish-game.sh), die App holt sich die neue Version beim naechsten Start.
"""
import hashlib, json, os, shutil, sys, time

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
game = os.path.join(root, 'game')
dist, version = sys.argv[1], sys.argv[2]
extra = sys.argv[3:]
os.makedirs(game, exist_ok=True)

src_html = os.path.join(dist, 'apex-horizon.html')
if not os.path.exists(src_html):
    src_html = os.path.join(dist, 'index.html')
assert os.path.exists(src_html), 'keine apex-horizon.html / index.html in ' + dist
html = open(src_html, 'rb').read()
assert ('Version ' + version).encode() in html, 'Startbildschirm zeigt nicht "Version %s"' % version

keep = {'apex-server.js', 'zwei-spieler.js', 'manifest.json'}
for n in os.listdir(game):          # alte Spieldateien weg (neue Liste kommt aus dist)
    if n not in keep:
        os.remove(os.path.join(game, n))
shutil.copyfile(src_html, os.path.join(game, 'apex-horizon.html'))
for n in sorted(os.listdir(dist)):
    if n.endswith('.txt'):
        shutil.copyfile(os.path.join(dist, n), os.path.join(game, n))
for f in extra:   # erster Zusatz = Server (heisst im Spielordner immer apex-server.js)
    n = os.path.basename(f)
    if f == extra[0] and n != 'zwei-spieler.js':
        n = 'apex-server.js'
    shutil.copyfile(f, os.path.join(game, n))
assert os.path.exists(os.path.join(game, 'apex-server.js')), 'apex-server.js fehlt'

files = {}
for n in sorted(os.listdir(game)):
    if n == 'manifest.json':
        continue
    b = open(os.path.join(game, n), 'rb').read()
    files[n] = {'size': len(b), 'sha256': hashlib.sha256(b).hexdigest()}
man = {'game': 'apex-horizon', 'version': version, 'built': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'files': files}
open(os.path.join(game, 'manifest.json'), 'w').write(json.dumps(man, indent=1))
print('game/ = Version %s, %d Dateien, %.1f MB' % (version, len(files), sum(f['size'] for f in files.values()) / 1e6))
