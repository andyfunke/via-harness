// Light, dark and match system: readable on every screen, and remembered.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { addModel } = require('./helpers');
const { startFake } = require('../fake-provider');

// Playwright forces a light colour scheme unless colorScheme is null, which would hide the app's own choice.
async function launch(home) {
  const extra = process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : process.platform === 'darwin' ? ['--use-mock-keychain'] : [];
  const env = { ...process.env, VIA_HOME: home };
  const installed = process.env.VIA_EXECUTABLE;
  const app = await _electron.launch(installed ? { executablePath: installed, args: extra, env, colorScheme: null }
    : { args: [path.join(__dirname, '..', '..'), ...extra], env, colorScheme: null });
  return { app, page: await app.firstWindow() };
}

// Every visible piece of text whose contrast with what is behind it is under 4.5 to 1.
const faint = (page) => page.evaluate(() => {
  const rgb = (s) => s.match(/[\d.]+/g).map(Number);
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const behind = (n) => { for (; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c[3] !== 0) return c.slice(0, 3); } return [255, 255, 255]; };
  const bad = [];
  for (const n of document.querySelectorAll('body *')) {
    const own = n.matches('select, input, textarea') || [...n.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim());
    if (!own || n.matches('option, :disabled') || !n.getClientRects().length || n.closest('.actions')) continue;
    const a = light(rgb(getComputedStyle(n).color).slice(0, 3)), b = light(behind(n));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 4.5) bad.push(`${n.tagName}.${n.className} "${n.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}`);
  }
  return bad;
});
const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('M8 every screen is readable in light and in dark', async () => {
  test.setTimeout(120000);
  const fake = await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-t-'));
  const { app, page } = await launch(home);
  const T = (id) => page.getByTestId(id);
  const shots = path.join(__dirname, '..', '..', 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const send = async (t) => { await T('composer').fill(t); await T('composer').press('Enter'); await page.waitForTimeout(900); };
  try {
    await addModel(page, fake.url, 'm-code');
    await T('new-chat').click(); await send('code please');
    await addModel(page, fake.url, 'm-error401');
    await T('new-chat').click(); await T('model-select').selectOption({ label: 'm-error401 · local' }); await page.waitForTimeout(300); await send('fail please');
    await expect(page.locator('.msg-error')).toContainText('401: bad key');
    await T('new-project').click(); await T('name-input').press('Enter');
    await T('new-chat-folder').click(); await T('name-input').press('Enter');
    for (const theme of ['light', 'dark']) {
      await T('theme-select').selectOption(theme);
      await expect.poll(() => background(page)).toBe(theme === 'dark' ? 'rgb(27, 27, 26)' : 'rgb(247, 247, 245)');
      const screens = {
        code: () => T('chat-row').filter({ hasText: 'code please' }).locator('.label').click(),
        error: () => T('chat-row').filter({ hasText: 'fail please' }).locator('.label').click(),
        project: () => T('project-row').locator('.label').first().click(),
        settings: () => T('settings-button').click(),
        search: () => T('search-input').fill('please'),
      };
      for (const [name, open] of Object.entries(screens)) {
        await open(); await page.waitForTimeout(500);
        // The banner across the top is only there when something fails; show it to measure it.
        await page.evaluate(() => { const b = document.querySelector('.banner'); b.textContent = 'Something went wrong'; b.hidden = false; });
        expect(await faint(page), `${theme} ${name}`).toEqual([]);
        await page.screenshot({ path: path.join(shots, `${theme}-${name}.png`) });
      }
      await T('search-input').fill(''); await page.waitForTimeout(500);
    }
  } finally { await app.close(); fake.close(); fs.rmSync(home, { recursive: true, force: true }); }
});

test('M9 the choice survives a restart, and match system follows the computer', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-t2-'));
  let { app, page } = await launch(home);
  try {
    await expect(page.getByTestId('theme-select')).toHaveValue('system');
    await page.getByTestId('theme-select').selectOption('dark');
    await expect.poll(() => background(page)).toBe('rgb(27, 27, 26)');
    expect(await faint(page), 'dark first run').toEqual([]);
    await app.close();
    ({ app, page } = await launch(home));
    await expect(page.getByTestId('theme-select')).toHaveValue('dark');
    expect(await background(page)).toBe('rgb(27, 27, 26)');
    await page.getByTestId('theme-select').selectOption('system');
    await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('system');
    const dark = await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors);
    await expect.poll(() => background(page)).toBe(dark ? 'rgb(27, 27, 26)' : 'rgb(247, 247, 245)');
  } finally { await app.close(); fs.rmSync(home, { recursive: true, force: true }); }
});
