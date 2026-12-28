const { test, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, pickReturns, addModel } = require('./helpers');
const { startFake } = require('../fake-provider');
const seven = Buffer.from('N3q8ryccAAQAaw0JfQAAAAAAAAAgAAAAAAAAAGNdye8BABNWSUEtS0VQVA0KVklBLU9NSVQNCgAAAIEzB64Pz4CuDA/r6py/Nj3+cG8h8gG2wsh59ZGmQOM4D9HLXLf/9AgYD2x2tVbeqSIb5h0PJmlAMI627sr7sAfcYy4/FH89HSnmQRUX5apxv4xxeeo1MF05Pb2DmhJuFG4nABcGGAEJZQAHCwEAASMDAQEFXQAQAAAMfgoBaN9YKgAA', 'base64');
test('archive selection stays inline, and only selected text reaches the server', async () => {
  const fake = await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-review-'));
  const file = path.join(home,'test.7z');
  fs.writeFileSync(file,seven);
  let app;
  try {
    const launched = await launch(home);
    app = launched.app;
    const page = launched.page;
    if (process.env.VIA_TEST_HIDDEN === '1')
      assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible())),false);
    await addModel(page,fake.url);
    await pickReturns(app,[file]);
    await page.getByTestId('attach-button').click();
    await page.getByTestId('composer').fill('Read this');
    await page.getByTestId('send-button').click();
    await page.getByLabel('keep.md').check();
    assert.equal(fake.requests.length,0);
    await page.getByText('Include selected',{exact:true}).click();
    await expect(page.getByTestId('msg-assistant')).toContainText('Hello from fake.');
    const body = JSON.stringify(fake.requests[0].body);
    assert.ok(body.includes('VIA-KEPT') && !body.includes('VIA-OMIT'));
    await expect(page.getByTestId('chat-total')).toContainText('↑');
  } finally {
    if (app) await app.close();
    fake.close();
    fs.rmSync(home,{recursive:true,force:true});
  }
});
