const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../../src/main/store');

// X3 [extra:search]
test('X3 search matches titles case-insensitively, treats % literally, and blank gives nothing', { timeout: 20000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-search-'));
  const store = openStore(dir);
  try {
    const whale = store.createChat({});
    store.updateChat(whale, { title: 'Blue whale' });
    const sale = store.createChat({});
    store.updateChat(sale, { title: '50% off' });

    const ids = (query) => store.search(query).map((r) => r.chatId);
    assert.deepEqual(ids('blue'), [whale]);
    assert.deepEqual(ids('0%'), [sale]);
    assert.deepEqual(store.search('zzz'), []);
    assert.deepEqual(store.search(''), []);
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
