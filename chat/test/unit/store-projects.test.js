const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { openStore } = require('../../src/main/store');

// U10
test('U10 project folders: a project survives its folder, and a deleted project leaves no chat, message or file', { timeout: 20000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-projects-'));
  const store = openStore(dir);
  try {
    const folderId = store.createFolder('project', 'F');
    const projectId = store.createProject('P', folderId);
    const chatId = store.createChat({ projectId });
    store.addMessage(chatId, { role: 'user', text: 'x', status: 'done' });
    store.addProjectFile(projectId, { name: 'a.txt', size: 5, text: 'alpha' });

    store.deleteFolder(folderId);
    const project = store.tree().projects.find((p) => p.id === projectId);
    assert.ok(project, 'project survives folder delete');
    assert.equal(project.folder_id, null);

    store.deleteProject(projectId);
    assert.throws(() => store.getChat(chatId), /not found/);
    store.close();

    const db = new DatabaseSync(path.join(dir, 'via.db'));
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chats WHERE project_id = ?').get(projectId).n, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?').get(chatId).n, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM project_files WHERE project_id = ?').get(projectId).n, 0);
    } finally {
      db.close();
    }
  } finally {
    try { store.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
