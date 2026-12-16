// Laeuft vor jeder Seite. Im Spiel: alten Spielstand einmalig einspielen. Im Startfenster: Knoepfe mit der App verbinden.
'use strict';
const { ipcRenderer, contextBridge } = require('electron');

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
} else {
  contextBridge.exposeInMainWorld('apex', {
    onStatus: (cb) => ipcRenderer.on('status', (e, s) => cb(s)),
    play: (mode) => ipcRenderer.send('play', mode),
    retry: () => ipcRenderer.send('retry'),
    quit: () => ipcRenderer.send('quit'),
  });
}
