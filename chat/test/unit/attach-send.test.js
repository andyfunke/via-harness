const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFake } = require('../fake-provider');
const { openStore } = require('../../src/main/store');
const { createSender } = require('../../src/main/send');
const { readAll } = require('../../src/main/attach');
const providers = require('../../src/main/providers');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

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

// U12
test('U12 a text file and an image reach an OpenAI-style provider as content parts', { timeout: 60000 }, async () => {
  const fake = await startFake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-attach-send-'));
  const store = openStore(dir);
  try {
    const txtPath = path.join(dir, 'n.txt');
    fs.writeFileSync(txtPath, 'hi');
    const pngPath = path.join(dir, 'p.png');
    fs.writeFileSync(pngPath, Buffer.from(PNG_B64, 'base64'));

    const bus = makeBus();
    const keys = {
      seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
      open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
    };
    const sender = createSender({ store, stream: providers.stream, keys, emit: bus.emit, filesDir: path.join(dir, 'files') });
    store.saveModel({ provider: 'local', model: 'm', baseUrl: fake.url + '/v1' });
    const chatId = store.createChat({});

    const files = await readAll([txtPath, pngPath]);
    const { messageId } = await sender.send({ chatId, text: 'read it', files });
    await bus.waitFor((e) => e.type === 'done' && e.messageId === messageId, 'reply');

    const user = fake.requests[0].body.messages.find((m) => m.role === 'user');
    assert.equal(user.content.length, 3);
    assert.deepEqual(user.content[0], { type: 'text', text: '<file name="n.txt">\nhi\n</file>' });
    assert.equal(user.content[1].type, 'image_url');
    assert.ok(user.content[1].image_url.url.startsWith('data:image/png;base64,'));
    assert.deepEqual(user.content[2], { type: 'text', text: 'read it' });
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
