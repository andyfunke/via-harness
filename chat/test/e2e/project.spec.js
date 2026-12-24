const { test, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, pickReturns, addModel } = require('./helpers');
const { startFake } = require('../fake-provider');

// E3
test('E3 a project folder holds a project whose instructions and file reach the provider', async () => {
  const fake = await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-e3-home-'));
  const inputs = fs.mkdtempSync(path.join(os.tmpdir(), 'via-e3-in-'));
  const aPath = path.join(inputs, 'a.txt');
  fs.writeFileSync(aPath, 'alpha');
  let app;
  try {
    const launched = await launch(home);
    app = launched.app;
    const page = launched.page;
    page.on('dialog', (d) => d.accept());
    await addModel(page, fake.url);

    await page.getByTestId('new-project-folder').click();
    await page.getByTestId('name-input').fill('F');
    await page.getByTestId('name-input').press('Enter');

    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('P');
    await page.getByTestId('name-input').press('Enter');

    await page.locator('[data-testid="project-row"][data-name="P"]').click();
    await page.getByTestId('project-folder-select').selectOption({ label: 'F' });
    await page.getByTestId('project-instructions').fill('Be brief.');
    await page.getByTestId('project-save').click();

    await pickReturns(app, [aPath]);
    await page.getByTestId('project-add-file').click();
    await expect(page.getByTestId('project-file-row')).toHaveCount(1, { timeout: 20000 });

    await page.getByTestId('project-new-chat').click();
    await page.getByTestId('composer').fill('hi');
    await page.getByTestId('composer').press('Enter');
    await expect(page.getByTestId('msg-assistant').getByTestId('msg-text')).toContainText('Hello from fake.', { timeout: 20000 });

    const last = fake.requests[fake.requests.length - 1].body;
    const system = last.messages.find((m) => m.role === 'system');
    assert.ok(system, 'a system message was sent');
    assert.ok(system.content.includes('Be brief.'), system.content);
    assert.ok(system.content.includes('alpha'), system.content);
  } finally {
    if (app) await app.close().catch(() => {});
    fake.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(inputs, { recursive: true, force: true });
  }
});
