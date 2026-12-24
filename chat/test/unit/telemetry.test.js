const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const https = require('https');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');
const telemetry = require('../../src/core/telemetry');

const greetDir = path.join(__dirname, '..', 'fixtures', 'skills', 'greet');
const fakeKeys = () => ({
  seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
  open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
});

function fakeStream(reply = 'hello') {
  return async (conn, request, signal, onText) => {
    onText(reply);
    return { usage: { input: 1, output: 1, reasoning: null } };
  };
}

function make(dir, extra = {}) {
  const store = extra.store || openStore(dir);
  const keys = extra.keys || fakeKeys();
  const waiting = [];
  const api = createApi({
    store, keys,
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [greetDir] }) },
    clipboard: {},
    emit: (e) => { if (e.type === 'done') waiting.shift()?.(); },
    stream: extra.stream || fakeStream(),
    call: extra.call || (async () => ({ text: '{"text":"ok"}' })),
  });
  const send = async (chatId, text) => {
    const done = new Promise((ok) => waiting.push(ok));
    await api.send({ chatId, text });
    await done;
  };
  return { store, api, keys, send };
}

async function secretsOf(store, keys) {
  const out = [];
  for (const model of store.listModels()) {
    if (model.key_blob) out.push(await keys.open(Buffer.from(model.key_blob)));
  }
  for (const source of store.listSources()) {
    if (source.secret_blob) out.push(await keys.open(Buffer.from(source.secret_blob)));
  }
  return out;
}

async function chatAndPipe(api, send) {
  await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
  const chatId = await api.createChat({});
  await send(chatId, 'hi');
  const preview = await api.pickSkill({});
  await api.approveSource({ previewId: preview.previewId });
  const pipeId = await api.savePipe({
    pipe: { name: 'g', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
  });
  await api.runPipe({ id: pipeId });
}

test('L1 off: chat and pipe write no telemetry file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  const { store, api, keys, send } = make(dir);
  try {
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await chatAndPipe(api, send);
    assert.equal(fs.existsSync(path.join(dir, 'telemetry.db')), false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L2 configure on writes chat.call, pipe.run and pipe.node', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  const { store, api, keys, send } = make(dir);
  try {
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await telemetry.configure(store, { on: true });
    await chatAndPipe(api, send);
    const points = telemetry.read(store, {}).map((e) => e.point);
    assert.ok(points.includes('chat.call'));
    assert.ok(points.includes('pipe.run'));
    assert.ok(points.includes('pipe.node'));
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L3 telemetry stays on after the store is closed and reopened', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  let { store, api, keys, send } = make(dir);
  try {
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await telemetry.configure(store, { on: true });
    store.close();
    store = openStore(dir);
    ({ api, send } = make(dir, { store, keys }));
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    assert.equal(telemetry.status(store).on, true);
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    const chatId = await api.createChat({});
    await send(chatId, 'again');
    assert.ok(telemetry.read(store, {}).some((e) => e.point === 'chat.call'));
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L4 planted secret appears nowhere in the telemetry file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  const secret = 'SECRET-7f3a';
  const { store, api, keys, send } = make(dir, {
    stream: async () => { throw new Error('failed ' + secret); },
  });
  try {
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await telemetry.configure(store, { on: true, includeText: true });
    await api.saveModel({ provider: 'openai', model: 'm', key: secret });
    store.addSource({
      kind: 'mcp', name: 'srv', revision: 'a'.repeat(64),
      config: JSON.stringify({ url: 'https://example.com/mcp', manifest: { stations: [] } }),
      secretBlob: await keys.seal(secret), granted: '[]',
    });
    const chatId = await api.createChat({});
    await send(chatId, 'hi');
    const file = telemetry.status(store).file;
    assert.equal(fs.readFileSync(file).includes(Buffer.from(secret)), false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L5 planted text is written only when includeText is on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  const { store, api, keys, send } = make(dir);
  try {
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await telemetry.configure(store, { on: true, includeText: false });
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    const chatId = await api.createChat({});
    await send(chatId, 'PLANTED-TEXT');
    const file = telemetry.status(store).file;
    assert.equal(fs.readFileSync(file).includes(Buffer.from('PLANTED-TEXT')), false);
    await telemetry.configure(store, { includeText: true });
    await send(chatId, 'PLANTED-TEXT');
    assert.equal(fs.readFileSync(file).includes(Buffer.from('PLANTED-TEXT')), true);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L6 a stored unused key is redacted after reopen and includeText', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  const secret = 'SECRET-7f3a';
  let { store, api, keys, send } = make(dir);
  try {
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await api.saveModel({ provider: 'openai', model: 'm', key: secret });
    await telemetry.configure(store, { includeText: true });
    store.close();
    store = openStore(dir);
    ({ api, send } = make(dir, { store, keys }));
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await telemetry.configure(store, { on: true });
    await api.saveModel({ provider: 'local', model: 'local', baseUrl: 'http://127.0.0.1:9/v1' });
    const chatId = await api.createChat({});
    await send(chatId, 'the key is ' + secret);
    const bytes = fs.readFileSync(telemetry.status(store).file);
    assert.equal(bytes.includes(Buffer.from(secret)), false);
    assert.equal(bytes.includes(Buffer.from('***')), true);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L7 telemetry opens no network on or off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  const { store, api, keys, send } = make(dir);
  let count = 0;
  const boom = () => { count += 1; throw new Error('network'); };
  const orig = {
    connect: net.connect, http: http.request, https: https.request, fetch: global.fetch,
  };
  net.connect = boom;
  http.request = boom;
  https.request = boom;
  global.fetch = boom;
  try {
    await telemetry.init(store, { secrets: () => secretsOf(store, keys) });
    await api.saveModel({ provider: 'openai', model: 'm', key: 'k' });
    const preview = await api.pickSkill({});
    await api.approveSource({ previewId: preview.previewId });
    const pipeId = await api.savePipe({
      pipe: { name: 'g', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
    });
    let chatId = await api.createChat({});
    await send(chatId, 'hi');
    await api.runPipe({ id: pipeId });
    await telemetry.configure(store, { on: true });
    chatId = await api.createChat({});
    await send(chatId, 'hi');
    await api.runPipe({ id: pipeId });
    assert.equal(count, 0);
  } finally {
    net.connect = orig.connect;
    http.request = orig.http;
    https.request = orig.https;
    global.fetch = orig.fetch;
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L8 no window command or test id is named telemetry', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tel-'));
  const { store, api } = make(dir);
  try {
    for (const name of Object.keys(api)) assert.equal(name.includes('telemetry'), false);
    const surface = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'core', 'surface.json'), 'utf8'));
    for (const id of surface.testIds) assert.equal(id.includes('telemetry'), false);
    for (const name of surface.commands) assert.equal(name.includes('telemetry'), false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
