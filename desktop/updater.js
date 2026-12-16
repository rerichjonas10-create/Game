// APEX HORIZON App: Spieldateien aktuell halten.
// Quelle: das oeffentliche GitHub-Repo. Jede Spielversion liegt dort im Ordner game/ (mit manifest.json)
// auf irgendeinem Branch. Die App nimmt die hoechste Version, die sie findet, und laedt nur geaenderte Dateien.
'use strict';
const https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const REPO = 'rerichjonas10-create/Game';
const UA = { 'User-Agent': 'apex-horizon-app', 'Accept': 'application/vnd.github+json' };

function get(url, opt = {}) {   // -> Buffer (folgt Weiterleitungen)
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: UA, timeout: opt.timeout || 15000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve(get(new URL(res.headers.location, url).toString(), opt)); }
      if (res.statusCode !== 200) { res.resume(); const e = new Error('HTTP ' + res.statusCode); e.status = res.statusCode; return reject(e); }
      if (opt.file) {
        const out = fs.createWriteStream(opt.file), h = crypto.createHash('sha256'); let n = 0;
        res.on('data', (c) => { h.update(c); n += c.length; if (opt.onData) opt.onData(c.length); });
        res.pipe(out);
        out.on('finish', () => resolve({ size: n, sha256: h.digest('hex') }));
        out.on('error', reject); res.on('error', reject);
        return;
      }
      const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => resolve(Buffer.concat(parts))); res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Zeitueberschreitung')));
    req.on('error', reject);
  });
}

function verCmp(a, b) {
  const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}

function readManifest(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch (e) { return null; } }

// Sucht die neueste Spielversion im Repo. -> { version, man, sha, branch } oder null
async function findLatest() {
  let branches = [];
  for (let page = 1; page <= 5; page++) {
    const list = JSON.parse((await get(`https://api.github.com/repos/${REPO}/branches?per_page=100&page=${page}`)).toString('utf8'));
    branches = branches.concat(list);
    if (list.length < 100) break;
  }
  let best = null, i = 0;
  const work = async () => {
    while (i < branches.length) {
      const b = branches[i++];
      try {
        const man = JSON.parse((await get(`https://raw.githubusercontent.com/${REPO}/${b.commit.sha}/game/manifest.json`, { timeout: 10000 })).toString('utf8'));
        if (man && man.game === 'apex-horizon' && man.files && (!best || verCmp(man.version, best.version) > 0)) best = { version: man.version, man, sha: b.commit.sha, branch: b.name };
      } catch (e) { /* Branch ohne Spiel */ }
    }
  };
  await Promise.all([work(), work(), work(), work(), work(), work()]);
  return best;
}

// Laedt alle Dateien, die sich gegenueber dem lokalen Stand geaendert haben, und tauscht sie aus.
async function apply(gameDir, upd, onProgress) {
  const local = readManifest(gameDir) || { files: {} };
  const tmp = path.join(path.dirname(gameDir), 'game-download');
  fs.mkdirSync(tmp, { recursive: true });
  const need = Object.entries(upd.man.files).filter(([n, f]) => {
    if (!/^[A-Za-z0-9._-]+$/.test(n)) return false;
    const l = local.files[n];
    return !(l && l.sha256 === f.sha256 && fs.existsSync(path.join(gameDir, n)));
  });
  const total = need.reduce((s, [, f]) => s + f.size, 0) || 1;
  let done = 0;
  for (const [n, f] of need) {
    const dest = path.join(tmp, n);
    let ok = false;
    try { const st = fs.statSync(dest); if (st.size === f.size && sha256File(dest) === f.sha256) ok = true; } catch (e) {}   // schon von einem abgebrochenen Versuch da
    if (ok) { done += f.size; onProgress(done / total); continue; }
    for (let t = 0; t < 3 && !ok; t++) {
      const before = done;
      try {
        const r = await get(`https://raw.githubusercontent.com/${REPO}/${upd.sha}/game/${n}`, { file: dest, timeout: 60000, onData: (k) => { done += k; onProgress(Math.min(1, done / total)); } });
        ok = r.sha256 === f.sha256;
      } catch (e) { ok = false; }
      if (!ok) done = before;
    }
    if (!ok) throw new Error('Download fehlgeschlagen: ' + n);
  }
  for (const [n] of need) fs.renameSync(path.join(tmp, n), path.join(gameDir, n));
  for (const n of Object.keys(local.files)) if (!upd.man.files[n] && n !== 'zwei-spieler.js') { try { fs.unlinkSync(path.join(gameDir, n)); } catch (e) {} }
  fs.writeFileSync(path.join(gameDir, 'manifest.json'), JSON.stringify(upd.man, null, 1));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
}

function sha256File(f) { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); }

module.exports = { findLatest, apply, readManifest, verCmp, get };
