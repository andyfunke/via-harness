const { test, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./helpers');
const { startFake } = require('../fake-provider');

// E5: uses the real safeStorage (the helper gives the test Keychain or basic password store).
test('E5 a saved key is encrypted on disk and still works after a restart', async () => {
  const fake = await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-e5-'));
  let app;
  try {
    let launched = await launch(home);
    app = launched.app;
    let page = launched.page;
    page.on('dialog', (d) => d.accept());

    await page.getByTestId('settings-button').click();
    await page.getByTestId('provider-select').selectOption('openai');
    await page.getByTestId('baseurl-input').fill(fake.url + '/v1');
    await page.getByTestId('key-input').fill('test-key');
    await page.getByTestId('key-input').press('Enter');
    await page.getByTestId('model-input').selectOption('m');
    await page.getByTestId('save-model').click();
    // The key box is emptied after a successful save.
    await expect(page.getByTestId('key-input')).toHaveValue('', { timeout: 20000 });

    await app.close();
    app = undefined;

    const files = fs.readdirSync(home).filter((name) => name.startsWith('via.db'));
    assert.ok(files.length > 0, 'database files exist');
    for (const name of files) {
      assert.equal(fs.readFileSync(path.join(home, name)).includes(Buffer.from('test-key')), false, name);
    }

    launched = await launch(home);
    app = launched.app;
    page = launched.page;
    page.on('dialog', (d) => d.accept());
    await page.getByTestId('new-chat').click();
    await page.getByTestId('composer').fill('hi');
    await page.getByTestId('composer').press('Enter');
    await expect(page.getByTestId('msg-assistant').getByTestId('msg-text')).toContainText('Hello from fake.', { timeout: 20000 });

    const last = fake.requests[fake.requests.length - 1];
    assert.equal(last.headers.authorization, 'Bearer test-key');
  } finally {
    if (app) await app.close().catch(() => {});
    fake.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
