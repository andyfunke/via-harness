const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./helpers');

// E2
test('E2 a chat folder keeps its chat after a restart, and deleting the folder keeps the chat', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-e2-'));
  let app;
  try {
    let launched = await launch(home);
    app = launched.app;
    let page = launched.page;
    page.on('dialog', (d) => d.accept());

    await page.getByTestId('new-chat-folder').click();
    await page.getByTestId('name-input').fill('Work');
    await page.getByTestId('name-input').press('Enter');

    await page.getByTestId('new-chat').click();
    await page.getByTestId('chat-folder-select').selectOption({ label: 'Work' });
    const chatInFolder = '[data-testid="folder-row"][data-name="Work"] [data-testid="chat-row"]';
    await expect(page.locator(chatInFolder)).toHaveCount(1);

    await app.close();
    app = undefined;

    launched = await launch(home);
    app = launched.app;
    page = launched.page;
    page.on('dialog', (d) => d.accept());
    await expect(page.locator(chatInFolder)).toHaveCount(1, { timeout: 20000 });

    await page.locator('[data-testid="folder-row"][data-name="Work"]').getByTestId('delete').first().click();
    await expect(page.locator('[data-testid="folder-row"][data-name="Work"]')).toHaveCount(0);
    await expect(page.getByTestId('chat-row')).toHaveCount(1);
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
  }
});
