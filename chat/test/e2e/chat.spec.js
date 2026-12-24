const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, addModel } = require('./helpers');
const { startFake } = require('../fake-provider');

// E1
test('E1 a chat runs, shows its timing and total, and is still there after a restart', async () => {
  const fake = await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-e1-'));
  let app;
  try {
    let launched = await launch(home);
    app = launched.app;
    let page = launched.page;
    page.on('dialog', (d) => d.accept());
    await addModel(page, fake.url);
    await page.getByTestId('new-chat').click();
    await page.getByTestId('composer').fill('hi');
    await page.getByTestId('composer').press('Enter');

    const reply = page.getByTestId('msg-assistant');
    await expect(reply.getByTestId('msg-text')).toContainText('Hello from fake.', { timeout: 20000 });
    await expect(reply.getByTestId('msg-meta')).toContainText(/\.\d{3} [+-]\d\d:\d\d · first token \d+ ms · \d+\.\d t\/s · in 12 out 3/);
    await expect(page.getByTestId('chat-total')).toContainText('Total tokens: 15');

    await app.close();
    app = undefined;

    launched = await launch(home);
    app = launched.app;
    page = launched.page;
    page.on('dialog', (d) => d.accept());
    await page.getByTestId('chat-row').first().click();
    const again = page.getByTestId('msg-assistant');
    await expect(again.getByTestId('msg-text')).toContainText('Hello from fake.', { timeout: 20000 });
    await expect(again.getByTestId('msg-meta')).toContainText(/\.\d{3} [+-]\d\d:\d\d · first token \d+ ms · \d+\.\d t\/s · in 12 out 3/);
    await expect(page.getByTestId('chat-total')).toContainText('Total tokens: 15');
  } finally {
    if (app) await app.close().catch(() => {});
    fake.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
