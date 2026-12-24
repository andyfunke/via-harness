// The smallest window at 125% and 150% display scaling: the message box and Send stay on screen.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { addModel } = require('./helpers');
const { startFake } = require('../fake-provider');

for (const scale of ['1.25', '1.5']) {
  test(`smallest window at ${scale} scaling`, async () => {
    const fake = await startFake();
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-scale-'));
    const extra = process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : process.platform === 'darwin' ? ['--use-mock-keychain'] : [];
    extra.push(`--force-device-scale-factor=${scale}`);
    const env = { ...process.env, VIA_HOME: home };
    const installed = process.env.VIA_EXECUTABLE;
    const app = await _electron.launch(installed ? { executablePath: installed, args: extra, env }
      : { args: [path.join(__dirname, '..', '..'), ...extra], env });
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(640, 440));
      await addModel(page, fake.url, 'm-code');
      await page.getByTestId('new-chat').click();
      await page.getByTestId('composer').fill('hi');
      await page.getByTestId('composer').press('Enter');
      await expect(page.getByTestId('msg-assistant').getByTestId('msg-text')).toContainText('x = 1');
      const view = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
      for (const id of ['composer', 'send-button', 'attach-button', 'settings-button']) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box.x + box.width, id).toBeLessThanOrEqual(view.w + 1);
        expect(box.y + box.height, id).toBeLessThanOrEqual(view.h + 1);
        expect(box.width, id).toBeGreaterThan(40);
      }
      fs.mkdirSync(path.join(__dirname, '..', '..', 'shots'), { recursive: true });
      await page.screenshot({ path: path.join(__dirname, '..', '..', 'shots', `scale-${scale}.png`) });
    } finally {
      await app.close().catch(() => {});
      fake.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
}
