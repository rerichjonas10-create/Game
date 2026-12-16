#!/bin/bash
# Baut den Windows-Installer dist/APEX-HORIZON-Setup.exe (geht unter Linux, braucht nsis: apt-get install nsis)
set -e
cd "$(dirname "$0")"
VER=$(node -p "require('./package.json').version")
rm -rf dist
npx electron-builder --win dir --x64
makensis -V2 -DSRC="$PWD/dist/win-unpacked" -DVER="$VER" -DOUT="$PWD/dist/APEX-HORIZON-Setup.exe" installer/setup.nsi
ls -l dist/APEX-HORIZON-Setup.exe
