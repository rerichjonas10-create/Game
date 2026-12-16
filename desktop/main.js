// APEX HORIZON als eigenes PC-Spiel (Electron-Huelle um das bestehende Spiel).
// - startet den bisherigen Online-Server (apex-server.js) im Hintergrund, Port 8080 wie bisher
// - zeigt das Spiel im eigenen Vollbild-Fenster, ohne Browser
// - holt neue Spielversionen automatisch (updater.js) und uebernimmt den alten Spielstand (oldsave.js)
'use strict';
const { app, BrowserWindow, ipcMain, screen, utilityProcess, shell, Menu, net: enet, session } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const updater = require('./updater');

const PORT = 8080;   // wie bisher: Spielstand (localStorage) und Freunde-Adresse bleiben gleich
const USER = app.getPath('userData');
const GAME = path.join(USER, 'game');
const BUNDLED = app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, '..', 'game');
const OLD_DONE = path.join(USER, 'alter-spielstand-geprueft.txt');

app.commandLine.appendSwitch('ignore-gpu-blocklist');          // Grafikkarte immer nutzen
app.commandLine.appendSwitch('force_high_performance_gpu');    // Laptop: die starke Grafikkarte
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
Menu.setApplicationMenu(null);

if (!app.requestSingleInstanceLock()) { app.quit(); }

let launcher = null, gameWins = [], server = null, serverLog = '';
let status = { phase: 'start', text: 'Startet …', version: '', progress: 0, duo: false, lan: [], appVersion: app.getVersion() };
let oldSave = null;   // { data, from }

function send() { if (launcher && !launcher.isDestroyed()) launcher.webContents.send('status', status); }
function setStatus(o) { Object.assign(status, o); send(); }
function log(s) { try { fs.appendFileSync(path.join(USER, 'apex-app.log'), new Date().toISOString() + ' ' + s + '\n'); } catch (e) {} }

// ---- Spieldateien ----------------------------------------------------------
function ensureGame() {
  const b = updater.readManifest(BUNDLED), l = updater.readManifest(GAME);
  if (b && (!l || updater.verCmp(b.version, l.version) > 0)) {
    fs.mkdirSync(GAME, { recursive: true });
    for (const n of Object.keys(b.files)) fs.copyFileSync(path.join(BUNDLED, n), path.join(GAME, n));
    fs.copyFileSync(path.join(BUNDLED, 'manifest.json'), path.join(GAME, 'manifest.json'));
    log('Spiel aus Installation kopiert: ' + b.version);
  }
  importFromOldFolder();
}

// Dateien, die nur im alten Spielordner auf dem PC liegen (Zu-zweit-Modus, Auktionshaus-Angebote)
function importFromOldFolder() {
  const home = os.homedir();
  const dirs = [path.join(home, 'Downloads', 'games', 'apex-horizon'), path.join(home, 'Downloads', 'games', 'apex-horizon', 'APEX-HORIZON'),
    path.join(home, 'Downloads', 'games'), path.join(home, 'Downloads', 'APEX-HORIZON'), path.join(home, 'Downloads', 'games', 'APEX-HORIZON')];
  for (const n of ['zwei-spieler.js', 'auc-data.json']) {
    if (fs.existsSync(path.join(GAME, n))) continue;
    for (const d of dirs) { const f = path.join(d, n); if (fs.existsSync(f)) { try { fs.copyFileSync(f, path.join(GAME, n)); log('uebernommen: ' + f); } catch (e) {} break; } }
  }
}

async function checkUpdate() {
  const local = updater.readManifest(GAME);
  setStatus({ phase: 'update', text: 'Suche nach Updates …', version: local ? local.version : '' });
  try {
    const best = await Promise.race([updater.findLatest(), new Promise((_, rej) => setTimeout(() => rej(new Error('Zeit')), 20000))]);
    if (best && (!local || updater.verCmp(best.version, local.version) > 0)) {
      setStatus({ text: 'Update auf Version ' + best.version + ' wird geladen …', progress: 0 });
      await updater.apply(GAME, best, (p) => { if (Math.abs(p - status.progress) > 0.005 || p === 1) setStatus({ progress: p }); });
      log('Update installiert: ' + best.version + ' (' + best.branch + ')');
      setStatus({ text: 'Update installiert', version: best.version, progress: 1 });
    } else setStatus({ text: 'Neueste Version' });
  } catch (e) {
    log('Update-Pruefung: ' + e.message);
    setStatus({ text: 'Kein Internet oder Update-Server nicht erreichbar, du spielst die vorhandene Version.' });
  }
}

// ---- Server ------------------------------------------------------------------
function portFree(p) {
  return new Promise((res) => { const s = net.createServer(); s.once('error', () => res(false)); s.once('listening', () => s.close(() => res(true))); s.listen(p, '0.0.0.0'); });
}
function lanAddrs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push('http://' + a.address + ':' + PORT);
  return out;
}
async function startServer() {
  if (!(await portFree(PORT))) {
    if (await isApexServer()) {   // z. B. der Online-Server fuers Internet laeuft schon: einfach mitbenutzen
      log('Port ' + PORT + ': vorhandener APEX-Server wird mitbenutzt');
      return true;
    }
    setStatus({ phase: 'busy', text: 'Ein anderes Programm belegt Port 8080. Bitte es schliessen und dann ERNEUT VERSUCHEN tippen.' });
    return false;
  }
  server = utilityProcess.fork(path.join(GAME, 'apex-server.js'), [String(PORT), '--no-open'], { cwd: GAME, stdio: 'pipe', serviceName: 'APEX HORIZON Server' });
  server.stdout.on('data', (d) => { serverLog += d; log('[server] ' + String(d).trim()); });
  server.stderr.on('data', (d) => { serverLog += d; log('[server!] ' + String(d).trim()); });
  server.on('exit', (c) => { log('Server beendet: ' + c); server = null; });
  for (let i = 0; i < 50; i++) { if (await ping()) return true; await new Promise((r) => setTimeout(r, 100)); }
  setStatus({ phase: 'error', text: 'Der Spiel-Server startet nicht. ' + serverLog.slice(-300) });
  return false;
}
function isApexServer() {
  return new Promise((res) => {
    const r = http.get({ host: '127.0.0.1', port: PORT, path: '/status', timeout: 1500 }, (x) => {
      let d = ''; x.on('data', (c) => { d += c; }); x.on('end', () => { try { res(JSON.parse(d).game === 'apex-horizon'); } catch (e) { res(false); } });
    });
    r.on('error', () => res(false)); r.on('timeout', () => { r.destroy(); res(false); });
  });
}
function ping() {
  return new Promise((res) => { const r = http.get({ host: '127.0.0.1', port: PORT, path: '/status', timeout: 800 }, (x) => { x.resume(); res(x.statusCode === 200); }); r.on('error', () => res(false)); r.on('timeout', () => { r.destroy(); res(false); }); });
}

async function boot() {
  try { ensureGame(); } catch (e) { log('ensureGame: ' + e.message); }
  await checkUpdate();
  if (!fs.existsSync(OLD_DONE)) {
    try { oldSave = await require('./oldsave').findOldSave(); log('alter Spielstand: ' + (oldSave ? oldSave.from : 'keiner')); } catch (e) { log('oldsave: ' + e.message); }
    if (!oldSave) { try { fs.writeFileSync(OLD_DONE, 'keiner gefunden ' + new Date().toISOString()); } catch (x) {} }
  }
  if (!(await startServer())) return;
  const m = updater.readManifest(GAME);
  setStatus({ phase: 'ready', text: '', version: m ? m.version : '', duo: fs.existsSync(path.join(GAME, 'zwei-spieler.js')), lan: lanAddrs(), oldSave: !!oldSave });
}

// ---- Grafik-Bibliothek (three.js r128) aus der App statt aus dem Internet: Spiel laeuft auch offline ----
const LIB = path.join(__dirname, 'lib');
function serveLibs() {
  session.defaultSession.protocol.handle('https', (req) => {
    const u = req.url;
    if (/three(\.js\/r128|@0\.128\.0)\//.test(u)) {
      const f = path.join(LIB, path.basename(new URL(u).pathname));
      if (fs.existsSync(f)) return new Response(fs.readFileSync(f), { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Access-Control-Allow-Origin': '*' } });
    }
    return enet.fetch(req, { bypassCustomProtocolHandlers: true });
  });
}

// ---- Fenster -----------------------------------------------------------------
const ICON = path.join(__dirname, 'icon.png');
function makeWin(opts) {
  const w = new BrowserWindow(Object.assign({
    width: 1280, height: 720, backgroundColor: '#07090c', show: false, autoHideMenuBar: true, title: 'APEX HORIZON', icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false, contextIsolation: true, sandbox: true },
  }, opts));
  w.once('ready-to-show', () => w.show());
  w.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F11') { w.setFullScreen(!w.isFullScreen()); e.preventDefault(); }
    if (i.key === 'F10') { e.preventDefault(); backToLauncher(); }
  });
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url) && !url.includes('localhost:' + PORT)) shell.openExternal(url); return { action: 'deny' }; });
  return w;
}

function openLauncher() {
  launcher = makeWin({ fullscreen: true });
  launcher.loadFile(path.join(__dirname, 'launcher.html'));
  launcher.webContents.on('did-finish-load', send);
  launcher.on('closed', () => { launcher = null; if (!gameWins.length) app.quit(); });
}

function backToLauncher() {
  const old = gameWins; gameWins = [];
  for (const w of old) if (!w.isDestroyed()) w.destroy();
  if (!launcher) openLauncher(); else { launcher.show(); launcher.focus(); }
}

function play(mode) {
  if (status.phase !== 'ready') return;
  const base = 'http://localhost:' + PORT + '/';
  const displays = screen.getAllDisplays(), prim = screen.getPrimaryDisplay();
  if (mode === 'duo') {
    const other = displays.find((d) => d.id !== prim.id);
    const spots = other ? [prim.bounds, other.bounds]
      : [{ x: prim.bounds.x, y: prim.bounds.y, width: prim.bounds.width / 2, height: prim.bounds.height }, { x: prim.bounds.x + prim.bounds.width / 2, y: prim.bounds.y, width: prim.bounds.width / 2, height: prim.bounds.height }];
    [1, 2].forEach((n, i) => {
      const b = spots[i], w = makeWin({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height), fullscreen: !!other, title: 'APEX HORIZON – Spieler ' + n });
      w.loadURL(base + '?spieler=' + n);
      w.on('closed', () => onGameClosed(w));
      gameWins.push(w);
    });
  } else {
    const w = makeWin({ fullscreen: true });
    w.loadURL(base + (mode === 'online' ? '?online=1' : ''));
    w.on('closed', () => onGameClosed(w));
    gameWins.push(w);
  }
  if (launcher) launcher.hide();
}
function onGameClosed(w) {
  if (!gameWins.includes(w)) return;   // F10: zurueck ins Startmenue
  gameWins = gameWins.filter((x) => x !== w && !x.isDestroyed());
  if (!gameWins.length) { if (launcher) launcher.destroy(); app.quit(); }
}

ipcMain.on('play', (e, mode) => play(mode));
ipcMain.on('quit', () => app.quit());
ipcMain.on('retry', async () => { if (status.phase === 'busy' || status.phase === 'error') { setStatus({ phase: 'update', text: 'Starte …' }); if (await startServer()) setStatus({ phase: 'ready', text: '', lan: lanAddrs() }); } });
ipcMain.on('open', (e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.on('oldsave-get', (e) => { e.returnValue = oldSave ? oldSave.data : null; });
ipcMain.on('oldsave-applied', (e, n) => { log('alter Spielstand uebernommen: ' + n + ' Eintraege'); oldSave = null; try { fs.writeFileSync(OLD_DONE, 'ja ' + new Date().toISOString()); } catch (x) {} });
ipcMain.on('oldsave-skip', () => { oldSave = null; try { fs.writeFileSync(OLD_DONE, 'schon vorhanden ' + new Date().toISOString()); } catch (x) {} });

app.on('second-instance', () => { const w = gameWins[0] || launcher; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
app.whenReady().then(() => { try { serveLibs(); } catch (e) { log('libs: ' + e.message); } openLauncher(); boot(); });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (server) { try { server.kill(); } catch (e) {} } });
