const { test, expect } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync, spawn } = require('child_process');
const http = require('http');
const { launch, pickReturns } = require('./helpers');
const { startFake } = require('../fake-provider');

const greetDir = path.join(__dirname, '..', 'fixtures', 'skills', 'greet');
const shoutDir = path.join(__dirname, '..', 'fixtures', 'skills', 'shout');
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-'));

async function saveJsonModel(dir, url) {
  const file = path.join(dir, 'call.json');
  fs.writeFileSync(file, JSON.stringify({ calls: [{ name: 'models.save', args: { provider: 'local', model: 'm-json', baseUrl: url + '/v1' } }] }));
  const electron = require('electron');
  const r = spawnSync(electron, [path.join(__dirname, '..', '..'), '--no-sandbox'], {
    env: { ...process.env, VIA_HOME: dir, VIA_CALL: file }, timeout: 40000, windowsHide: true,
  });
  expect(r.status).toBe(0);
}

async function startMcp() {
  const port = await new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
  const child = spawn(process.execPath, [require.resolve('@modelcontextprotocol/server-everything/dist/index.js'), 'streamableHttp'], {
    env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('mcp did not start')), 15000);
    const onData = (buf) => { if (String(buf).toLowerCase().includes('listen')) { clearTimeout(t); resolve(); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
  return { url: 'http://127.0.0.1:' + port + '/mcp', close: () => child.kill('SIGKILL') };
}

test('build, run, reopen and delete a pipe', async () => {
  const fake = await startFake();
  const mcp = await startMcp();
  const dir = home();
  await saveJsonModel(dir, fake.url);
  const { app, page } = await launch(dir);
  try {
    await page.getByTestId('sources-button').click();
    await pickReturns(app, [greetDir]);
    await page.getByTestId('add-skill').click();
    await page.getByTestId('add-approve').click();
    if (process.platform === 'linux') {
      await pickReturns(app, [shoutDir]);
      await page.getByTestId('add-skill').click();
      await page.getByTestId('add-approve').click();
    }
    await page.getByTestId('mcp-name').fill('everything');
    await page.getByTestId('mcp-url').fill(mcp.url);
    await page.getByTestId('mcp-check').click();
    await page.getByTestId('add-approve').click();

    await page.getByTestId('pipes-button').click();
    await page.getByTestId('pipe-name').fill('demo');
    await page.getByTestId('pipe-add-step').click();
    await page.getByTestId('step-station').first().selectOption('everything/get-sum');
    await page.getByTestId('pipe-add-step').click();
    await page.getByTestId('step-station').nth(1).selectOption('greet/do');
    const blocked = page.getByTestId('input-from').nth(2).locator('option[disabled]');
    await expect(blocked.first()).toHaveCount(1);
    await expect(blocked.first()).toContainText(/not known yet/);

    await page.getByTestId('step-station').first().selectOption(process.platform === 'linux' ? 'shout/shout' : 'greet/do');
    if (process.platform === 'linux') {
      const note = path.join(dir, 'in.txt');
      fs.writeFileSync(note, 'hello');
      await page.getByTestId('input-mode').first().selectOption('file');
      await page.getByTestId('input-file').first().setInputFiles(note);
    } else {
      await page.getByTestId('input-value').first().fill('Hi');
    }
    await page.getByTestId('input-value').nth(1).fill('Summarise');
    await page.getByTestId('input-mode').nth(2).selectOption('from');
    const from = page.getByTestId('input-from').nth(2);
    const usable = process.platform === 'linux' ? 's1.output txt' : 's1.text';
    await from.selectOption({ label: usable });
    await page.getByTestId('pipe-save').click();
    await page.getByTestId('pipe-run').click();
    await expect(page.getByTestId('run-nodes').locator('[data-status="settled"]')).toHaveCount(2, { timeout: 30000 });
    await page.getByTestId('pipe-list').getByTestId('pipe-open').click();
    await expect(page.getByTestId('pipe-name')).toHaveValue('demo');
    await page.getByTestId('pipe-delete').click();
    await expect(page.getByTestId('pipe-list')).not.toContainText('demo');
  } finally {
    await app.close();
    fake.close();
    mcp.close();
  }
});
