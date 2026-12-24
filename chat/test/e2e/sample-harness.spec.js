const { test, expect } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { launch } = require('./helpers');
const { extensionRevision } = require('../../scripts/keys');

const sample = path.join(__dirname, '..', '..', '..', 'examples', 'my-harness');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const listen = async (s) => { await new Promise((r) => s.listen(0, '127.0.0.1', r)); return s.address().port; };

// A copy of the sample, pointed at a free port and pinned again.
function copy(port) {
  const dir = tmp('sample-');
  fs.cpSync(sample, dir, { recursive: true });
  for (const f of ['provider-echo/via-extension.json', 'harness.json']) {
    const p = path.join(dir, f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split('8765').join(String(port)));
  }
  const file = path.join(dir, 'harness.json');
  const h = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of h.extensions) e.revision = extensionRevision(path.join(dir, e.dir));
  fs.writeFileSync(file, JSON.stringify(h));
  return { dir, file };
}

test('X12 the pinned revisions in the shipped sample are current', () => {
  const h = JSON.parse(fs.readFileSync(path.join(sample, 'harness.json'), 'utf8'));
  for (const e of h.extensions) expect(e.revision).toBe(extensionRevision(path.join(sample, e.dir)));
});

test('X13 the sample harness swaps the provider, adds a panel, and refuses a changed file', async () => {
  const free = http.createServer();
  const port = await listen(free);
  free.close();
  const echo = spawn(process.execPath, [path.join(sample, 'echo-server.js')], { env: { ...process.env, PORT: String(port) } });
  const { dir, file } = copy(port);
  const home = tmp('h-');
  process.env.VIA_HARNESS = file;
  try {
    let { app, page } = await launch(home);
    await page.getByTestId('settings-button').click();
    await expect(page.getByTestId('provider-select').locator('option')).toHaveText(['Echo']);
    await page.getByTestId('save-model').click();
    await page.getByTestId('new-chat').click();
    await page.getByTestId('composer').fill('hi');
    await page.getByTestId('composer').press('Enter');
    await expect(page.getByTestId('messages')).toContainText('echo: hi');
    await page.getByTestId('panel-button').click();
    await expect(page.locator('[data-view="panel-sample.panel.stats"]')).toContainText('hi');
    await app.close();

    fs.appendFileSync(path.join(dir, 'panel-stats', 'main.js'), ' ');
    ({ app, page } = await launch(home));
    await expect(page.getByTestId('error-banner')).toContainText('changed since it was approved');
    await expect(page.getByTestId('panel-button')).toHaveCount(0);
    await page.getByTestId('new-chat').click();
    await page.getByTestId('composer').fill('again');
    await page.getByTestId('composer').press('Enter');
    await expect(page.getByTestId('messages')).toContainText('echo: again');
    await app.close();
  } finally {
    delete process.env.VIA_HARNESS;
    echo.kill();
  }
});

test('X14 the sample rails replace Via\'s for a headless job', async () => {
  const model = http.createServer((req, res) => {
    if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"choices":[{"delta":{"content":"print(1)"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const port = await listen(model);
  const dir = tmp('job-');
  fs.writeFileSync(path.join(dir, 'spec.md'), 'make something');
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ specPath: path.join(dir, 'spec.md'), jobDir: path.join(dir, 'j'), box: 'none', baseUrl: `http://127.0.0.1:${port}/v1` }));
  const child = spawn(require('electron'), [path.join(__dirname, '..', '..'), '--no-sandbox'],
    { env: { ...process.env, VIA_HOME: dir, VIA_HARNESS: path.join(sample, 'harness.json'), VIA_MAKE_JOB: path.join(dir, 'job.json') }, windowsHide: true });
  await new Promise((r) => child.on('close', r));
  model.close();
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'))).toEqual({ ok: true, status: 'written', rails: 'one-shot' });
  expect(fs.readFileSync(path.join(dir, 'j', 'out', 'module.py'), 'utf8')).toBe('print(1)');
});
