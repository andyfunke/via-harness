// A model that thinks and never answers is visible, can be stopped, and is cut off at a limit.
const { test, expect } = require('@playwright/test');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { launch, addModel } = require('./helpers');

async function thinker(end) {
  const state = { sent: [], closed: 0 };
  const s = http.createServer((q, r) => { let raw = ''; q.on('data', (c) => { raw += c; }); q.on('end', () => {
    if (q.method === 'GET') { r.writeHead(404); return r.end(); }
    state.sent.push(JSON.parse(raw));
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    const piece = 'data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'hmm ' } }] }) + '\n\n';
    const timer = setInterval(() => r.write(piece), 30);
    r.on('close', () => { clearInterval(timer); state.closed += 1; });
    if (end) setTimeout(() => { clearInterval(timer); if (end === 'drop') return r.destroy(); r.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] }) + '\n\ndata: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 4096 } }) + '\n\ndata: [DONE]\n\n'); }, 600);
  }); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { state, url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections(); s.close(); } };
}
async function start(end) {
  const stub = await thinker(end);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-spin-'));
  const { app, page } = await launch(home);
  await addModel(page, stub.url);
  await page.waitForTimeout(300);
  const T = (id) => page.getByTestId(id);
  await T('new-chat').click();
  await T('composer').fill('hi'); await T('composer').press('Enter');
  return { stub, page, T, end: async () => { await app.close(); stub.close(); fs.rmSync(home, { recursive: true, force: true }); } };
}

test('S1 thinking is counted in a shut line that opens, and Stop ends it on the server', async () => {
  const c = await start(null);
  try {
    await expect(c.T('thought').locator('summary')).toContainText(/about [1-9]\d+ tokens/);
    await expect(c.page.locator('.thought-text')).toBeHidden();
    await c.T('thought').locator('summary').click();
    await expect(c.page.locator('.thought-text')).toContainText('hmm hmm');
    await c.T('stop-button').click();
    await expect.poll(() => c.stub.state.closed).toBe(1);
    await expect(c.T('msg-meta').last()).toContainText('stopped');
  } finally { await c.end(); }
});

test('S2 a local request carries a length limit and temperature, and hitting the limit is said', async () => {
  const c = await start('length');
  try {
    await expect(c.page.locator('.msg-error')).toContainText('Stopped at the length limit (4096 tokens)');
    expect(c.stub.state.sent[0].max_tokens).toBe(4096);
    expect(c.stub.state.sent[0].temperature).toBe(1);
  } finally { await c.end(); }
});

test('S3 a server that hangs up is said in words', async () => {
  const c = await start('drop');
  try {
    await expect(c.page.locator('.msg-error')).toContainText('closed the connection');
  } finally { await c.end(); }
});
