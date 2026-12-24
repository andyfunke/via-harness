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

// U8
test('U8 a project chat sends its instructions and file text as the system text', { timeout: 60000 }, async () => {
  const fake = await startFake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-project-'));
  const store = openStore(dir);
  try {
    const bus = makeBus();
    const seen = [];
    const stream = (conn, request, signal, onText) => {
      seen.push(request);
      return providers.stream(conn, request, signal, onText);
    };
    const keys = {
      seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
      open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
    };
    const sender = createSender({ store, stream, keys, emit: bus.emit, filesDir: path.join(dir, 'files') });
    store.saveModel({ provider: 'local', model: 'm', baseUrl: fake.url + '/v1' });

    const projectId = store.createProject('P');
    store.updateProject(projectId, { instructions: 'Be brief.' });
    store.addProjectFile(projectId, { name: 'a.txt', size: 5, text: 'alpha' });
    const chatId = store.createChat({ projectId });

    const { messageId } = await sender.send({ chatId, text: 'hi' });
    await bus.waitFor((e) => e.type === 'done' && e.messageId === messageId, 'reply');

    assert.equal(seen[0].system, 'Be brief.\n\n<file name="a.txt">\nalpha\n</file>');
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
