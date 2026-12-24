const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');
const providers = require('../../src/main/providers');

// Fake keys: unit tests never load Electron. The real safeStorage is proven by E5.
const fakeKeys = () => ({
  seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
  open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
});

// U13
test('U13 a saved key is listed only as hasKey and never appears in the database files', { timeout: 20000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-keys-'));
  let store = openStore(dir);
  try {
    const api = createApi({ store, keys: fakeKeys(), dialog: {}, clipboard: {}, emit: () => {}, stream: providers.stream });
    const id = await api.saveModel({ provider: 'openai', model: 'm', key: 'test-key' });
    const list = await api.listModels();
    const row = list.find((m) => m.id === id);
    assert.ok(row, 'saved model is listed');
    assert.equal(row.hasKey, true);
    assert.equal('key' in row, false);
    assert.equal('keyBlob' in row, false);
    assert.equal('key_blob' in row, false);

    store.close();
    const files = fs.readdirSync(dir).filter((name) => name.startsWith('via.db'));
    assert.ok(files.length > 0, 'database files exist');
    for (const name of files) {
      assert.equal(fs.readFileSync(path.join(dir, name)).includes(Buffer.from('test-key')), false, name);
    }
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
