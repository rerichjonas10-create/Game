// APEX HORIZON – Online-Server fuer deinen PC
// Start: node apex-server.js   (oder Doppelklick auf start-server.bat)
// Braucht nur Node.js, keine weiteren Pakete. Auktionshaus-Angebote liegen in auc-data.json (ab v1.0.66). Liefert das Spiel aus und verbindet die Spieler per WebSocket.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');

const PORT = +(process.argv[2] || process.env.PORT || 8080);
const MAX_PLAYERS = 16, TICK_HZ = 15;
const COLORS = ['#e8402a', '#2e86c1', '#27ae60', '#f1c40f', '#8e44ad', '#e67e22', '#1abc9c', '#ec407a', '#95a5a6', '#d35400', '#3f51b5', '#7cb342', '#00acc1', '#c0ca33', '#6d4c41', '#ffffff'];

function findGame() {   // apex-horizon.html neben dem Server, sonst die neueste apex-horizon*.html
  const dirs = [__dirname, path.join(__dirname, '..')];
  for (const d of dirs) { const f = path.join(d, 'apex-horizon.html'); if (fs.existsSync(f)) return f; }
  let best = null;
  for (const d of dirs) {
    let list = []; try { list = fs.readdirSync(d); } catch (e) { continue; }
    for (const n of list) if (/^apex-horizon.*\.html$/i.test(n)) { const f = path.join(d, n), t = fs.statSync(f).mtimeMs; if (!best || t > best.t) best = { f, t }; }
  }
  return best && best.f;
}

// --- Spieler ---------------------------------------------------------------
const players = new Map();   // id -> { id, name, col, sock, s, last, alive }
let nextId = 1;
const clean = (s, n) => String(s || '').replace(/[<>&"'\u0000-\u001f]/g, '').trim().slice(0, n);
const num = (v, lim) => { v = +v; return Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0; };

function broadcast(obj, except) { const f = frame(JSON.stringify(obj)); for (const p of players.values()) if (p !== except && p.name) safeWrite(p.sock, f); }
function send(p, obj) { safeWrite(p.sock, frame(JSON.stringify(obj))); }
function safeWrite(sock, buf) { try { if (!sock.destroyed) sock.write(buf); } catch (e) {} }

function onMessage(p, txt) {
  let m; try { m = JSON.parse(txt); } catch (e) { return; }
  if (!m || typeof m !== 'object') return;
  if (m.t === 'hello' && !p.name) {
    let name = clean(m.name, 16) || 'Spieler ' + p.id;
    if ([...players.values()].some(q => q !== p && q.name && q.name.toLowerCase() === name.toLowerCase())) name += ' ' + p.id;
    p.name = name;
    send(p, { t: 'welcome', id: p.id, name, col: p.col, players: [...players.values()].filter(q => q.name && q !== p).map(q => ({ id: q.id, name: q.name, col: q.col })) });
    broadcast({ t: 'join', id: p.id, name, col: p.col }, p);
    log(name + ' ist beigetreten (' + countPlayers() + ' online)');
  } else if (m.t === 'st' && p.name) {   // Zustand: Position, Blickrichtung, zu Fuss/Auto, Tempo
    const f = [0, 1, 2, 3].includes(m.f) ? m.f : 1;
    p.s = { x: num(m.x, 5000), y: num(m.y, 500), z: num(m.z, 5000), yaw: num(m.yaw, 100), f, car: clean(m.car, 16), v: num(m.v, 200), a: clean(m.a, 12), cc: /^#[0-9a-f]{6}$/i.test(m.cc || '') ? m.cc : '', w: Number.isInteger(m.w) && m.w >= 0 && m.w < 10000 ? m.w : -1 };
    if (p.rideId) { p.s.f = 3; p.s.ride = p.rideId; p.s.seat = p.seat; } else if (p.s.f === 3) p.s.f = 1;
  } else if (m.t === 'ride' && p.name) {   // Mitfahren: Fahrer + 2 Mitfahrer pro Auto
    const id = +m.id || 0;
    if (!id) { p.rideId = 0; p.seat = 0; if (p.s && p.s.f === 3) p.s.f = 1; return; }
    const d = players.get(id);
    if (!d || d === p || !d.name || !d.s || d.s.f !== 0) { send(p, { t: 'ride', ok: false, why: 'Der Fahrer sitzt nicht im Auto' }); return; }
    if (p.s && Math.hypot(p.s.x - d.s.x, p.s.z - d.s.z) > 8) { send(p, { t: 'ride', ok: false, why: 'Zu weit weg' }); return; }
    const used = [...players.values()].filter(q => q.rideId === id).map(q => q.seat);
    const bike = d.s.car === 'bike', seat = (bike ? [1] : [1, 2]).find(k => !used.includes(k));
    if (!seat) { send(p, { t: 'ride', ok: false, why: bike ? 'Auf dem Motorrad ist nur ein Platz hinten' : 'Das Auto ist voll (3 Plätze)' }); return; }
    p.rideId = id; p.seat = seat; p.rideBad = 0; if (p.s) Object.assign(p.s, { f: 3, ride: id, seat });
    send(p, { t: 'ride', ok: true, id, seat, name: d.name }); send(d, { t: 'rider', id: p.id, name: p.name, seat });
    log(p.name + ' fährt bei ' + d.name + ' mit');
  } else if (m.t === 'buy' && p.name) {   // Kunde kauft bei einem Spieler, der im Laden arbeitet
    const d = players.get(+m.to || 0), price = Math.round(num(m.price, 100000));
    if (!d || d === p || !d.name || !d.s || d.s.a !== 'work' || !p.s || price <= 0) { send(p, { t: 'buyfail', why: 'Der Verkäufer ist nicht mehr da' }); return; }
    if (Math.hypot(p.s.x - d.s.x, p.s.z - d.s.z) > 12) { send(p, { t: 'buyfail', why: 'Zu weit weg vom Verkäufer' }); return; }
    const now = Date.now(); if (now - (p.lastBuy || 0) < 800) return; p.lastBuy = now;
    send(d, { t: 'sale', id: p.id, name: p.name, item: clean(m.item, 40), price }); send(p, { t: 'bought', iid: clean(m.iid, 20), price });
    log(p.name + ' kauft bei ' + d.name + ': ' + clean(m.item, 40) + ' (' + price + ' EUR)');
  } else if (m.t === 'pay' && p.name) {   // Ueberweisung an einen anderen Spieler (Handy-Banking)
    const d = players.get(+m.to || 0), amt = Math.round(num(m.amount, 1000000));
    if (!d || d === p || !d.name || amt <= 0) { send(p, { t: 'payfail', why: 'Der Spieler ist nicht mehr online' }); return; }
    const now = Date.now(); if (now - (p.lastPay || 0) < 1000) { send(p, { t: 'payfail', why: 'Bitte kurz warten' }); return; } p.lastPay = now;
    send(d, { t: 'paid', id: p.id, name: p.name, amount: amt }); send(p, { t: 'payok', to: d.id, name: d.name, amount: amt });
    log(p.name + ' ueberweist ' + d.name + ' ' + amt + ' EUR');
  } else if (typeof m.t === 'string' && m.t.startsWith('auc_') && p.name) { aucMsg(p, m);
  } else if (m.t === 'chat' && p.name) {
    const msg = clean(m.m, 120); if (!msg) return;
    const now = Date.now(); if (now - (p.lastChat || 0) < 700) return; p.lastChat = now;
    broadcast({ t: 'chat', id: p.id, name: p.name, m: msg });
    log('[Chat] ' + p.name + ': ' + msg);
  }
}
// --- Auktionshaus: Angebote der Spieler (bleiben in auc-data.json erhalten, auch wenn der Server neu startet) ---
const AUC_FILE = path.join(__dirname, 'auc-data.json');
let AUC = { next: 1, list: [], pend: {} };   // list: { lid, pid, seller, item, price, t }; pend[pid] = [verkaufte Angebote, Geld noch nicht abgeholt]
try { const d = JSON.parse(fs.readFileSync(AUC_FILE, 'utf8')); if (d && Array.isArray(d.list)) AUC = Object.assign(AUC, d); } catch (e) {}
let aucSaveT = null;
function aucSave() { clearTimeout(aucSaveT); aucSaveT = setTimeout(() => { try { fs.writeFileSync(AUC_FILE, JSON.stringify(AUC)); } catch (e) { log('auc-data.json nicht speicherbar: ' + e.message); } }, 300); }
const AUC_KINDS = ['car', 'house', 'garage', 'office', 'weapon', 'item'];
function aucItem(it) {
  if (!it || !AUC_KINDS.includes(it.kind)) return null;
  const o = { kind: it.kind, id: clean(it.id, 32), name: clean(it.name, 48) || 'Sache', paid: Math.max(0, Math.round(num(it.paid, 1e8))), icon: clean(it.icon, 4) };
  if (['house', 'garage', 'office'].includes(it.kind)) { o.lot = Math.round(num(it.lot, 100000)); if (!Number.isInteger(o.lot) || o.lot < 0) return null; }
  return o.id ? o : null;
}
const aucAll = () => broadcast({ t: 'auc_all', list: AUC.list });
function aucByPid(pid) { for (const q of players.values()) if (q.name && q.pid === pid) return q; return null; }
function aucMsg(p, m) {
  const now = Date.now(); if (now - (p.lastAuc || 0) < 150 && m.t !== 'auc_hi' && m.t !== 'auc_get') { send(p, { t: 'auc_fail', why: 'Bitte kurz warten' }); return; } p.lastAuc = now;
  if (m.t === 'auc_hi' || m.t === 'auc_get') {
    const pid = clean(m.pid, 40); if (pid) p.pid = pid;
    send(p, { t: 'auc_all', list: AUC.list });
    if (p.pid && AUC.pend[p.pid] && AUC.pend[p.pid].length) { for (const l of AUC.pend[p.pid]) send(p, { t: 'auc_sold', l }); delete AUC.pend[p.pid]; aucSave(); }
    return;
  }
  if (!p.pid) { send(p, { t: 'auc_fail', why: 'Bitte kurz warten und nochmal tippen' }); return; }
  if (m.t === 'auc_list') {
    const item = aucItem(m.item), price = Math.round(num(m.price, 1e7));
    if (!item || price < 1) { send(p, { t: 'auc_fail', why: 'Ungültiges Angebot' }); return; }
    if (AUC.list.filter(l => l.pid === p.pid).length >= 6) { send(p, { t: 'auc_fail', why: 'Höchstens 6 Angebote gleichzeitig' }); return; }
    if (AUC.list.length >= 80) { send(p, { t: 'auc_fail', why: 'Das Auktionshaus ist voll' }); return; }
    if (AUC.list.some(l => l.pid === p.pid && l.item.kind === item.kind && l.item.id === item.id && item.kind !== 'item')) { send(p, { t: 'auc_fail', why: 'Das bietest du schon an' }); return; }
    const l = { lid: AUC.next++, pid: p.pid, seller: p.name, item, price, t: now };
    AUC.list.push(l); aucSave(); send(p, { t: 'auc_listed', l }); aucAll();
    log('[Auktion] ' + p.name + ' bietet ' + item.name + ' für ' + price + ' EUR an');
  } else if (m.t === 'auc_cancel') {
    const l = AUC.list.find(x => x.lid === +m.lid);
    if (!l || l.pid !== p.pid) { send(p, { t: 'auc_fail', why: 'Angebot gibt es nicht mehr' }); aucAll(); return; }
    AUC.list = AUC.list.filter(x => x !== l); aucSave(); send(p, { t: 'auc_back', l, gone: m.gone ? 1 : 0 }); aucAll();
    log('[Auktion] ' + p.name + ' zieht ' + l.item.name + ' zurück');
  } else if (m.t === 'auc_buy') {
    const l = AUC.list.find(x => x.lid === +m.lid);
    if (!l) { send(p, { t: 'auc_fail', why: 'Schon verkauft oder zurückgezogen' }); aucAll(); return; }
    if (l.pid === p.pid) { send(p, { t: 'auc_fail', why: 'Das ist dein eigenes Angebot' }); return; }
    AUC.list = AUC.list.filter(x => x !== l);
    const sold = Object.assign({}, l, { buyer: p.name });
    send(p, { t: 'auc_got', l: sold });
    const s = aucByPid(l.pid); if (s) send(s, { t: 'auc_sold', l: sold }); else (AUC.pend[l.pid] = AUC.pend[l.pid] || []).push(sold);
    aucSave(); aucAll();
    log('[Auktion] ' + p.name + ' kauft ' + l.item.name + ' von ' + l.seller + ' für ' + l.price + ' EUR');
  }
}
const countPlayers = () => [...players.values()].filter(p => p.name).length;
function drop(p, why) {
  if (!players.has(p.id)) return;
  players.delete(p.id);
  try { p.sock.destroy(); } catch (e) {}
  if (p.name) { broadcast({ t: 'leave', id: p.id, name: p.name }); log(p.name + ' hat das Spiel verlassen' + (why ? ' (' + why + ')' : '') + ' (' + countPlayers() + ' online)'); }
}
setInterval(() => {   // 15x pro Sekunde alle Positionen an alle schicken
  for (const p of players.values()) if (p.rideId) {   // Fahrer weg oder ausgestiegen: Mitfahrt beenden
    const d = players.get(p.rideId);
    p.rideBad = d && d.s && d.s.f === 0 ? 0 : (p.rideBad || 0) + 1;
    if (p.rideBad >= 8) { p.rideId = 0; p.seat = 0; if (p.s) p.s.f = 1; send(p, { t: 'ride', ok: false, end: true, why: d ? 'Der Fahrer ist ausgestiegen' : 'Der Fahrer ist offline' }); }
  }
  const list = []; for (const p of players.values()) if (p.name && p.s) list.push({ id: p.id, s: p.s });
  if (list.length) broadcast({ t: 'snap', p: list });
}, 1000 / TICK_HZ);
setInterval(() => {   // Verbindungen pruefen
  const now = Date.now();
  for (const p of players.values()) { if (now - p.last > 20000) drop(p, 'Zeitüberschreitung'); else safeWrite(p.sock, frame('', 0x9)); }
}, 5000);

// --- WebSocket (RFC 6455, nur das Noetige) -----------------------------------
function frame(text, op) {
  const data = Buffer.from(text, 'utf8'), n = data.length; let head;
  if (n < 126) { head = Buffer.alloc(2); head[1] = n; }
  else if (n < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(n, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  head[0] = 0x80 | (op || 0x1);
  return Buffer.concat([head, data]);
}
function attach(sock) {
  if (players.size >= MAX_PLAYERS) { sock.end(); return; }
  const id = nextId++, p = { id, name: null, col: COLORS[(id - 1) % COLORS.length], sock, s: null, last: Date.now() };
  players.set(id, p);
  let buf = Buffer.alloc(0);
  sock.setNoDelay(true);
  sock.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]); p.last = Date.now();
    if (buf.length > 1 << 20) { drop(p, 'zu viele Daten'); return; }
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f, masked = buf[1] & 0x80; let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 65536) { drop(p, 'Nachricht zu groß'); return; }
      const mk = masked ? 4 : 0; if (buf.length < off + mk + len) return;
      const key = masked ? buf.slice(off, off + 4) : null, data = Buffer.from(buf.slice(off + mk, off + mk + len));
      if (key) for (let i = 0; i < data.length; i++) data[i] ^= key[i & 3];
      buf = buf.slice(off + mk + len);
      if (op === 0x1) onMessage(p, data.toString('utf8'));
      else if (op === 0x8) { drop(p); return; }
      else if (op === 0x9) safeWrite(sock, frame(data.toString('utf8'), 0xA));
    }
  });
  sock.on('close', () => drop(p)); sock.on('error', () => drop(p));
}

// --- HTTP ---------------------------------------------------------------------
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html' || url === '/apex-horizon.html') {
    const f = findGame();
    if (!f) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Spieldatei apex-horizon.html nicht gefunden. Lege sie in denselben Ordner wie apex-server.js.'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    if (/[?&]spieler=[12]/.test(req.url || '') && fs.existsSync(path.join(__dirname, 'zwei-spieler.js'))) {   // Zu zweit an einem PC: Zusatz vor dem Spiel laden
      let html = fs.readFileSync(f, 'utf8'); const tag = '<script src="/zwei-spieler.js"></script>';
      const m = /<meta charset[^>]*>/i.exec(html); html = m ? html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length) : tag + html;
      res.end(html); return;
    }
    fs.createReadStream(f).pipe(res); return;
  }
  if (url === '/zwei-spieler.js') {
    const fp = path.join(__dirname, 'zwei-spieler.js');
    if (fs.existsSync(fp)) { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); fs.createReadStream(fp).pipe(res); return; }
  }
  if (url === '/status') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ game: 'apex-horizon', players: [...players.values()].filter(p => p.name).map(p => p.name) })); return; }
  if (/^\/[a-z0-9_-]+\.(bin|txt)$/i.test(url)) {   // Zusatzdaten (z. B. jungle.txt) neben der Spieldatei
    const g = findGame(), fp = g && path.join(path.dirname(g), url.slice(1));
    if (fp && fs.existsSync(fp)) { res.writeHead(200, { 'Content-Type': url.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'application/octet-stream', 'Cache-Control': 'max-age=3600' }); fs.createReadStream(fp).pipe(res); return; }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Nicht gefunden');
});
server.on('upgrade', (req, sock) => {
  const key = req.headers['sec-websocket-key'];
  if ((req.url || '').split('?')[0] !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') { sock.destroy(); return; }
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  attach(sock);
});
function log(s) { const t = new Date().toLocaleTimeString('de-DE'); console.log('[' + t + '] ' + s); }
server.on('error', e => { if (e.code === 'EADDRINUSE') console.log('Port ' + PORT + ' ist schon belegt. Läuft der Server schon? Sonst anderen Port: node apex-server.js 8081'); else console.log(e); process.exit(1); });
server.listen(PORT, '0.0.0.0', () => {
  const ips = []; for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
  console.log('==============================================');
  console.log(' APEX HORIZON Server läuft (Port ' + PORT + ')');
  console.log(' Spieldatei: ' + (findGame() || 'FEHLT: apex-horizon.html in diesen Ordner legen!'));
  console.log(' Auf diesem PC:      http://localhost:' + PORT);
  for (const ip of ips) console.log(' Im selben WLAN:     http://' + ip + ':' + PORT);
  console.log(' Dann im Menü auf ONLINE tippen. Beenden: Strg+C');
  console.log('==============================================');
  if (!process.argv.includes('--no-open')) openWindow('http://localhost:' + PORT + '/?online=1');
});
// Spielfenster automatisch oeffnen: unter Windows als eigenes App-Fenster (Edge), sonst im Standard-Browser
function openWindow(url) {
  const { exec } = require('child_process');
  if (process.platform === 'win32') {
    exec('start "" msedge --app="' + url + '" --start-maximized', (err) => { if (err) exec('start "" "' + url + '"'); });
  } else if (process.platform === 'darwin') exec('open "' + url + '"');
  else exec('xdg-open "' + url + '"', () => {});
}
