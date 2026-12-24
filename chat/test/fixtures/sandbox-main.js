// A small Electron main used by sandbox.spec.js: opens one sandbox, runs the probe, prints what it could do.
const { app } = require('electron');
const { openSandbox, closeAll } = require('../../src/core/sandbox-host');

const base = process.env.PROBE_URL;
const source = `
  const tried = async (f) => { try { await f(); return 'got through'; } catch (e) { return 'refused'; } };
  viaExtension({ probe: async () => ({
    require: typeof require,
    process: typeof process,
    file: await tried(() => fetch('file:///etc/hostname')),
    http: await tried(() => fetch('${base}/a')),
    socket: await tried(() => new Promise((ok, no) => { const w = new WebSocket('${base.replace('http', 'ws')}/b'); w.onopen = ok; w.onerror = no; })),
    alert: (alert(1), 'returned'),
    download: (() => { const a = document.createElement('a'); a.href = 'data:text/plain,x'; a.download = 'x.txt'; document.body.append(a); a.click(); return 'clicked'; })(),
  }) });
`;
app.whenReady().then(async () => {
  let out;
  try { out = await (await openSandbox('probe.test.x', source)).call('probe', []); } catch (e) { out = { error: e.message }; }
  process.stdout.write('PROBE ' + JSON.stringify(out) + '\n', () => { closeAll(); app.exit(0); });
});
