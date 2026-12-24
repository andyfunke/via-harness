const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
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

// X1 [extra:stop-retry]
test('X1 stop keeps the partial reply, and retry replaces the last reply', { timeout: 60000 }, async () => {
  const fake = await startFake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-stop-'));
  const store = openStore(dir);
  try {
    const bus = makeBus();
    const sender = createSender({ store, stream: providers.stream, keys: fakeKeys(), emit: bus.emit, filesDir: path.join(dir, 'files') });
    store.saveModel({ provider: 'local', model: 'm-slow', baseUrl: fake.url + '/v1' });
    const chatId = store.createChat({});

    const { messageId } = await sender.send({ chatId, text: 'hi' });
    await bus.waitFor((e) => e.type === 'delta' && e.messageId === messageId, 'first piece');
    await sender.stop(messageId);
    await bus.waitFor((e) => e.type === 'done' && e.messageId === messageId, 'stopped reply');

    const stopped = store.getChat(chatId).messages.find((m) => m.id === messageId);
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.text, 'Hello ');
    assert.equal(stopped.input_tokens, null);
    assert.equal(stopped.output_tokens, null);

    const retried = await sender.retry(chatId);
    await bus.waitFor((e) => e.type === 'done' && e.messageId === retried.messageId, 'retried reply');

    const replies = store.getChat(chatId).messages.filter((m) => m.role === 'assistant');
    assert.equal(replies.length, 1);
    assert.equal(replies[0].id, retried.messageId);
    store.close();

    const db = new DatabaseSync(path.join(dir, 'via.db'));
    try {
      const old = db.prepare('SELECT status, text, replaced FROM messages WHERE id = ?').get(messageId);
      assert.equal(old.replaced, 1);
      assert.equal(old.status, 'stopped');
      assert.equal(old.text, 'Hello ');
    } finally {
      db.close();
    }
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
