const { test, expect } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { launch } = require('./helpers');
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'w-'));

test('W1 the window cannot navigate, open windows or reach Node', async () => {
  const { app, page } = await launch(home());
  await expect(page.getByTestId('new-chat')).toBeVisible();
  const url = page.url();
  await page.evaluate(() => { location.href = 'https://example.com/'; window.open('https://example.com/'); });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(url);
  expect(app.windows().length).toBe(1);
  expect(await page.evaluate(() => typeof require)).toBe('undefined');
  await app.close();
});
test('W2 delete asks first and No keeps the chat', async () => {
  const { app, page } = await launch(home());
  await page.getByTestId('new-chat').click();
  page.once('dialog', (d) => d.dismiss());
  await page.getByTestId('chat-row').getByTestId('delete').click();
  await expect(page.getByTestId('chat-row')).toHaveCount(1);
  await app.close();
});
test('W3 Shift+Enter is a new line', async () => {
  const { app, page } = await launch(home());
  await page.getByTestId('composer').fill('a');
  await page.getByTestId('composer').press('Shift+Enter');
  await expect(page.getByTestId('composer')).toHaveValue('a\n');
  await app.close();
});
test('W4 rename a chat and find it by search', async () => {
  const { app, page } = await launch(home());
  await page.getByTestId('new-chat').click();
  await page.getByTestId('chat-row').getByTestId('rename').click();
  await page.getByTestId('name-input').fill('Zebra');
  await page.getByTestId('name-input').press('Enter');
  await page.getByTestId('search-input').fill('zebra');
  await page.getByTestId('search-result').click();
  await expect(page.getByTestId('chat-title')).toHaveText('Zebra');
  await app.close();
});
test('W5 a headless job writes result.json and opens no window', async () => {
  const dir = home();
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ specPath: path.join(dir, 'no-such.md'), jobDir: path.join(dir, 'j'), box: 'none', baseUrl: 'http://127.0.0.1:1/v1' }));
  const electron = require('electron');
  const r = spawnSync(electron, [path.join(__dirname, '..', '..'), '--no-sandbox'], { env: { ...process.env, VIA_HOME: dir, VIA_MAKE_JOB: path.join(dir, 'job.json') }, timeout: 40000, windowsHide: true });
  expect(r.status).toBe(0);
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')).ok).toBe(false);
});
