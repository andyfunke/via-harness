const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ID = /^[\w.,:/@#\[\]-]{1,200}$/;
const HASH = /^[0-9a-f]{64}$/;

const POINTS = {
  'chat.call': {
    chat: 'int', message: 'int', provider: 'id', model: 'id',
    outcome: ['done', 'cut', 'error', 'stopped'],
    ttft_ms: 'int', gen_ms: 'int', input_tokens: 'int', output_tokens: 'int', reasoning_tokens: 'int',
    prompt: 'text', reply: 'text',
  },
  'engine.call': {
    step: 'id', attempt: 'int', model: 'id',
    outcome: ['finished', 'stopped', 'cut', 'refused', 'error'],
    duration_ms: 'int', input_tokens: 'int', output_tokens: 'int',
    prompt_sha256: 'hash', reply_sha256: 'hash', prompt: 'text', reply: 'text',
  },
  'pipe.run': {
    run: 'int', pipe_revision: 'hash', outcome: ['started', 'done', 'held'],
  },
  'pipe.node': {
    run: 'int', step: 'id', station: 'id', ports: 'id', attempt: 'int', node: 'hash',
    outcome: ['settled', 'failed', 'refused'],
    reason: ['none', 'bad_reply', 'model_error', 'model_stopped', 'script_exit', 'no_box', 'not_allowed', 'switched_off', 'changed', 'server_down', 'tool_error', 'adapter_refused', 'stopped'],
    duration_ms: 'int', input_tokens: 'int', output_tokens: 'int', prompt: 'text', reply: 'text',
  },
  'pipe.adapter': {
    run: 'int', route: 'id', adapter: 'id', outcome: ['settled', 'failed'],
  },
  'mcp.request': {
    source: 'int', method: ['list', 'call'], outcome: ['ok', 'error'], duration_ms: 'int',
  },
  'script.exec': {
    source: 'int', station: 'id', outcome: ['ok', 'error', 'timeout'], exit: 'int', duration_ms: 'int',
  },
};

const secrets = new Set();
let bound = null;
let db = null;
let ready = false;
let lastError = null;
let secretsFn = null;

function addSecret(value) {
  if (typeof value === 'string' && value) secrets.add(value);
}

function readSetting(store) {
  const raw = store.getSetting('telemetry');
  const base = { on: false, file: path.join(store.dataDir, 'telemetry.db'), includeText: false };
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw);
    return {
      on: parsed.on === true,
      file: parsed.file || base.file,
      includeText: parsed.includeText === true,
    };
  } catch {
    return base;
  }
}

function status(store) {
  const cur = readSetting(store);
  return { on: cur.on, file: cur.file, includeText: cur.includeText, lastError };
}

function closeDb() {
  if (db) {
    try { db.close(); } catch { /* closed */ }
    db = null;
  }
}

function onlyEvents(file) {
  const probe = new DatabaseSync(file);
  try {
    const tables = probe.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
    return tables.length === 1 && tables[0] === 'events';
  } finally {
    probe.close();
  }
}

function openDb(file) {
  if (file.startsWith('\\\\') || file.startsWith('//')) throw new Error('file must be an absolute path');
  if (!path.isAbsolute(file)) throw new Error('file must be an absolute path');
  if (fs.existsSync(file) && fs.statSync(file).size > 0) {
    try {
      if (!onlyEvents(file)) throw new Error('that file is not a telemetry database');
    } catch (e) {
      if (e.message === 'that file is not a telemetry database') throw e;
      throw new Error('that file is not a telemetry database');
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = new DatabaseSync(file);
  next.exec('CREATE TABLE IF NOT EXISTS events(n INTEGER PRIMARY KEY, ts_ms INTEGER, point TEXT, data TEXT)');
  return next;
}

async function registerSecrets() {
  if (!secretsFn) return;
  const list = await secretsFn();
  for (const item of list || []) addSecret(item);
}

async function init(store, opts = {}) {
  bound = store;
  secretsFn = opts.secrets || secretsFn;
  ready = false;
  const cur = readSetting(store);
  if (cur.on && cur.includeText) await registerSecrets();
  if (cur.on) {
    closeDb();
    db = openDb(cur.file);
  } else {
    closeDb();
  }
  ready = true;
  lastError = null;
  return status(store);
}

async function configure(store, change = {}, opts = {}) {
  if (opts.secrets) secretsFn = opts.secrets;
  bound = store;
  const cur = readSetting(store);
  const next = { ...cur };
  if (Object.prototype.hasOwnProperty.call(change, 'on')) next.on = change.on === true;
  if (Object.prototype.hasOwnProperty.call(change, 'includeText')) next.includeText = change.includeText === true;
  if (Object.prototype.hasOwnProperty.call(change, 'file')) {
    const file = String(change.file);
    if (file.startsWith('\\\\') || file.startsWith('//') || !path.isAbsolute(file)) throw new Error('file must be an absolute path');
    next.file = file;
  }
  if (next.on) openDb(next.file).close();
  store.setSetting('telemetry', JSON.stringify({ on: next.on, file: next.file, includeText: next.includeText }));
  if (next.on && next.includeText) await registerSecrets();
  closeDb();
  if (next.on) db = openDb(next.file);
  ready = true;
  return status(store);
}

function clean(point, fields, includeText) {
  const spec = POINTS[point];
  const out = {};
  if (!spec) return out;
  for (const [key, kind] of Object.entries(spec)) {
    let value = fields[key];
    if (kind === 'text') {
      if (!includeText) continue;
      value = value == null ? '' : String(value);
      for (const secret of secrets) value = value.split(secret).join('***');
      out[key] = value;
      continue;
    }
    if (kind === 'int') {
      out[key] = Number.isSafeInteger(value) ? value : null;
      continue;
    }
    if (kind === 'hash') {
      out[key] = typeof value === 'string' && HASH.test(value) ? value : null;
      continue;
    }
    if (kind === 'id') {
      const text = value == null ? '' : String(value);
      out[key] = ID.test(text) ? text : 'other';
      continue;
    }
    if (Array.isArray(kind)) {
      out[key] = kind.includes(value) ? value : kind[0];
    }
  }
  return out;
}

function capture(point, fields = {}) {
  try {
    if (!ready || !bound) return;
    const cur = readSetting(bound);
    if (!cur.on || !db) return;
    const data = clean(point, fields || {}, cur.includeText);
    let json = JSON.stringify(data);
    for (const secret of secrets) json = json.split(secret).join('***');
    db.prepare('INSERT INTO events(ts_ms, point, data) VALUES (?, ?, ?)').run(Date.now(), point, json);
    lastError = null;
  } catch (e) {
    lastError = String(e && e.message || e);
  }
}

function read(store, opts = {}) {
  const cur = readSetting(store);
  if (!fs.existsSync(cur.file)) return [];
  const own = db && bound === store ? db : new DatabaseSync(cur.file);
  try {
    const since = Number.isSafeInteger(opts.since) ? opts.since : 0;
    const limit = Number.isSafeInteger(opts.limit) ? opts.limit : 1000;
    return own.prepare('SELECT n, ts_ms, point, data FROM events WHERE ts_ms >= ? ORDER BY n LIMIT ?').all(since, limit).map((row) => ({
      n: row.n, ts_ms: row.ts_ms, point: row.point, ...JSON.parse(row.data),
    }));
  } finally {
    if (own !== db) own.close();
  }
}

module.exports = { configure, status, capture, read, init, addSecret, POINTS };
