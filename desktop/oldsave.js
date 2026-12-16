// Spielstand aus dem bisherigen PC-Spiel (Edge/Chrome-Fenster auf http://localhost:8080) uebernehmen.
// Liest den localStorage des Browsers (LevelDB) aus einer Kopie, damit der laufende Browser nicht stoert.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');

const ORIGINS = ['http://localhost:8080', 'http://127.0.0.1:8080'];

function browserDirs() {
  const la = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const roots = [
    path.join(la, 'Microsoft', 'Edge', 'User Data'),
    path.join(la, 'Google', 'Chrome', 'User Data'),
    path.join(os.homedir(), '.config', 'microsoft-edge'),
    path.join(os.homedir(), '.config', 'google-chrome'),
    path.join(os.homedir(), '.config', 'chromium'),
  ];
  if (process.env.APEX_OLDSAVE_DIR) roots.unshift(process.env.APEX_OLDSAVE_DIR);   // fuer Tests
  const out = [];
  for (const r of roots) {
    let profiles = []; try { profiles = fs.readdirSync(r); } catch (e) { continue; }
    for (const p of profiles) {
      const d = path.join(r, p, 'Local Storage', 'leveldb');
      if (fs.existsSync(d)) out.push(d);
    }
  }
  return out;
}

function dec(b) {   // Chromium: erstes Byte 0 = UTF-16LE, 1 = Latin-1
  if (!b || !b.length) return '';
  return b[0] === 0 ? b.slice(1).toString('utf16le') : b.slice(1).toString('latin1');
}

async function readDir(dir) {
  const { ClassicLevel } = require('classic-level');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-oldsave-'));
  const found = {};
  try {
    for (const n of fs.readdirSync(dir)) if (n !== 'LOCK') { try { fs.copyFileSync(path.join(dir, n), path.join(tmp, n)); } catch (e) {} }
    const db = new ClassicLevel(tmp, { keyEncoding: 'buffer', valueEncoding: 'buffer', createIfMissing: false });
    await db.open();
    for (const o of ORIGINS) {
      const pre = Buffer.from('_' + o + '\x00', 'latin1');
      for await (const [k, v] of db.iterator({ gte: pre, lt: Buffer.concat([pre, Buffer.from([0xff])]) })) {
        const name = dec(k.slice(pre.length));
        if (name.startsWith('apex.') && !(name in found)) found[name] = dec(v);
      }
    }
    await db.close();
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
  return found;
}

function saveTime(s) { try { const d = JSON.parse(s); return +(d.saved || d.updated || d.time || d.t || d.created || 0); } catch (e) { return 0; } }

// -> { data: {key: value}, from: 'Pfad' } oder null
async function findOldSave() {
  let best = null;
  for (const d of browserDirs()) {
    let f; try { f = await readDir(d); } catch (e) { continue; }
    if (!f['apex.save.v1']) continue;
    const t = Math.max(saveTime(f['apex.save.v1']), fs.statSync(d).mtimeMs);
    if (!best || t > best.t) best = { t, data: f, from: d };
  }
  return best && { data: best.data, from: best.from };
}

module.exports = { findOldSave };
