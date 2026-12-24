// A model is added and used without any name being typed.
const { test, expect } = require('@playwright/test');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { launch } = require('./helpers');

async function lmStudio() {
  const state = { loaded: 'first-llm', empty: false };
  const s = http.createServer((q, r) => { let raw = ''; q.on('data', (c) => { raw += c; }); q.on('end', () => {
    if (q.method === 'GET') {
      if (q.url !== '/api/v1/models') { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'content-type': 'application/json' });
      const models = state.empty ? [] : ['first-llm', 'second-llm'].map((key) => ({ type: 'llm', key, display_name: key, loaded_instances: key === state.loaded ? [{ id: key }] : [] }));
      return r.end(JSON.stringify({ models }));
    }
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    r.end(`data: {"choices":[{"delta":{"content":"from ${JSON.parse(raw).model}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`);
  }); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { state, url: `http://127.0.0.1:${s.address().port}/v1`, close: () => { s.closeAllConnections(); s.close(); } };
}
async function start() {
  const stub = await lmStudio();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'via-m-'));
  const { app, page } = await launch(home);
  const T = (id) => page.getByTestId(id);
  const form = async () => { await T('settings-button').click(); await T('provider-select').selectOption('local'); await T('baseurl-input').fill(stub.url); await T('baseurl-input').press('Enter'); };
  return { stub, app, page, T, form, end: async () => { await app.close(); stub.close(); fs.rmSync(home, { recursive: true, force: true }); } };
}

test('M6 one loaded model is used with nothing typed, and the chat follows a switch', async () => {
  const c = await start();
  try {
    await c.form();
    await expect(c.T('model-input').locator('option')).toContainText(['Automatic', 'first-llm (loaded)', 'second-llm']);
    expect(await c.T('model-input').evaluate((n) => n.tagName)).toBe('SELECT');
    await c.T('save-model').click();
    await c.T('new-chat').click();
    await c.T('composer').fill('hi'); await c.T('composer').press('Enter');
    await expect(c.T('msg-assistant').last()).toContainText('from first-llm');
    c.stub.state.loaded = 'second-llm';
    await c.T('composer').fill('hi again'); await c.T('composer').press('Enter');
    await expect(c.T('msg-assistant').last()).toContainText('from second-llm');
  } finally { await c.end(); }
});

test('M7 server off, no models and a missing key are explained, never asking for a name', async () => {
  const c = await start();
  try {
    await c.T('settings-button').click();
    await expect(c.T('model-status')).toContainText('API key');
    await expect(c.T('save-model')).toBeDisabled();
    await c.form();
    await expect(c.T('model-status')).toContainText('2 found');
    c.stub.state.empty = true; await c.T('model-refresh').click();
    await expect(c.T('model-status')).toContainText('no models');
    await c.T('baseurl-input').fill('http://127.0.0.1:9/v1'); await c.T('baseurl-input').press('Enter');
    await expect(c.T('model-status')).toContainText('Could not reach http://127.0.0.1:9');
    await expect(c.T('save-model')).toBeEnabled();
    await c.T('provider-select').selectOption('openai');
    await c.T('baseurl-input').fill('http://127.0.0.1:9/v1');
    await c.T('key-input').fill('k'); await c.T('key-input').press('Enter');
    await expect(c.T('model-status')).toContainText('Could not reach');
    await expect(c.T('save-model')).toBeDisabled();
    await expect(c.page.locator('[data-view="settings"] input')).toHaveCount(2); // address and key only
  } finally { await c.end(); }
});
