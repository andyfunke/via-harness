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

// U14
test('U14 the chat total counts known tokens and counts a reply without usage apart', { timeout: 60000 }, async () => {
  const fake = await startFake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-total-'));
  const store = openStore(dir);
  try {
    const bus = makeBus();
    const keys = {
      seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
      open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
    };
    const sender = createSender({ store, stream: providers.stream, keys, emit: bus.emit, filesDir: path.join(dir, 'files') });
    const baseUrl = fake.url + '/v1';
    const withUsage = store.saveModel({ provider: 'local', model: 'm', baseUrl });
    const noUsage = store.saveModel({ provider: 'local', model: 'm-nousage', baseUrl });
    const chatId = store.createChat({});

    const sendAndWait = async (text) => {
      const { messageId } = await sender.send({ chatId, text });
      await bus.waitFor((e) => e.type === 'done' && e.messageId === messageId, 'reply ' + text);
    };

    await sendAndWait('one');
    store.updateChat(chatId, { modelId: noUsage });
    await sendAndWait('two');
    store.updateChat(chatId, { modelId: withUsage });
    await sendAndWait('three');

    assert.deepEqual(store.total(chatId), { tokens: 30, uncounted: 1 });
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
