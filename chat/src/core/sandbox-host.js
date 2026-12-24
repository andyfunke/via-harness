const { BrowserWindow, session } = require('electron');
const PAGE = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">';
const open = new Set();
const within = (ms, p, what) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(what + ' took too long')), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
async function openSandbox(id, source) {
  const ses = session.fromPartition('via-ext-' + id); // in memory only
  ses.protocol.handle('via-ext', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }));
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith('via-ext:') }));
  ses.setPermissionRequestHandler((w, p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  await ses.setProxy({ proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '<-loopback>' });
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true, backgroundThrottling: false } });
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  let dead = false;
  win.webContents.on('render-process-gone', () => { dead = true; });
  open.add(win);
  await win.loadURL('via-ext://host/');
  const js = (code, what) => { if (dead || win.isDestroyed()) return Promise.reject(new Error(`extension ${id} stopped`)); return within(5000, win.webContents.executeJavaScript(code), `${id}: ${what}`); };
  await js('window.viaExtension = (impl) => { window.__impl = impl; }; true', 'setup');
  await js(source + '\n;true', 'load');
  return {
    async call(method, args) {
      const text = await js(`Promise.resolve(window.__impl[${JSON.stringify(method)}](...${JSON.stringify(args)})).then((v) => JSON.stringify(v ?? null))`, method);
      if (text.length > 8 * 1024 * 1024) throw new Error(`${id}: answer too large`);
      return JSON.parse(text);
    },
  };
}
function closeAll() { for (const w of open) if (!w.isDestroyed()) w.destroy(); open.clear(); }
module.exports = { openSandbox, closeAll };
