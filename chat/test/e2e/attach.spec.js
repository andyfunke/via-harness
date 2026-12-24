const { test, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, pickReturns, addModel } = require('./helpers');
const { startFake } = require('../fake-provider');
const { PDF_B64 } = require('../pdf-fixture');

// All strings anywhere in a parsed request body, so JSON escaping does not hide them.
function allText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(allText).join('\n');
  if (value && typeof value === 'object') return Object.values(value).map(allText).join('\n');
  return '';
}

// E4
test('E4 attached text and PDF reach the provider; an over-size file is refused and the composer keeps its text', async () => {
  const fake = await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-e4-home-'));
  const inputs = fs.mkdtempSync(path.join(os.tmpdir(), 'via-e4-in-'));
  const nPath = path.join(inputs, 'n.txt');
  fs.writeFileSync(nPath, 'hi');
  const pdfPath = path.join(inputs, 'z.pdf');
  fs.writeFileSync(pdfPath, Buffer.from(PDF_B64, 'base64'));
  const bigPath = path.join(inputs, 'big.txt');
  fs.writeFileSync(bigPath, Buffer.alloc(2 * 1024 * 1024, 0x61));
  let app;
  try {
    const launched = await launch(home);
    app = launched.app;
    const page = launched.page;
    page.on('dialog', (d) => d.accept());
    await addModel(page, fake.url);

    await pickReturns(app, [nPath, pdfPath]);
    await page.getByTestId('attach-button').click();
    await expect(page.getByTestId('attach-item')).toHaveCount(2);
    await page.getByTestId('composer').fill('read it');
    await page.getByTestId('send-button').click();
    await expect(page.getByTestId('msg-assistant').getByTestId('msg-text')).toContainText('Hello from fake.', { timeout: 20000 });

    const first = allText(fake.requests[0].body);
    assert.ok(first.includes('<file name="n.txt">'), 'text file reached the provider');
    assert.ok(first.includes('ZEBRA-42'), 'PDF text reached the provider');

    await pickReturns(app, [bigPath]);
    await page.getByTestId('attach-button').click();
    await page.getByTestId('composer').fill('again');
    await page.getByTestId('send-button').click();
    await expect(page.getByTestId('error-banner')).toContainText('too large', { timeout: 20000 });
    await expect(page.getByTestId('composer')).toHaveValue('again');
    assert.equal(fake.requests.length, 1, 'the refused send did not reach the provider');
  } finally {
    if (app) await app.close().catch(() => {});
    fake.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(inputs, { recursive: true, force: true });
  }
});
