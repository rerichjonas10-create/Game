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
    retry: () => ipcRenderer.send('retry'),
    quit: () => ipcRenderer.send('quit'),
  });
}
