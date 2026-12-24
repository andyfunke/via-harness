const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { openStore } = require('../../src/main/store');

// U9
test('U9 chat folders: a chat survives its folder, and a deleted chat leaves no messages', { timeout: 20000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-chats-'));
  const store = openStore(dir);
  try {
    const folderId = store.createFolder('chat', 'Work');
    const chatId = store.createChat({ folderId });
    store.renameFolder(folderId, 'Job');
    store.updateChat(chatId, { folderId: null });
    store.updateChat(chatId, { folderId });
    store.addMessage(chatId, { role: 'user', text: 'x', status: 'done' });
    assert.equal(store.getChat(chatId).messages.length, 1);

    store.deleteFolder(folderId);
    assert.equal(store.getChat(chatId).folder_id, null);

    store.deleteChat(chatId);
    assert.throws(() => store.getChat(chatId), /not found/);
    store.close();

    const db = new DatabaseSync(path.join(dir, 'via.db'));
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?').get(chatId).n, 0);
    } finally {
      db.close();
    }
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
