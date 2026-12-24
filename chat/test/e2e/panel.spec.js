const { test, expect } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { launch } = require('./helpers');
const { extensionRevision } = require('../../scripts/keys');

test('X11 a panel shows as text, and its button calls it back', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pn-'));
  const ext = path.join(dir, 'p');
  fs.mkdirSync(ext);
  fs.writeFileSync(path.join(ext, 'via-extension.json'), JSON.stringify({ id: 'sample.panel.t', version: '1.0.0', title: 'Test panel', port: 'panel', portMajor: 1, main: 'main.js', permissions: [] }));
  fs.writeFileSync(path.join(ext, 'main.js'), `viaExtension({
    render: (data) => [{ type: 'text', text: '<img src=x onerror="window.hit=1">' }, { type: 'text', text: 'keys:' + Object.keys(data).length },
      { type: 'input', id: 'name', label: 'Name', value: '' }, { type: 'button', id: 'go', label: 'Go' }],
    act: (data, id, values) => [{ type: 'heading', text: id + ' ' + values.name }],
  });`);
  fs.writeFileSync(path.join(dir, 'harness.json'), JSON.stringify({ harness: 1, extensions: [{ dir: 'p', revision: extensionRevision(ext), grant: [] }] }));
  process.env.VIA_HARNESS = path.join(dir, 'harness.json');
  try {
    const { app, page } = await launch(fs.mkdtempSync(path.join(os.tmpdir(), 'h-')));
    await page.getByTestId('panel-button').click();
    const view = page.locator('[data-view="panel-sample.panel.t"]');
    await expect(view).toContainText('<img src=x');
    await expect(view).toContainText('keys:0');
    expect(await view.locator('img').count()).toBe(0);
    await page.getByTestId('panel-input').fill('Ada');
    await page.getByTestId('panel-action').click();
    await expect(view).toContainText('go Ada');
    await app.close();
  } finally {
    delete process.env.VIA_HARNESS;
  }
});
