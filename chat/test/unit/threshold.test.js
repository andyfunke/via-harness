const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');
const { makeKeys } = require('../../src/main/keys');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'thr-'));
const keys = { seal: async (s) => Buffer.from(s), open: async (b) => String(b) };
function make(files = []) {
  const store = openStore(tmp());
  const dialog = { showOpenDialog: async () => ({ canceled: false, filePaths: files }) };
  return { store, api: createApi({ store, keys, dialog, clipboard: { writeText() {} }, emit: () => {} }) };
}
const file = (name, bytes) => { const p = path.join(tmp(), name); fs.writeFileSync(p, Buffer.alloc(bytes, 97)); return p; };

test('C1 base address rule', async () => {
  const { api } = make();
  await assert.rejects(api.saveModel({ provider: 'openai', model: 'm', baseUrl: 'http://example.com', key: 'k' }), /Base URL must start with/);
  await assert.rejects(api.saveModel({ provider: 'local', model: '', baseUrl: 'ftp://x' }), /Base URL must start with/);
  await api.saveModel({ provider: 'local', model: '', baseUrl: 'http://192.168.0.9:1234/v1' });
  await api.saveModel({ provider: 'openai', model: 'm', baseUrl: 'http://localhost:1/v1', key: 'k' });
});
test('C2 a file that was not picked is refused', async () => {
  const { api } = make();
  const chatId = await api.createChat({});
  await assert.rejects(api.send({ chatId, text: 'x', paths: [file('a.txt', 3)] }), /not picked/);
});
test('C3 unknown provider and theme', async () => {
  const { api } = make();
  await assert.rejects(api.saveModel({ provider: 'nope', model: 'm' }), /unknown provider nope/);
  await assert.rejects(api.setTheme({ theme: 'pink' }), /unknown theme pink/);
});
test('C4 no encryption means no key saved', async () => {
  const k = makeKeys({ isAsyncEncryptionAvailable: async () => false });
  await assert.rejects(k.seal('s'), /cannot encrypt/);
});
test('C5 over 20 MB together', async () => {
  const files = [1, 2, 3, 4, 5].map((n) => file(`i${n}.png`, 5 * 1024 * 1024));
  const { api } = make(files);
  const chatId = await api.createChat({});
  const picked = await api.pickFiles();
  await assert.rejects(api.send({ chatId, text: 'x', paths: picked.map((p) => p.path) }), /over 20 MB/);
});
test('C6 projects refuse images', async () => {
  const { api } = make([file('a.png', 3)]);
  const id = await api.createProject({ name: 'p', folderId: null });
  await assert.rejects(api.addProjectFiles({ id }), /text and PDF files only/);
});
test('C7 deleting the default model moves the default', async () => {
  const { api } = make();
  const a = await api.saveModel({ provider: 'local', model: '' });
  await api.saveModel({ provider: 'local', model: 'two' });
  await api.deleteModel({ id: a });
  assert.equal((await api.listModels())[0].isDefault, true);
});
