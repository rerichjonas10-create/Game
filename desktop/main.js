// APEX HORIZON als eigenes PC-Spiel (Electron-Huelle um das bestehende Spiel).
// - startet den bisherigen Online-Server (apex-server.js) im Hintergrund, Port 8080 wie bisher
// - zeigt das Spiel im eigenen Vollbild-Fenster, ohne Browser
// - holt neue Spielversionen automatisch (updater.js) und uebernimmt den alten Spielstand (oldsave.js)
'use strict';
const { app, BrowserWindow, ipcMain, screen, utilityProcess, shell, Menu, net: enet, session, clipboard, Notification } = require('electron');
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

let launcher = null, gameWins = [], server = null, serverLog = '', serverInternet = false;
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
async function startServer(internet) {
  if (!(await portFree(PORT))) {
    if (await isApexServer()) {   // z. B. der Online-Server fuers Internet laeuft schon: einfach mitbenutzen
      log('Port ' + PORT + ': vorhandener APEX-Server wird mitbenutzt');
      return true;
    }
    setStatus({ phase: 'busy', text: 'Ein anderes Programm belegt Port 8080. Bitte es schliessen und dann ERNEUT VERSUCHEN tippen.' });
    return false;
  }
  serverInternet = !!internet;
  server = utilityProcess.fork(path.join(GAME, 'apex-server.js'), [String(PORT), '--no-open'].concat(internet ? ['--internet'] : []), { cwd: GAME, stdio: 'pipe', serviceName: 'APEX HORIZON Server' });
  server.stdout.on('data', (d) => { serverLog += d; if (serverLog.length > 300000) serverLog = serverLog.slice(-50000); log('[server] ' + String(d).trim()); onServerOut(); });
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
  startFriends();
}


// ---- Online mit Code -------------------------------------------------------------
// Gastgeber: Server laeuft mit --internet (Tunnel-Link). Die App legt den Link unter einem kurzen Code ab (ntfy.sh, Thema
// apexhorizon-<code>). Freunde tippen den Code ein, ihre App holt den Link und verbindet ihr eigenes Spiel (eigener Spielstand)
// per WebSocket mit dem Server des Gastgebers.
const RELAY = process.env.APEX_RELAY || 'https://ntfy.sh/';   // APEX_RELAY nur fuer Tests
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let hostSt = { on: false, code: '', link: '', text: '' }, joinWs = '';
function myCode() {
  const f = path.join(USER, 'online-code.txt');
  try { const c = fs.readFileSync(f, 'utf8').trim(); if (/^[A-Z2-9]{6}$/.test(c)) return c; } catch (e) {}
  let c = ''; const b = require('crypto').randomBytes(6); for (const x of b) c += ABC[x % ABC.length];
  try { fs.writeFileSync(f, c); } catch (e) {}
  return c;
}
const topic = (c) => 'apexhorizon-' + String(c).toLowerCase();
async function publishLink(code, link) {
  for (let i = 0; i < 3; i++) {
    try { const r = await enet.fetch(RELAY + topic(code), { method: 'POST', body: JSON.stringify({ link, name: fr.name || '', online: true, t: Date.now() }), headers: { 'Title': 'APEX HORIZON' } }); if (r.ok) return true; } catch (e) { log('Code ablegen: ' + e.message); }
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  return false;
}
const okLink = (l) => /^https:\/\/[a-z0-9.-]+$/i.test(l || '') || !!(process.env.APEX_RELAY && /^http:\/\/[0-9.:]+$/.test(l || ''));
async function lastMsg(tp, since) {   // letzte Nachricht eines Themas (JSON) oder null
  const r = await enet.fetch(RELAY + tp + '/json?poll=1&since=' + since);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  let m = null;
  for (const ln of (await r.text()).split('\n')) { try { const ev = JSON.parse(ln); if (ev.event === 'message') { m = JSON.parse(ev.message); m._id = ev.id; } } catch (e) {} }
  return m;
}
async function resolveCode(code) {   // -> Link der offenen Welt, '' = online ohne Welt, null = unbekannt/offline
  const m = await lastMsg(topic(code), '12h');
  if (!m) return null;
  if (m.online === false) return '';
  return okLink(m.link) ? m.link : '';
}
async function apexAt(link) {
  try { const r = await enet.fetch(link + '/status', { headers: { 'User-Agent': 'apex-horizon-app' } }); return r.ok && /apex-horizon/.test(await r.text()); } catch (e) { return false; }
}
let lastLink = '';
function onServerOut() {
  const all = serverLog.match(/LINK FUER DEINEN FREUND[^\n]*\n\s*\n\s*(https:\/\/\S+)/g);
  if (!all) return;
  const link = /(https:\/\/\S+)\s*$/.exec(all[all.length - 1])[1];
  if (link === lastLink) return;
  lastLink = link; hostSt.link = link;
  publishLink(hostSt.code, link).then((ok) => {
    if (ok) { const p = pendingInv; pendingInv = []; p.forEach((c) => postInvite(c)); }
    hostSt.text = ok ? 'Bereit! Freunde tippen in ihrer App BEITRETEN und diesen Code ein.' : 'Internet-Link steht, aber der Code konnte nicht gespeichert werden. Bitte nochmal FREUNDE EINLADEN tippen.';
    sendHost();
  });
}
function sendHost() { setStatus({ host: Object.assign({}, hostSt) }); }
async function startHosting() {
  hostSt = { on: true, code: myCode(), link: '', text: 'Internet-Verbindung wird aufgebaut … (bis zu 1 Minute)' };
  try { clipboard.writeText(hostSt.code); } catch (e) {}
  sendHost();
  if (server && !serverInternet) {   // eigener Server ohne Internet: mit --internet neu starten
    const old = server; await new Promise((r) => { old.once('exit', r); old.kill(); setTimeout(r, 3000); });
    server = null; lastLink = ''; serverLog = '';
    await new Promise((r) => setTimeout(r, 300));
    if (!(await startServer(true))) { hostSt.text = 'Server-Neustart ging nicht.'; sendHost(); return; }
  } else if (!server) {   // fremder Server laeuft schon (z. B. APEX HORIZON ONLINE.bat): seinen Link aus der Datei nehmen
    const f = [path.join(os.homedir(), 'Downloads', 'games', 'apex-horizon', 'FREUNDE-LINK.txt')].find((x) => fs.existsSync(x));
    const link = f && fs.readFileSync(f, 'utf8').trim();
    if (link && await apexAt(link)) { lastLink = link; hostSt.link = link; const ok = await publishLink(hostSt.code, link); hostSt.text = ok ? 'Bereit! Freunde tippen in ihrer App BEITRETEN und diesen Code ein.' : 'Code konnte nicht gespeichert werden.'; }
    else hostSt.text = 'Hier laeuft schon ein anderer Spiel-Server ohne Internet-Link. Bitte die App neu starten.';
    sendHost(); return;
  } else onServerOut();
  setTimeout(() => { if (hostSt.on && !hostSt.link) { hostSt.text = 'Das dauert laenger als sonst. Bleib im Menue, der Code kommt gleich.'; sendHost(); } }, 60000);
}
async function joinCode(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) return { ok: false, text: 'Der Code hat 6 Zeichen.' };
  let link = '';
  if (code === myCode()) return { ok: false, text: 'Das ist dein eigener Code.' };
  try { link = await resolveCode(code); } catch (e) { return { ok: false, text: 'Keine Internetverbindung (' + e.message + ').' }; }
  if (link === null) return { ok: false, text: 'Diesen Code gibt es nicht. Ist dein Freund im Menue auf FREUNDE EINLADEN gegangen?' };
  if (!link) return { ok: false, text: 'Dein Freund hat gerade keine Welt offen. Er muss im Menue auf FREUNDE EINLADEN tippen.' };
  if (!(await apexAt(link))) return { ok: false, text: 'Die Welt deines Freundes ist gerade nicht erreichbar. Laeuft seine App noch?' };
  joinWs = link.replace(/^http/, 'ws') + '/ws';
  log('Beitreten: ' + code + ' -> ' + link);
  play('join');
  return { ok: true };
}


// ---- Freundesliste ---------------------------------------------------------------
// Jede App hat einen festen 6-Zeichen-Code (myCode). Sie meldet alle 4 Minuten "online" (mit Link, falls eine Welt offen ist)
// unter apexhorizon-<code>. Freunde = gespeicherte Codes mit Namen; ihr Zustand kommt aus ihrer letzten Meldung.
// Einladungen gehen an apexhorizon-<code>-post und erscheinen als Windows-Meldung + im Startmenue.
const FR_FILE = path.join(USER, 'freunde.json');
let fr = { name: '', list: [] };
try { fr = Object.assign(fr, JSON.parse(fs.readFileSync(FR_FILE, 'utf8'))); } catch (e) {}
let frStat = {}, invites = [], inboxSince = '', pendingInv = [];
function frSave() { try { fs.writeFileSync(FR_FILE, JSON.stringify({ name: fr.name, list: fr.list }, null, 1)); } catch (e) {} }
function sendFriends() {
  setStatus({ friends: { me: { name: fr.name, code: myCode() }, list: fr.list.map((f) => Object.assign({ state: 'unknown' }, f, frStat[f.code] || {})), invites: invites.slice(-3) } });
}
async function heartbeat(online = true) {
  const link = online && hostSt.on && hostSt.link ? hostSt.link : '';
  try { await enet.fetch(RELAY + topic(myCode()), { method: 'POST', body: JSON.stringify({ link, name: fr.name || '', online, t: Date.now() }) }); } catch (e) { log('online-Meldung: ' + e.message); }
}
async function pollFriends() {
  await Promise.all(fr.list.map(async (f) => {
    try {
      const m = await lastMsg(topic(f.code), '15m');
      frStat[f.code] = { state: !m || m.online === false || Date.now() - (m.t || 0) > 15 * 60e3 ? 'offline' : okLink(m.link) ? 'host' : 'online', theirName: m && m.name || '' };
    } catch (e) { frStat[f.code] = { state: 'unknown' }; }
  }));
  sendFriends();
}
async function pollInbox() {
  try {
    const r = await enet.fetch(RELAY + topic(myCode()) + '-post/json?poll=1&since=' + (inboxSince || '2m'));
    if (!r.ok) return;
    for (const ln of (await r.text()).split('\n')) {
      let ev; try { ev = JSON.parse(ln); } catch (e) { continue; }
      if (ev.event !== 'message') continue; inboxSince = ev.id;
      let m; try { m = JSON.parse(ev.message); } catch (e) { continue; }
      if (!m || !/^[A-Z2-9]{6}$/.test(m.code || '') || m.code === myCode()) continue;
      const known = fr.list.find((f) => f.code === m.code);
      const from = (known && known.name) || String(m.from || 'Ein Freund').slice(0, 20);
      invites = invites.filter((i) => i.code !== m.code); invites.push({ from, code: m.code, t: Date.now() });
      log('Einladung von ' + from + ' (' + m.code + ')');
      try { const n = new Notification({ title: 'APEX HORIZON', body: from + ' lädt dich ein! F10 drücken und BEITRETEN tippen.', icon: ICON }); n.on('click', () => backToLauncher()); n.show(); } catch (e) {}
      sendFriends();
    }
  } catch (e) {}
}
async function sendInvite(code) {
  if (!hostSt.on) startHosting();
  if (!hostSt.link) { if (!pendingInv.includes(code)) pendingInv.push(code); return { ok: true, text: 'Deine Welt wird geöffnet, die Einladung geht gleich raus.' }; }
  return postInvite(code);
}
async function postInvite(code) {
  try { const r = await enet.fetch(RELAY + topic(code) + '-post', { method: 'POST', body: JSON.stringify({ from: fr.name || 'Ein Freund', code: myCode(), t: Date.now() }) }); return { ok: r.ok, text: r.ok ? 'Einladung gesendet.' : 'Einladung ging nicht (HTTP ' + r.status + ').' }; }
  catch (e) { return { ok: false, text: 'Keine Internetverbindung.' }; }
}
function startFriends() {
  sendFriends(); heartbeat(); pollFriends(); pollInbox();
  setInterval(heartbeat, 4 * 60e3); setInterval(pollFriends, 60e3); setInterval(pollInbox, 20e3);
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
    if (mode !== 'join') joinWs = '';
    w.loadURL(base + (mode === 'online' || mode === 'join' ? '?online=1' : ''));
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
ipcMain.on('host', () => { if (status.phase === 'ready') startHosting(); });
ipcMain.handle('join', (e, code) => (status.phase === 'ready' ? joinCode(code) : { ok: false, text: 'Bitte kurz warten, das Spiel startet noch.' }));
ipcMain.on('fr-name', (e, n) => { fr.name = String(n || '').replace(/[<>&"']/g, '').trim().slice(0, 16); frSave(); sendFriends(); heartbeat(); });
ipcMain.handle('fr-add', (e, name, code) => {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); name = String(name || '').replace(/[<>&"']/g, '').trim().slice(0, 16);
  if (!/^[A-Z2-9]{6}$/.test(code)) return { ok: false, text: 'Der Code hat 6 Zeichen (ohne 0, 1, I und O).' };
  if (code === myCode()) return { ok: false, text: 'Das ist dein eigener Code.' };
  if (!name) return { ok: false, text: 'Bitte einen Namen eingeben.' };
  fr.list = fr.list.filter((f) => f.code !== code); fr.list.push({ name, code }); frSave(); pollFriends();
  return { ok: true, text: name + ' ist jetzt in deiner Liste.' };
});
ipcMain.on('fr-del', (e, code) => { fr.list = fr.list.filter((f) => f.code !== code); frSave(); sendFriends(); });
ipcMain.handle('fr-invite', (e, code) => sendInvite(code));
ipcMain.on('inv-del', (e, code) => { invites = invites.filter((i) => i.code !== code); sendFriends(); });
let ldImg = null;
ipcMain.on('ld-img', (e) => {   // Ladebildschirm: Jonas' Stadtbild (4x hochskaliert) + Logo
  try { if (ldImg === null) ldImg = { img: 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, 'lib', 'ladebild-hd.jpg')).toString('base64'),
    logo: 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'icon.png')).toString('base64') }; } catch (x) { ldImg = ''; }
  e.returnValue = ldImg; });
ipcMain.on('join-ws', (e) => { e.returnValue = joinWs || null; });
ipcMain.on('copy', (e, t) => { try { clipboard.writeText(String(t)); } catch (x) {} });
ipcMain.on('retry', async () => { if (status.phase === 'busy' || status.phase === 'error') { setStatus({ phase: 'update', text: 'Starte …' }); if (await startServer()) setStatus({ phase: 'ready', text: '', lan: lanAddrs() }); } });
ipcMain.on('open', (e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.on('oldsave-get', (e) => { e.returnValue = oldSave ? oldSave.data : null; });
ipcMain.on('oldsave-applied', (e, n) => { log('alter Spielstand uebernommen: ' + n + ' Eintraege'); oldSave = null; try { fs.writeFileSync(OLD_DONE, 'ja ' + new Date().toISOString()); } catch (x) {} });
ipcMain.on('oldsave-skip', () => { oldSave = null; try { fs.writeFileSync(OLD_DONE, 'schon vorhanden ' + new Date().toISOString()); } catch (x) {} });

app.on('second-instance', () => { const w = gameWins[0] || launcher; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
app.whenReady().then(() => { try { serveLibs(); } catch (e) { log('libs: ' + e.message); } openLauncher(); boot(); });
app.on('window-all-closed', () => app.quit());
let quitting = false;
app.on('before-quit', (e) => { if (quitting || status.phase !== 'ready') return; quitting = true; e.preventDefault(); Promise.race([heartbeat(false), new Promise((r) => setTimeout(r, 1500))]).then(() => app.quit()); });
app.on('will-quit', () => { if (server) { try { server.kill(); } catch (e) {} } });
