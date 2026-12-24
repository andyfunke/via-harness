const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../../src/main/store');
const { createSender } = require('../../src/main/send');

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

// X4 [extra:autosave]
test('X4 partial text is saved while streaming and survives an interruption', { timeout: 30000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-autosave-'));
  const store = openStore(dir);
  try {
    let t = 1000;
    const clock = { mono: () => t, now: () => 1798020422000 + t };
    const stream = (conn, request, signal, onText) => {
      onText('a');
      t += 600;
      onText('b');
      return new Promise(() => {}); // never resolves: the reply is still streaming
    };
    const bus = makeBus();
    const sender = createSender({ store, stream, keys: fakeKeys(), emit: bus.emit, filesDir: path.join(dir, 'files'), clock });
    store.saveModel({ provider: 'local', model: 'm' });
    const chatId = store.createChat({});

    const { messageId } = await sender.send({ chatId, text: 'hi' });
    await bus.waitFor((e) => e.type === 'delta' && e.messageId === messageId && e.text === 'b', 'second piece');

    let row = store.getChat(chatId).messages.find((m) => m.id === messageId);
    assert.equal(row.text, 'ab');
    assert.equal(row.status, 'streaming');

    store.markInterrupted();
    row = store.getChat(chatId).messages.find((m) => m.id === messageId);
    assert.equal(row.status, 'interrupted');
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
