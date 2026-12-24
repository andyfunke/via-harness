// One check per fault (F1 to F15).
const { test, expect } = require('@playwright/test');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { launch, pickReturns, addModel } = require('./helpers');
const { startFake } = require('../fake-provider');

// A server that streams the given lines and then never finishes the reply.
async function hanging(...lines) {
  const s = http.createServer((q, r) => { q.resume(); q.on('end', () => { r.writeHead(200, { 'content-type': 'text/event-stream' }); for (const l of lines) r.write('data: ' + l + '\n\n'); }); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections(); s.close(); } };
}
const ONE_PIECE = '{"choices":[{"delta":{"content":"partial"}}]}';
async function start(withModel = true, stub) {
  const fake = stub || await startFake();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-f-'));
  const { app, page } = await launch(home);
  page.setDefaultTimeout(4000);
  page.on('dialog', (d) => d.accept());
  if (withModel) { await addModel(page, fake.url); await page.waitForTimeout(300); }
  const T = (id) => page.getByTestId(id);
  const send = async (t) => { await T('composer').fill(t); await T('composer').press('Enter'); await page.waitForTimeout(900); };
  return { app, page, T, send, fake, home, end: async () => { await app.close(); fake.close(); fs.rmSync(home, { recursive: true, force: true }); } };
}

test('F1 clicking the middle of a chat row opens it, also when the list scrolls', async () => {
  test.setTimeout(150000);
  const c = await start();
  try {
    await c.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 520));
    for (let i = 0; i < 16; i++) {
      await c.T('new-chat').click(); await c.send('m' + i);
      await expect(c.T('msg-assistant').getByTestId('msg-text')).toContainText('fake.');
    }
    await c.T('chat-row').nth(5).click();
    await expect(c.T('name-input')).toHaveCount(0);
  } finally { await c.end(); }
});
test('F2 a draft and its files stay with their own chat', async () => {
  const c = await start();
  try {
    await c.T('new-chat').click(); await c.send('first');
    const f = path.join(c.home, 'secret.txt'); fs.writeFileSync(f, 'x');
    await pickReturns(c.app, [f]); await c.T('attach-button').click(); await c.T('composer').fill('draft for chat one');
    await c.T('new-chat').click();
    await expect(c.T('attach-item')).toHaveCount(0);
    await expect(c.T('composer')).toHaveValue('');
  } finally { await c.end(); }
});
test('F3 a thinking model shows that it is thinking', async () => {
  const c = await start(true, await hanging('{"choices":[{"delta":{"reasoning_content":"hm"}}]}'));
  try {
    await c.T('new-chat').click(); await c.send('x');
    await expect(c.T('msg-assistant').getByTestId('msg-text')).toContainText('Thinking');
  } finally { await c.end(); }
});
test('F4 the list labels chats and projects', async () => {
  const c = await start(false);
  try {
    await c.T('new-chat').click();
    await c.T('new-project').click(); await c.T('name-input').press('Enter');
    await expect(c.T('tree')).toContainText('Chats');
    await expect(c.T('tree')).toContainText('Projects');
  } finally { await c.end(); }
});
for (const [name, key, want] of [['F5 an unreachable server is named in the error', '', /Could not reach http:\/\/127\.0\.0\.1:9/], ['F6 a refused key shows the provider message, not raw JSON', 'm-error401', /401: bad key/]]) {
  test(name, async () => {
    const c = await start(false);
    try {
      await addModel(c.page, key ? c.fake.url : 'http://127.0.0.1:9', key || 'm'); await c.page.waitForTimeout(300);
      await c.T('new-chat').click(); await c.send('x');
      await expect(c.T('msg-assistant')).toContainText(want);
    } finally { await c.end(); }
  });
}
test('F7 project edits are kept when you click away', async () => {
  const c = await start();
  try {
    await c.T('new-chat').click();
    await c.T('new-project').click(); await c.T('name-input').fill('P'); await c.T('name-input').press('Enter');
    await c.page.locator('[data-testid="project-row"] .label').first().click();
    await c.T('project-instructions').fill('keep me');
    await c.T('chat-row').first().locator('.label').click();
    await c.page.locator('[data-testid="project-row"] .label').first().click();
    await expect(c.T('project-instructions')).toHaveValue('keep me');
  } finally { await c.end(); }
});
test('F8 sending with no model leaves no empty chat behind', async () => {
  const c = await start(false);
  try {
    await c.send('hello');
    await expect(c.T('error-banner')).toContainText('model');
    await expect(c.T('chat-row')).toHaveCount(0);
    await expect(c.T('add-model')).toBeVisible();
  } finally { await c.end(); }
});
test('F9 the open chat switches to a model you have just added', async () => {
  const c = await start();
  try {
    await c.T('new-chat').click();
    await addModel(c.page, c.fake.url, 'newer'); await c.page.waitForTimeout(400);
    await expect(c.T('model-select').locator('option:checked')).toContainText('newer');
  } finally { await c.end(); }
});
test('F10 a new chat shows in the list after searching', async () => {
  const c = await start();
  try {
    await c.T('search-input').fill('zzz'); await c.page.waitForTimeout(500);
    await c.T('new-chat').click();
    await expect(c.T('chat-row')).toHaveCount(1);
  } finally { await c.end(); }
});
test('F11 the window has a minimum size', async () => {
  const c = await start(false);
  try {
    const [w, h] = await c.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
    expect(w).toBeGreaterThanOrEqual(640); expect(h).toBeGreaterThanOrEqual(440);
  } finally { await c.end(); }
});
test('F12 the info line shows the first-token time while the reply is still coming', async () => {
  const c = await start(true, await hanging(ONE_PIECE));
  try {
    await c.T('new-chat').click(); await c.send('x');
    await expect(c.T('msg-assistant').getByTestId('msg-meta')).toContainText(/first token \d+ ms/);
  } finally { await c.end(); }
});
test('F13 no developer menu on Windows and Linux; the Mac keeps its menu', async () => {
  const c = await start(false);
  try {
    const none = await c.app.evaluate(({ Menu }) => Menu.getApplicationMenu() === null);
    expect(none).toBe(process.platform !== 'darwin');
  } finally { await c.end(); }
});
test('F14 the Copy button does not cover a long line of code', async () => {
  const srv = http.createServer((q, r) => { q.resume(); q.on('end', () => { r.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const d of [{ choices: [{ delta: { content: '```\n' + 'x'.repeat(300) + '\n```' }, finish_reason: 'stop' }] }]) r.write('data: ' + JSON.stringify(d) + '\n\n'); r.end('data: [DONE]\n\n'); }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const c = await start(true, { url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() });
  try {
    await c.T('new-chat').click(); await c.send('x');
    const b = await c.T('copy-code').boundingBox(), code = await c.page.locator('pre code').boundingBox();
    expect(b.y + b.height).toBeLessThanOrEqual(code.y);
  } finally { await c.end(); }
});
test('F15 the composer keeps the keyboard after Stop', async () => {
  const c = await start(true, await hanging(ONE_PIECE));
  try {
    await c.T('new-chat').click(); await c.send('x');
    await c.T('stop-button').click(); await c.page.waitForTimeout(500);
    await expect(c.T('composer')).toBeFocused();
  } finally { await c.end(); }
});
