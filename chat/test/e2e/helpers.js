const { _electron, expect } = require('@playwright/test');
const path = require('path');
async function launch(home) {
  const extra = process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : process.platform === 'darwin' ? ['--use-mock-keychain'] : [];
  const env = { ...process.env, VIA_HOME: home };
  const installed = process.env.VIA_EXECUTABLE;
  const app = await _electron.launch(installed ? { executablePath: installed, args: extra, env }
    : { args: [path.join(__dirname, '..', '..'), ...extra], env });
  return { app, page: await app.firstWindow() };
}
async function pickReturns(app, files) {
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }); }, files);
}
async function addModel(page, url, model = 'm') {
  await page.getByTestId('settings-button').click();
  await page.getByTestId('provider-select').selectOption('local');
  await page.getByTestId('baseurl-input').fill(url + '/v1');
  await page.getByTestId('baseurl-input').press('Enter');
  await expect(page.getByTestId('save-model')).toBeEnabled({ timeout: 10000 });
  // Picked from the server's list. A server that is off has no list and stays on Automatic.
  if (await page.getByTestId('model-input').locator(`option[value="${model}"]`).count()) {
    await page.getByTestId('model-input').selectOption(model);
  }
  await page.getByTestId('save-model').click();
}
module.exports = { launch, pickReturns, addModel };
