// Laeuft vor jeder Seite. Im Spiel: alten Spielstand einmalig einspielen und beim Beitreten per Code die Online-Verbindung
// zum Gastgeber umleiten. Im Startfenster: Knoepfe mit der App verbinden.
'use strict';
const { ipcRenderer, contextBridge, webFrame } = require('electron');

if (location.protocol === 'http:') {
  try {
    if (!localStorage.getItem('apex.save.v1')) {
      const d = ipcRenderer.sendSync('oldsave-get');
      if (d) {
        let n = 0;
        for (const k of Object.keys(d)) if (k.startsWith('apex.') && localStorage.getItem(k) === null) { localStorage.setItem(k, d[k]); n++; }
        ipcRenderer.send('oldsave-applied', n);
      }
    } else ipcRenderer.send('oldsave-skip');
  } catch (e) {}
  try {   // Jonas' Ladebildschirm: Bild als Hintergrund, echter Ladebalken unten links (wo im Bild der gemalte war)
    const img = ipcRenderer.sendSync('ld-img');
    if (img) window.addEventListener('DOMContentLoaded', () => {
      const st = document.createElement('style');
      st.textContent = '#ldScr{background:#000 url(' + img + ') center/cover no-repeat !important;place-items:end start !important}'
        + '#ldScr .ldbox{width:min(38vw,560px) !important;margin:0 0 4vh 2.6vw;text-align:left;background:rgba(5,7,10,.62);padding:14px 18px;border-radius:12px;backdrop-filter:blur(6px);box-shadow:0 6px 30px rgba(0,0,0,.45)}'
        + '#ldScr h1,#ldScr .ldsub,#ldTip{display:none !important}#ldScr .go{justify-self:start}';
      document.head.appendChild(st);
    });
  } catch (e) {}
  try {
    const ws = ipcRenderer.sendSync('join-ws');
    if (ws) webFrame.executeJavaScript('(' + function (T) {
      const W = window.WebSocket;
      function P(u, p) {
        try { const x = new URL(u, location.href); if (x.pathname === '/ws' && /^(localhost|127\.0\.0\.1)$/.test(x.hostname)) u = T; } catch (e) {}
        return p === undefined ? new W(u) : new W(u, p);
      }
      P.prototype = W.prototype; P.CONNECTING = 0; P.OPEN = 1; P.CLOSING = 2; P.CLOSED = 3;
      window.WebSocket = P; window.__apexJoin = T;
    } + ')(' + JSON.stringify(ws) + ')');
  } catch (e) {}
} else {
  contextBridge.exposeInMainWorld('apex', {
    onStatus: (cb) => ipcRenderer.on('status', (e, s) => cb(s)),
    play: (mode) => ipcRenderer.send('play', mode),
    host: () => ipcRenderer.send('host'),
    join: (code) => ipcRenderer.invoke('join', code),
    copy: (t) => ipcRenderer.send('copy', t),
    frName: (n) => ipcRenderer.send('fr-name', n),
    frAdd: (n, c) => ipcRenderer.invoke('fr-add', n, c),
    frDel: (c) => ipcRenderer.send('fr-del', c),
    frInvite: (c) => ipcRenderer.invoke('fr-invite', c),
    invDel: (c) => ipcRenderer.send('inv-del', c),
    retry: () => ipcRenderer.send('retry'),
    quit: () => ipcRenderer.send('quit'),
  });
}
