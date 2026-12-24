const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake } = require('../fake-provider');
const { openStore } = require('../../src/main/store');
const { createSender } = require('../../src/main/send');
const providers = require('../../src/main/providers');
const format = require('../../src/ui/format');

function makeBus() {
  const seen = [];
  const waiting = [];
  return {
    emit(event) {
      seen.push(event);
      for (const w of [...waiting]) if (w.test(event)) w.done(event);
    },
    waitFor(test, what, ms = 20000) {
      const hit = seen.find(test);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const w = {
          test,
          done: (event) => { clearTimeout(timer); remove(); resolve(event); },
        };
        const remove = () => { const i = waiting.indexOf(w); if (i >= 0) waiting.splice(i, 1); };
        const timer = setTimeout(() => { remove(); reject(new Error('timed out waiting for ' + what)); }, ms);
        waiting.push(w);
      });
    },
  };
}

const fakeKeys = () => ({
  seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
  open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
});

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'via-send-'));
}

function closeQuiet(store) {
  try { store.close(); } catch { /* already closed */ }
}

// U6
test('U6 timing: first token, tokens per second, first-token time and the reply text', { timeout: 30000 }, async () => {
  const dir = tmpDir();
  const store = openStore(dir);
  try {
    let t = 1000;
    const clock = { mono: () => t, now: () => 1798020422000 + t };
    const bus = makeBus();
    const stream = async (conn, request, signal, onText) => {
      t = 1400; onText('a');
      t = 3400; onText('b');
      return { usage: { input: 12, output: 40, reasoning: null }, hiddenThinking: false };
    };
    const sender = createSender({ store, stream, keys: fakeKeys(), emit: bus.emit, filesDir: path.join(dir, 'files'), clock });
    store.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:1234/v1' });
    const chatId = store.createChat({});
    const { messageId } = await sender.send({ chatId, text: 'hi' });
    await bus.waitFor((e) => e.type === 'done' && e.messageId === messageId, 'reply');

    const row = store.getChat(chatId).messages.find((m) => m.id === messageId);
    assert.equal(row.ttft_ms, 400);
    assert.equal(row.gen_ms, 2000);
    assert.equal(format.tps(row), 20);
    assert.equal(row.first_token_ms, 1798020423400);
    assert.equal(row.status, 'done');
    assert.equal(row.text, 'ab');
  } finally {
    closeQuiet(store);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// U7
test('U7 history is sent with every turn and survives a restart', { timeout: 60000 }, async () => {
  const fake = await startFake();
  const dir = tmpDir();
  let store = openStore(dir);
  try {
    const bus = makeBus();
    const seen = [];
    const stream = (conn, request, signal, onText) => {
      seen.push(request);
      return providers.stream(conn, request, signal, onText);
    };
    const sender = createSender({ store, stream, keys: fakeKeys(), emit: bus.emit, filesDir: path.join(dir, 'files') });
    store.saveModel({ provider: 'local', model: 'm', baseUrl: fake.url + '/v1' });
    const chatId = store.createChat({});

    const first = await sender.send({ chatId, text: 'one' });
    await bus.waitFor((e) => e.type === 'done' && e.messageId === first.messageId, 'first reply');
    const second = await sender.send({ chatId, text: 'two' });
    await bus.waitFor((e) => e.type === 'done' && e.messageId === second.messageId, 'second reply');

    const shape = seen[1].messages.map((m) => [m.role, m.parts.map((p) => p.text).join('')]);
    assert.deepEqual(shape, [['user', 'one'], ['assistant', 'Hello from fake.'], ['user', 'two']]);

    closeQuiet(store);
    store = openStore(dir);
    const chat = store.getChat(chatId);
    assert.equal(chat.messages.length, 4);
    assert.equal(chat.title, 'one');
  } finally {
    closeQuiet(store);
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
