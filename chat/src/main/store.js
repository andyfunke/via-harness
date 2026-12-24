// Database for Via chat. One SQLite file through node:sqlite; no other dependency.
// Every method is synchronous. Missing ids throw Error('not found').
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS folders(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('chat','project')), name TEXT NOT NULL, created_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '', folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL, created_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS project_files(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, size INTEGER NOT NULL, text TEXT NOT NULL, created_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS models(id INTEGER PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL, base_url TEXT NOT NULL DEFAULT '', key_blob BLOB, created_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chats(id INTEGER PRIMARY KEY, title TEXT NOT NULL, folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE, model_id INTEGER REFERENCES models(id) ON DELETE SET NULL, created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('user','assistant')), text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK(status IN ('done','streaming','stopped','error','interrupted')), error TEXT, replaced INTEGER NOT NULL DEFAULT 0, model_label TEXT, created_ms INTEGER NOT NULL, first_token_ms INTEGER, finished_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, reasoning_tokens INTEGER, ttft_ms INTEGER, gen_ms INTEGER);
CREATE TABLE IF NOT EXISTS attachments(id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('text','image','pdf')), mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, text TEXT);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO meta VALUES ('schema_version','1');
CREATE TABLE IF NOT EXISTS sources(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('skill','mcp')), name TEXT NOT NULL UNIQUE, revision TEXT NOT NULL, config TEXT NOT NULL, secret_blob BLOB, granted TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stations(id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE, name TEXT NOT NULL, manifest TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, UNIQUE(source_id, name));
CREATE TABLE IF NOT EXISTS pipes(id INTEGER PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, revision TEXT NOT NULL, created_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, pipe_id INTEGER, pipe_revision TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, nodes TEXT NOT NULL, started_ms INTEGER NOT NULL, ended_ms INTEGER);
`;

const DEFAULT_TITLE = 'New chat';
const TITLE_LENGTH = 60;
const SNIPPET_LENGTH = 80;
const SEARCH_LIMIT = 50;

// Columns a caller may set on a message (id and chat_id are fixed by the store).
const MESSAGE_FIELDS = [
  'role', 'text', 'status', 'error', 'replaced', 'model_label', 'created_ms',
  'first_token_ms', 'finished_ms', 'input_tokens', 'output_tokens',
  'reasoning_tokens', 'ttft_ms', 'gen_ms',
];
const ATTACHMENT_FIELDS = ['name', 'kind', 'mime', 'size', 'sha256', 'text'];

const notFound = () => new Error('not found');

function cleanName(value) {
  const name = String(value ?? '').trim();
  if (!name) throw new Error('name required');
  return name;
}

function pick(fields, allowed) {
  const out = {};
  for (const key of Object.keys(fields || {})) {
    if (fields[key] === undefined) continue;
    if (!allowed.includes(key)) throw new Error('unknown field: ' + key);
    out[key] = fields[key];
  }
  return out;
}

// node:sqlite rows can have a null prototype; hand out plain objects.
const plain = (row) => (row ? { ...row } : row);

function snippetAround(text, query) {
  if (typeof text !== 'string' || !text) return null;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return null;
  const start = Math.max(0, idx - Math.floor((SNIPPET_LENGTH - query.length) / 2));
  return text.slice(start, start + SNIPPET_LENGTH);
}

function openStore(dataDir, now = Date.now) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'via.db'));
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);

  const all = (sql, ...args) => db.prepare(sql).all(...args).map(plain);
  const get = (sql, ...args) => plain(db.prepare(sql).get(...args));

  function row(table, id) {
    const found = get(`SELECT * FROM ${table} WHERE id = ?`, id);
    if (!found) throw notFound();
    return found;
  }

  function update(table, id, sets) {
    const keys = Object.keys(sets);
    if (keys.length === 0) return;
    const assign = keys.map((k) => `${k} = ?`).join(', ');
    db.prepare(`UPDATE ${table} SET ${assign} WHERE id = ?`).run(...keys.map((k) => sets[k]), id);
  }

  function remove(table, id) {
    const result = db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    if (result.changes === 0) throw notFound();
  }

  function checkFolder(folderId, kind) {
    if (folderId === null || folderId === undefined) return null;
    const folder = get('SELECT kind FROM folders WHERE id = ?', folderId);
    if (!folder) throw notFound();
    if (folder.kind !== kind) throw new Error(`folder must be a ${kind} folder`);
    return folderId;
  }

  function checkProject(projectId) {
    if (projectId === null || projectId === undefined) return null;
    row('projects', projectId);
    return projectId;
  }

  function checkChatPlacement(folderId, projectId) {
    if (folderId !== null && projectId !== null) {
      throw new Error('project chats cannot be in a chat folder');
    }
  }

  function metaGet(key) {
    const found = get('SELECT value FROM meta WHERE key = ?', key);
    return found ? found.value : null;
  }

  function metaSet(key, value) {
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));
  }

  function metaDelete(key) {
    db.prepare('DELETE FROM meta WHERE key = ?').run(key);
  }

  function getMessages(chatId) {
    return all(
      'SELECT * FROM messages WHERE chat_id = ? AND replaced = 0 ORDER BY created_ms, id',
      chatId,
    ).map((message) => ({
      ...message,
      attachments: all('SELECT * FROM attachments WHERE message_id = ? ORDER BY id', message.id),
    }));
  }

  const store = {
    dataDir,

    tree() {
      return {
        chatFolders: all("SELECT * FROM folders WHERE kind = 'chat' ORDER BY name COLLATE NOCASE, id"),
        projectFolders: all("SELECT * FROM folders WHERE kind = 'project' ORDER BY name COLLATE NOCASE, id"),
        projects: all('SELECT * FROM projects ORDER BY name COLLATE NOCASE, id'),
        chats: all('SELECT * FROM chats ORDER BY updated_ms DESC, id DESC'),
      };
    },

    // Folders
    createFolder(kind, name) {
      if (kind !== 'chat' && kind !== 'project') throw new Error('kind must be chat or project');
      const clean = cleanName(name);
      return db.prepare('INSERT INTO folders (kind, name, created_ms) VALUES (?, ?, ?)')
        .run(kind, clean, now()).lastInsertRowid;
    },

    renameFolder(id, name) {
      row('folders', id);
      update('folders', id, { name: cleanName(name) });
    },

    // Deleting a folder moves its chats and projects to the top level (foreign keys: SET NULL).
    deleteFolder(id) {
      remove('folders', id);
    },

    // Projects
    createProject(name, folderId = null) {
      const clean = cleanName(name);
      checkFolder(folderId, 'project');
      return db.prepare('INSERT INTO projects (name, folder_id, created_ms) VALUES (?, ?, ?)')
        .run(clean, folderId ?? null, now()).lastInsertRowid;
    },

    updateProject(id, fields = {}) {
      row('projects', id);
      const sets = {};
      if (fields.name !== undefined) sets.name = cleanName(fields.name);
      if (fields.instructions !== undefined) sets.instructions = String(fields.instructions ?? '');
      if (fields.folderId !== undefined) sets.folder_id = checkFolder(fields.folderId, 'project');
      update('projects', id, sets);
    },

    // Deleting a project deletes its chats (and their messages) and its files.
    deleteProject(id) {
      remove('projects', id);
    },

    addProjectFile(projectId, file) {
      row('projects', projectId);
      const name = cleanName(file.name);
      return db.prepare('INSERT INTO project_files (project_id, name, size, text, created_ms) VALUES (?, ?, ?, ?, ?)')
        .run(projectId, name, file.size, String(file.text ?? ''), now()).lastInsertRowid;
    },

    removeProjectFile(id) {
      remove('project_files', id);
    },

    projectFiles(projectId) {
      return all('SELECT * FROM project_files WHERE project_id = ? ORDER BY id', projectId);
    },

    // Chats
    createChat(options = {}) {
      const folderId = options.folderId ?? null;
      const projectId = options.projectId ?? null;
      checkChatPlacement(folderId, projectId);
      checkFolder(folderId, 'chat');
      checkProject(projectId);
      const t = now();
      return db.prepare(
        'INSERT INTO chats (title, folder_id, project_id, created_ms, updated_ms) VALUES (?, ?, ?, ?, ?)',
      ).run(DEFAULT_TITLE, folderId, projectId, t, t).lastInsertRowid;
    },

    updateChat(id, fields = {}) {
      const chat = row('chats', id);
      const sets = {};
      if (fields.title !== undefined) sets.title = cleanName(fields.title);
      if (fields.folderId !== undefined) {
        const folderId = fields.folderId ?? null;
        checkChatPlacement(folderId, chat.project_id);
        sets.folder_id = checkFolder(folderId, 'chat');
      }
      if (fields.modelId !== undefined) {
        if (fields.modelId !== null) row('models', fields.modelId);
        sets.model_id = fields.modelId;
      }
      update('chats', id, sets);
    },

    deleteChat(id) {
      remove('chats', id);
    },

    getChat(id) {
      const chat = row('chats', id);
      return { ...chat, messages: getMessages(id), total: store.total(id) };
    },

    // Messages
    addMessage(chatId, fields = {}) {
      row('chats', chatId);
      const values = pick(fields, MESSAGE_FIELDS);
      const t = values.created_ms ?? now();
      values.created_ms = t;
      const keys = Object.keys(values);
      const columns = ['chat_id', ...keys].join(', ');
      const marks = ['?', ...keys.map(() => '?')].join(', ');
      const id = db.prepare(`INSERT INTO messages (${columns}) VALUES (${marks})`)
        .run(chatId, ...keys.map((k) => values[k])).lastInsertRowid;

      db.prepare('UPDATE chats SET updated_ms = ? WHERE id = ?').run(now(), chatId);
      if (values.role === 'user') {
        const text = String(values.text ?? '').trim();
        const chat = row('chats', chatId);
        if (chat.title === DEFAULT_TITLE && text) {
          update('chats', chatId, { title: text.slice(0, TITLE_LENGTH) });
        }
      }
      return id;
    },

    updateMessage(id, fields = {}) {
      row('messages', id);
      update('messages', id, pick(fields, MESSAGE_FIELDS));
    },

    addAttachment(messageId, attachment) {
      row('messages', messageId);
      const values = pick(attachment, ATTACHMENT_FIELDS);
      const keys = Object.keys(values);
      const columns = ['message_id', ...keys].join(', ');
      const marks = ['?', ...keys.map(() => '?')].join(', ');
      return db.prepare(`INSERT INTO attachments (${columns}) VALUES (${marks})`)
        .run(messageId, ...keys.map((k) => values[k])).lastInsertRowid;
    },

    // Counts every assistant reply, including replaced ones.
    total(chatId) {
      row('chats', chatId);
      const sums = get(`
        SELECT
          COALESCE(SUM(CASE WHEN input_tokens IS NOT NULL AND output_tokens IS NOT NULL
            THEN input_tokens + output_tokens ELSE 0 END), 0) AS tokens,
          COALESCE(SUM(CASE WHEN status <> 'streaming' AND (input_tokens IS NULL OR output_tokens IS NULL)
            THEN 1 ELSE 0 END), 0) AS uncounted
        FROM messages WHERE chat_id = ? AND role = 'assistant'`, chatId);
      return { tokens: Number(sums.tokens), uncounted: Number(sums.uncounted) };
    },

    // Models
    saveModel(model) {
      const provider = String(model.provider ?? '').trim();
      const name = String(model.model ?? '').trim();
      // A local server may be left on Automatic (an empty name).
      if (!provider || (!name && provider !== 'local' && !model.modelOptional)) throw new Error('provider and model required');
      const baseUrl = String(model.baseUrl ?? '').trim();

      if (model.id !== undefined && model.id !== null) {
        row('models', model.id);
        const sets = { provider, model: name, base_url: baseUrl };
        if (model.keyBlob !== undefined) sets.key_blob = model.keyBlob;
        update('models', model.id, sets);
        return model.id;
      }

      const id = db.prepare(
        'INSERT INTO models (provider, model, base_url, key_blob, created_ms) VALUES (?, ?, ?, ?, ?)',
      ).run(provider, name, baseUrl, model.keyBlob ?? null, now()).lastInsertRowid;
      if (store.defaultModel() === null) store.setDefaultModel(id);
      return id;
    },

    listModels() {
      return all('SELECT * FROM models ORDER BY id');
    },

    getModel(id) {
      return row('models', id);
    },

    // Chats that used the model keep their chat, with model_id cleared (foreign keys: SET NULL).
    deleteModel(id) {
      row('models', id);
      const wasDefault = metaGet('default_model_id') === String(id);
      remove('models', id);
      if (wasDefault) {
        metaDelete('default_model_id');
        const next = get('SELECT id FROM models ORDER BY id LIMIT 1');
        if (next) metaSet('default_model_id', next.id);
      }
    },

    defaultModel() {
      const id = metaGet('default_model_id');
      if (id === null) return null;
      return get('SELECT * FROM models WHERE id = ?', Number(id)) ?? null;
    },

    setDefaultModel(id) {
      row('models', id);
      metaSet('default_model_id', id);
    },

    getSetting(key) {
      return metaGet('setting_' + key);
    },

    setSetting(key, value) {
      metaSet('setting_' + key, value);
    },

    // A reply left streaming when the app stopped becomes interrupted.
    markInterrupted() {
      db.prepare("UPDATE messages SET status = 'interrupted' WHERE status = 'streaming'").run();
      db.prepare("UPDATE runs SET status = 'held', reason = 'Via stopped' WHERE status = 'running'").run();
    },

    addSource({ kind, name, revision, config, secretBlob = null, granted, enabled = 1 }) {
      const result = db.prepare('INSERT INTO sources(kind, name, revision, config, secret_blob, granted, enabled, created_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(kind, name, revision, config, secretBlob, granted, enabled, now());
      return Number(result.lastInsertRowid);
    },
    listSources() { return all('SELECT * FROM sources ORDER BY id'); },
    getSource(id) { return row('sources', id); },
    removeSource(id) { remove('sources', id); },
    setSourceEnabled(id, enabled) { row('sources', id); db.prepare('UPDATE sources SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id); },
    addStation({ sourceId, name, manifest, enabled = 1 }) {
      const result = db.prepare('INSERT INTO stations(source_id, name, manifest, enabled) VALUES (?, ?, ?, ?)').run(sourceId, name, manifest, enabled);
      return Number(result.lastInsertRowid);
    },
    listStations(sourceId) { return all('SELECT * FROM stations WHERE source_id = ? ORDER BY id', sourceId); },
    getStation(id) { return row('stations', id); },
    setStationEnabled(id, enabled) { row('stations', id); db.prepare('UPDATE stations SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id); },
    setStationManifest(id, manifest) { row('stations', id); db.prepare('UPDATE stations SET manifest = ? WHERE id = ?').run(manifest, id); },
    savePipe({ id, name, body, revision }) {
      if (id) {
        row('pipes', id);
        db.prepare('UPDATE pipes SET name = ?, body = ?, revision = ? WHERE id = ?').run(name, body, revision, id);
        return id;
      }
      const result = db.prepare('INSERT INTO pipes(name, body, revision, created_ms) VALUES (?, ?, ?, ?)').run(name, body, revision, now());
      return Number(result.lastInsertRowid);
    },
    listPipes() { return all('SELECT * FROM pipes ORDER BY id'); },
    getPipe(id) { return row('pipes', id); },
    deletePipe(id) { remove('pipes', id); },
    addRun({ pipeId, pipeRevision, status, reason = null, nodes }) {
      const result = db.prepare('INSERT INTO runs(pipe_id, pipe_revision, status, reason, nodes, started_ms) VALUES (?, ?, ?, ?, ?, ?)').run(pipeId, pipeRevision, status, reason, nodes, now());
      return Number(result.lastInsertRowid);
    },
    updateRun(id, fields) {
      row('runs', id);
      const allowed = ['status', 'reason', 'nodes', 'ended_ms'];
      const sets = {};
      for (const key of Object.keys(fields || {})) {
        if (!allowed.includes(key)) throw new Error('unknown field: ' + key);
        sets[key] = fields[key];
      }
      update('runs', id, sets);
    },
    getRun(id) { return row('runs', id); },

    // Case-insensitive search of chat titles and non-replaced message text.
    search(query) {
      const q = String(query ?? '').trim();
      if (!q) return [];
      const escaped = q.replace(/[\\%_]/g, (c) => '\\' + c);
      const pattern = '%' + escaped + '%';
      const rows = all(`
        SELECT c.id AS chatId, c.title AS title, m.text AS text
        FROM chats c
        LEFT JOIN messages m ON m.chat_id = c.id AND m.replaced = 0
        WHERE c.title LIKE ? ESCAPE '\\' OR m.text LIKE ? ESCAPE '\\'
        ORDER BY c.updated_ms DESC, c.id DESC, m.id ASC`, pattern, pattern);

      const found = new Map();
      for (const r of rows) {
        if (found.has(r.chatId)) continue;
        const snippet = snippetAround(r.title, q) ?? snippetAround(r.text, q);
        if (snippet === null) continue;
        found.set(r.chatId, { chatId: r.chatId, title: r.title, snippet });
        if (found.size >= SEARCH_LIMIT) break;
      }
      return [...found.values()];
    },

    close() {
      db.close();
    },
  };

  return store;
}

module.exports = { openStore };
