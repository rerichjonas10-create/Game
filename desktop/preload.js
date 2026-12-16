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
  try {   // Jonas' Ladebildschirm: Stadtbild rechts (4x hochskaliert), links scharfe Schrift, Tipp und Ladebalken im Stil des Startmenues
    const ld = ipcRenderer.sendSync('ld-img');
    if (ld && ld.img) window.addEventListener('DOMContentLoaded', () => {
      const st = document.createElement('style');
      st.textContent = `
#ldScr{background:radial-gradient(ellipse at 15% 115%,#2a1606,#050506 60%) !important;place-items:end start !important;overflow:hidden;
  font-family:"Segoe UI",system-ui,sans-serif;--ldd:"Bahnschrift","Segoe UI",system-ui,sans-serif}
#ldScr::before{content:'';position:absolute;top:-3%;bottom:-3%;right:-2%;width:70vw;background:url(${ld.img}) center 55%/cover no-repeat;
  -webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 32%);animation:ldDrift 40s ease-in-out infinite alternate;filter:saturate(1.08) contrast(1.04)}
#ldScr::after{content:'';position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(90deg,rgba(4,4,6,.92) 0%,rgba(4,4,6,.6) 36%,rgba(4,4,6,0) 62%),linear-gradient(0deg,rgba(4,4,6,.9) 0%,rgba(4,4,6,0) 35%),
  linear-gradient(105deg,transparent 40%,rgba(255,214,140,.06) 48%,transparent 56%) 0 0/260% 100%;animation:ldSweep 11s linear infinite}
@keyframes ldDrift{from{transform:scale(1.02)}to{transform:scale(1.12) translate(-2%,-1.5%)}}
@keyframes ldSweep{from{background-position:0 0,0 0,130% 0}to{background-position:0 0,0 0,-130% 0}}
#ldScr .ldbox{position:relative;z-index:2;width:min(520px,40vw) !important;margin:0 0 11vh 6vw;text-align:left;gap:12px;zoom:var(--ldz,1)}
#ldScr .ldlogo{display:flex;align-items:center;gap:16px;margin-bottom:6px}
#ldScr .ldlogo img{width:68px;height:68px;filter:drop-shadow(0 6px 20px rgba(255,170,30,.35))}
#ldScr h1{font-family:var(--ldd) !important;font-size:46px !important;font-weight:700 !important;letter-spacing:.14em !important;line-height:.95 !important;text-align:left}
#ldScr h1 em{display:block;font-size:20px;font-weight:600;letter-spacing:.62em;margin-top:4px;color:#ffb21f}
#ldScr .ldtag{margin:2px 0 18px;font-size:12px;letter-spacing:.42em;color:#a39d92;text-transform:uppercase;display:flex;align-items:center;gap:12px;white-space:nowrap}
#ldScr .ldtag::before{content:'';width:38px;height:1px;background:#ffb21f}
#ldScr .ldsub{order:5;font-family:var(--ldd);letter-spacing:.3em !important;font-size:11px !important;color:#ffb21f !important;margin-top:8px !important}
#ldScr .ldbar{order:6;height:3px !important;border:0 !important;border-radius:0 !important;background:rgba(255,255,255,.12) !important}
#ldFill{border-radius:0 !important;background:linear-gradient(90deg,#f29a00,#ffd27a) !important;animation:none !important;box-shadow:0 0 12px #ffb21f !important}
#ldScr .ldrow{order:7;font-size:12.5px !important;color:#d7d0c3 !important}
#ldPct{font-family:var(--ldd) !important;font-size:15px}
#ldTip{order:8;margin-top:10px !important;padding:10px 14px;min-height:0 !important;background:rgba(10,10,12,.55);border-left:2px solid #ffb21f;color:#cfc8bb !important;font-size:13px !important;line-height:1.5 !important}
#ldTip:empty{display:none}
#ldTip::before{content:'TIPP';display:block;font-family:var(--ldd);font-size:10.5px;letter-spacing:.3em;color:#ffb21f;margin-bottom:3px}
#ldScr .go{order:9;justify-self:start}
#ldScr .ldspin{position:absolute;right:5vw;bottom:calc(11vh + 4px);z-index:2;display:flex;align-items:center;gap:12px;font-family:var(--ldd);font-size:12px;letter-spacing:.3em;color:#d7d0c3;zoom:var(--ldz,1)}
#ldScr .ldspin i{width:18px;height:18px;border:2px solid rgba(255,178,31,.25);border-top-color:#ffb21f;border-radius:50%;animation:ldRot .8s linear infinite}
@keyframes ldRot{to{transform:rotate(360deg)}}`;
      document.head.appendChild(st);
      const scr = document.getElementById('ldScr'), box = scr && scr.querySelector('.ldbox');
      if (!box) return;
      const top = document.createElement('div'); top.className = 'ldlogo';
      const im = document.createElement('img'); im.src = ld.logo; im.alt = '';
      const h1 = box.querySelector('h1'); top.appendChild(im); if (h1) top.appendChild(h1);
      const tag = document.createElement('div'); tag.className = 'ldtag'; tag.textContent = 'Deine Stadt. Deine Freiheit.';
      box.prepend(tag); box.prepend(top);
      const sp = document.createElement('div'); sp.className = 'ldspin'; sp.innerHTML = '<i></i>LADEN'; scr.appendChild(sp);
      const fit = () => scr.style.setProperty('--ldz', Math.max(0.85, Math.min(2, Math.min(innerHeight / 720, innerWidth / 1280))).toFixed(3));
      addEventListener('resize', fit); fit();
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
