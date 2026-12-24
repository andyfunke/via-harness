const { app, BrowserWindow, Menu, nativeTheme, ipcMain, safeStorage, dialog, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
if (process.env.VIA_HOME) app.setPath('userData', process.env.VIA_HOME); // tests use a throwaway folder

app.whenReady().then(async () => {
  if (process.env.VIA_MAKE_JOB) { // headless run of a job file: no window, no menu
    const { runJob } = require('./make/job');
    try { await runJob(process.env.VIA_MAKE_JOB); } finally { app.exit(0); }
    return;
  }
  // The default menu offers reload and developer tools. The Mac keeps its menu: copy and paste depend on it.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  const { openStore } = require('./store');
  const { makeKeys } = require('./keys');
  const { createApi } = require('./api');
  const dataDir = app.getPath('userData');
  fs.mkdirSync(dataDir, { recursive: true });
  const store = openStore(dataDir);
  store.markInterrupted();
  // The page's colours follow this through prefers-color-scheme, and so does the Windows title bar.
  const applyTheme = (theme) => { nativeTheme.themeSource = theme; };
  applyTheme(store.getSetting('theme') || 'system');
  const win = new BrowserWindow({
    width: 1100, height: 750,
    minWidth: 640, minHeight: 440,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1b1a' : '#f7f7f5', // no white flash in dark mode
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const api = createApi({
    store, keys: makeKeys(safeStorage), dialog, clipboard, applyTheme,
    emit: (value) => { if (!win.isDestroyed()) win.webContents.send('via-event', value); },
  });
  ipcMain.handle('via', async (event, method, args) => {
    try {
      if (!Object.hasOwn(api, method)) throw new Error('unknown method ' + method);
      return { ok: true, data: await api[method](args || {}) };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
});
app.on('window-all-closed', () => app.quit()); // on Mac too: closing the window quits
