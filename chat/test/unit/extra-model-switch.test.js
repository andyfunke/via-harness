const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake } = require('../fake-provider');
const { openStore } = require('../../src/main/store');
const { createSender } = require('../../src/main/send');
const providers = require('../../src/main/providers');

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

// X2 [extra:model-switch]
test('X2 each chat uses its own model', { timeout: 60000 }, async () => {
  const fake = await startFake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-switch-'));
  const store = openStore(dir);
  try {
    const bus = makeBus();
    const sender = createSender({ store, stream: providers.stream, keys: fakeKeys(), emit: bus.emit, filesDir: path.join(dir, 'files') });
    const baseUrl = fake.url + '/v1';
    store.saveModel({ provider: 'local', model: 'a', baseUrl });
    const b = store.saveModel({ provider: 'local', model: 'b', baseUrl });

    const first = store.createChat({});
    store.updateChat(first, { modelId: b });
    const second = store.createChat({});

    const one = await sender.send({ chatId: first, text: 'hi' });
    await bus.waitFor((e) => e.type === 'done' && e.messageId === one.messageId, 'first reply');
    const two = await sender.send({ chatId: second, text: 'hi' });
    await bus.waitFor((e) => e.type === 'done' && e.messageId === two.messageId, 'second reply');

    assert.equal(fake.requests[0].body.model, 'b');
    assert.equal(fake.requests[1].body.model, 'a');
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
