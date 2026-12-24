const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');
const { listModels, pickLocal } = require('../../src/main/providers');

// A server that answers GETs from a table and every POST with a one-word reply.
async function server(routes) {
  const sent = [];
  const s = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.method === 'GET') {
        const body = routes[req.url.split('?')[0]];
        if (body === undefined) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(typeof body === 'function' ? body() : body));
      }
      sent.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${s.address().port}`, sent, close: () => { s.closeAllConnections(); s.close(); } };
}
const lm = (...loaded) => () => ({ models: ['one', 'two'].map((key) => ({ type: 'llm', key, display_name: key.toUpperCase(), loaded_instances: loaded.includes(key) ? [{ id: key }] : [] }))
  .concat({ type: 'embedding', key: 'emb', loaded_instances: [{ id: 'emb' }] }) });
const ids = (list) => list.map((m) => `${m.id}:${m.loaded}`);

test('M1 LM Studio, its older list, Ollama and a plain server', async () => {
  const cases = [
    [{ '/api/v1/models': lm('two') }, ['one:false', 'two:true']],
    [{ '/api/v0/models': { data: [{ id: 'a', type: 'llm', state: 'loaded' }, { id: 'e', type: 'embeddings', state: 'loaded' }] } }, ['a:true']],
    [{ '/v1/models': { data: [{ id: 'a' }, { id: 'b' }] }, '/api/ps': { models: [{ model: 'b' }] } }, ['a:false', 'b:true']],
    [{ '/v1/models': { data: [{ id: 'a' }] } }, ['a:null']],
  ];
  for (const [routes, want] of cases) {
    const s = await server(routes);
    try { assert.deepEqual(ids(await listModels({ provider: 'local', baseUrl: s.url + '/v1', key: '' })), want); } finally { s.close(); }
  }
});

test('M2 the cloud lists keep chat models only; no list and no server are told apart', async () => {
  const s = await server({
    '/v1/models': { data: [{ id: 'old-chat', created: 1 }, { id: 'text-embedding-x', created: 9 }, { id: 'new-chat', created: 5 }] },
    '/a/v1/models': { data: [{ id: 'c-1', display_name: 'C One' }] },
    '/g/models': { models: [{ name: 'models/g-1', displayName: 'G One', supportedGenerationMethods: ['generateContent'] }, { name: 'models/e', supportedGenerationMethods: ['embedContent'] }] },
  });
  try {
    assert.deepEqual((await listModels({ provider: 'openai', baseUrl: s.url + '/v1', key: 'k' })).map((m) => m.id), ['new-chat', 'old-chat']);
    assert.deepEqual(await listModels({ provider: 'anthropic', baseUrl: s.url + '/a', key: 'k' }), [{ id: 'c-1', label: 'C One', loaded: null }]);
    assert.deepEqual(await listModels({ provider: 'gemini', baseUrl: s.url + '/g', key: 'k' }), [{ id: 'g-1', label: 'G One', loaded: null }]);
    assert.equal(await listModels({ provider: 'local', baseUrl: s.url + '/none/v1', key: '' }), null);
  } finally { s.close(); }
  await assert.rejects(listModels({ provider: 'local', baseUrl: 'http://127.0.0.1:9/v1', key: '' }), /Could not reach/);
});

test('M3 which name is sent', () => {
  const m = (id, loaded) => ({ id, loaded });
  assert.equal(pickLocal('', [m('a', false), m('b', true)]), 'b');
  assert.equal(pickLocal('a', [m('a', false), m('b', true)]), 'b');
  assert.equal(pickLocal('a', [m('a', true), m('b', true)]), 'a');
  assert.equal(pickLocal('gone', [m('a', true)]), 'a');
  assert.equal(pickLocal('gone', [m('a', null)]), 'a');
  assert.equal(pickLocal('alias', [m('a', null), m('b', null)]), 'alias');
  assert.equal(pickLocal('b', [m('a', false), m('b', false)]), 'b');
  assert.equal(pickLocal('x', null), 'x');
  assert.equal(pickLocal('', null), '');
  assert.throws(() => pickLocal('', []), /no models/);
  assert.throws(() => pickLocal('', [m('a', false), m('b', false)]), /No model is loaded/);
  assert.throws(() => pickLocal('', [m('a', null), m('b', null)]), /Choose one in Settings/);
});

test('M4 a chat follows the server when its loaded model changes, and keeps a name saved before', async () => {
  let loaded = 'one';
  const s = await server({ '/api/v1/models': () => lm(loaded)() });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-models-'));
  const store = openStore(dir);
  try {
    const waiting = [];
    const api = createApi({ store, keys: {}, dialog: {}, clipboard: {}, emit: (e) => { if (e.type === 'done') waiting.shift()(); } });
    const send = async (chatId) => {
      const done = new Promise((ok) => waiting.push(ok));
      await api.send({ chatId, text: 'hi' });
      await done;
      return { sent: s.sent.at(-1).model, label: store.getChat(chatId).messages.at(-1).model_label };
    };
    await api.saveModel({ provider: 'local', model: '', baseUrl: s.url + '/v1' });
    const auto = store.createChat({});
    assert.deepEqual(await send(auto), { sent: 'one', label: 'local/one' });
    loaded = 'two';
    assert.deepEqual(await send(auto), { sent: 'two', label: 'local/two' });
    const named = store.createChat({});
    store.updateChat(named, { modelId: await api.saveModel({ provider: 'local', model: 'typed-before', baseUrl: s.url + '/v1' }) });
    assert.equal((await send(named)).sent, 'two');
    loaded = 'none';
    await api.send({ chatId: auto, text: 'again' });
    await new Promise((ok) => setTimeout(ok, 500));
    assert.match(store.getChat(auto).messages.at(-1).error, /No model is loaded/);
  } finally {
    store.close(); s.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M5 a key already saved for an address is reused there and nowhere else; the theme is kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-models-'));
  const store = openStore(dir);
  const keys = { seal: async (t) => Buffer.from(t), open: async (b) => String(b) };
  const applied = [];
  try {
    const api = createApi({ store, keys, dialog: {}, clipboard: {}, emit: () => {}, applyTheme: (t) => applied.push(t) });
    await api.saveModel({ provider: 'openai', model: 'a', key: 'k1' });
    await api.saveModel({ provider: 'openai', model: 'b' });
    await assert.rejects(api.saveModel({ provider: 'openai', model: 'c', baseUrl: 'https://elsewhere.example/v1' }), /key required/);
    await assert.rejects(api.saveModel({ provider: 'openai', model: '', key: 'k' }), /model required/);
    assert.deepEqual(await api.findModels({ provider: 'anthropic' }), { needsKey: true });
    assert.equal(await api.getTheme(), 'system');
    await api.setTheme({ theme: 'dark' });
    assert.equal(await api.getTheme(), 'dark');
    assert.deepEqual(applied, ['dark']);
    await assert.rejects(api.setTheme({ theme: 'pink' }), /unknown theme/);
  } finally {
    store.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
