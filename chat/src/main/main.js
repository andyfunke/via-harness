const { app, BrowserWindow, Menu, nativeTheme, ipcMain, safeStorage, dialog, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
if (process.env.VIA_HOME) app.setPath('userData', process.env.VIA_HOME); // tests use a throwaway folder

app.whenReady().then(async () => {
  if (process.env.VIA_MAKE_JOB) { // headless run of a job file: no window, no menu
    const { runJob } = require('./make/job'); // registers the bundled runners, before any extension
    try {
      const problems = [];
      if (process.env.VIA_HARNESS) await loadExtensions(problems);
      const result = await runJob(process.env.VIA_MAKE_JOB);
      if (problems.length) {
        fs.writeFileSync(path.join(path.dirname(process.env.VIA_MAKE_JOB), 'result.json'), JSON.stringify({ ...result, extensionProblems: problems }, null, 2));
      }
    } finally { app.exit(0); }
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
  const keys = makeKeys(safeStorage);
  const telemetry = require('../core/telemetry');
  await telemetry.init(store, {
    secrets: async () => {
      const out = [];
      for (const model of store.listModels()) {
        if (model.key_blob) out.push(await keys.open(Buffer.from(model.key_blob)));
      }
      for (const source of store.listSources()) {
        if (source.secret_blob) out.push(await keys.open(Buffer.from(source.secret_blob)));
      }
      return out;
    },
  });
  // The page's colours follow this through prefers-color-scheme, and so does the Windows title bar.
  const applyTheme = (theme) => { nativeTheme.themeSource = theme; };
  applyTheme(store.getSetting('theme') || 'system');
  const win = new BrowserWindow({
    width: 1100, height: 750,
    minWidth: 640, minHeight: 440,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1b1a' : '#f7f7f5', // no white flash in dark mode
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const problems = [];
  let ready = Promise.resolve();
  const api = createApi({
    store, keys, dialog, clipboard, applyTheme, problems,
    emit: (value) => { if (!win.isDestroyed()) win.webContents.send('via-event', value); },
  });
  ipcMain.handle('via', async (event, method, args) => {
    try {
      await ready; // extensions are in place before the window's first answer
      if (!Object.hasOwn(api, method)) throw new Error('unknown method ' + method);
      return { ok: true, data: await api[method](args || {}) };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  if (process.env.VIA_HARNESS) {
    // Only after the page has loaded, so a sandbox window is never the app's first window.
    ready = new Promise((r) => win.webContents.once('did-finish-load', r)).then(() => loadExtensions(problems));
    win.on('closed', () => require('../core/sandbox-host').closeAll()); // or the app would never quit
  }
});

// Third-party extensions, named by the harness.json that VIA_HARNESS points to.
async function loadExtensions(problems) {
  try {
    const { loadHarness } = require('../core/load');
    const { openSandbox } = require('../core/sandbox-host');
    await loadHarness(process.env.VIA_HARNESS, { openSandbox, problems });
  } catch (e) {
    problems.push('harness.json: ' + e.message);
  }
}
app.on('window-all-closed', () => app.quit()); // on Mac too: closing the window quits
