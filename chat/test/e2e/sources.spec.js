const { test, expect } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { launch, pickReturns } = require('./helpers');
const { startFake } = require('../fake-provider');

const greetDir = path.join(__dirname, '..', 'fixtures', 'skills', 'greet');
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'src-'));

async function saveJsonModel(dir, url) {
  const file = path.join(dir, 'call.json');
  fs.writeFileSync(file, JSON.stringify({ calls: [{ name: 'models.save', args: { provider: 'local', model: 'm-json', baseUrl: url + '/v1' } }] }));
  const electron = require('electron');
  const r = spawnSync(electron, [path.join(__dirname, '..', '..'), '--no-sandbox'], {
    env: { ...process.env, VIA_HOME: dir, VIA_CALL: file }, timeout: 40000, windowsHide: true,
  });
  expect(r.status).toBe(0);
}

test('add greet, keep the toggle, and try the station', async () => {
  const fake = await startFake();
  const dir = home();
  await saveJsonModel(dir, fake.url);
  const { app, page } = await launch(dir);
  try {
    await pickReturns(app, [greetDir]);
    await page.getByTestId('sources-button').click();
    await page.getByTestId('add-skill').click();
    await expect(page.getByTestId('add-preview')).toBeVisible();
    const before = await page.evaluate(() => window.via.call('listSources', {}));
    expect(before.data).toEqual([]);
    await page.getByTestId('add-approve').click();
    await expect(page.getByTestId('source-list')).toContainText('greet');
    await page.getByTestId('source-toggle').click();
    await app.close();
    const again = await launch(dir);
    await again.page.getByTestId('sources-button').click();
    await expect(again.page.getByTestId('source-toggle')).not.toBeChecked();
    await again.page.getByTestId('source-toggle').click();
    await again.page.getByTestId('station-try').click();
    await again.page.getByTestId('try-panel').locator('input').first().fill('Hi');
    await again.page.getByTestId('try-run').click();
    await expect(again.page.getByTestId('try-result')).toContainText('settled', { timeout: 20000 });
    await again.app.close();
  } finally {
    fake.close();
  }
});
