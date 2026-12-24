const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, addModel } = require('./helpers');
const { startFake } = require('../fake-provider');

// X5 [extra:copy-code]
test('X5 the Copy button on a code block puts the exact code on the clipboard', async () => {
  const fake = await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-x5-'));
  let app;
  try {
    const launched = await launch(home);
    app = launched.app;
    const page = launched.page;
    page.on('dialog', (d) => d.accept());
    await addModel(page, fake.url, 'm-code');

    await page.getByTestId('new-chat').click();
    await page.getByTestId('composer').fill('hi');
    await page.getByTestId('composer').press('Enter');
    await expect(page.getByTestId('msg-assistant').getByTestId('msg-text')).toContainText('x = 1', { timeout: 20000 });

    await page.getByTestId('copy-code').click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10000 }).toBe('x = 1\n');
  } finally {
    if (app) await app.close().catch(() => {});
    fake.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
