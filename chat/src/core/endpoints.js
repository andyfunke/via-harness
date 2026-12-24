const fs = require('fs');
const path = require('path');
const { createApi } = require('../main/api');
const { openObjects } = require('./pipe/objects');
const { readAll } = require('../main/attach');
const telemetry = require('./telemetry');
const { DatabaseSync } = require('node:sqlite');

const S = { type: 'string' };
const I = { type: 'integer' };
const B = { type: 'boolean' };
const N = { type: 'null' };
const any = {};
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const arr = (items) => ({ type: 'array', items });
const nil = obj({});

function typeOf(schema, value) {
  if (!schema || !schema.type) return true;
  if (schema.type === 'integer') return Number.isSafeInteger(value);
  if (schema.type === 'number') return typeof value === 'number';
  if (schema.type === 'string') return typeof value === 'string';
  if (schema.type === 'boolean') return typeof value === 'boolean';
  if (schema.type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (schema.type === 'array') return Array.isArray(value);
  if (schema.type === 'null') return value === null;
  return true;
}

function validate(schema, args) {
  const input = args == null ? {} : args;
  if (!typeOf(schema, input)) throw new Error('args is not object');
  for (const key of Object.keys(input)) {
    if (schema.properties && !Object.hasOwn(schema.properties, key) && schema.additionalProperties === false) {
      throw new Error('unknown argument ' + key);
    }
  }
  for (const key of schema.required || []) {
    if (!Object.hasOwn(input, key)) throw new Error('missing argument ' + key);
  }
  for (const [key, sub] of Object.entries(schema.properties || {})) {
    if (!Object.hasOwn(input, key) || input[key] === undefined) continue;
    if (sub && sub.type && !typeOf(sub, input[key])) throw new Error(key + ' is not ' + sub.type);
  }
  return input;
}

function apiOf(ctx) {
  if (ctx.api) return ctx.api;
  const waiting = [];
  const api = createApi({
    store: ctx.store,
    keys: ctx.keys,
    dialog: ctx.dialog || { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    clipboard: { writeText() {} },
    emit: (e) => { if (e.type === 'done' && waiting.length) waiting.shift()(); },
    stream: ctx.stream,
    call: ctx.call,
  });
  api.waitDone = () => new Promise((ok) => waiting.push(ok));
  ctx.api = api;
  return api;
}

const ENDPOINTS = [];

function add(name, what, input, output, owner_only, run, example) {
  ENDPOINTS.push({ name, what, input, output, owner_only, run, example });
}

add('chats.list', 'List chats', nil, arr(obj({ id: I, title: S, folder_id: { type: ['integer', 'null'] }, project_id: { type: ['integer', 'null'] }, model_id: { type: ['integer', 'null'] }, created_ms: I, updated_ms: I })), false,
  async (ctx) => (await apiOf(ctx).tree()).chats, () => ({}));
add('chats.get', 'Get one chat', obj({ id: I }, ['id']), obj({ id: I, title: S, folder_id: any, project_id: any, model_id: any, created_ms: I, updated_ms: I, messages: arr(any), total: any }, ['id']), false,
  async (ctx, args) => apiOf(ctx).getChat(args), (ids) => ({ id: ids.chatId }));
add('chats.create', 'Create a chat', obj({ folderId: I, projectId: I }), I, false,
  async (ctx, args) => apiOf(ctx).createChat(args), () => ({}));
add('chats.update', 'Update a chat', obj({ id: I, title: S, folderId: I, modelId: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).updateChat(args), (ids) => ({ id: ids.chatId, title: 'Named' }));
add('chats.delete', 'Delete a chat', obj({ id: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).deleteChat(args), (ids) => ({ id: ids.spareChatId }));
add('chats.search', 'Search chats', obj({ query: S }, ['query']), arr(any), false,
  async (ctx, args) => apiOf(ctx).search(args), () => ({ query: 'hello' }));
add('chats.send', 'Send a chat message and wait', obj({ chatId: I, text: S, paths: arr(S) }, ['chatId', 'text']), obj({ messageId: I }), false,
  async (ctx, args) => {
    if (ctx.runner && args.paths) throw new Error((ctx.caller || 'runner') + ' may not set paths');
    const api = apiOf(ctx);
    const done = api.waitDone();
    const sent = await api.send({ chatId: args.chatId, text: args.text, paths: args.paths || [] });
    await done;
    return sent;
  }, (ids) => ({ chatId: ids.chatId, text: 'hello again' }));
add('chats.retry', 'Retry the last chat reply', obj({ chatId: I }, ['chatId']), obj({ messageId: I }), false,
  async (ctx, args) => {
    const api = apiOf(ctx);
    const done = api.waitDone();
    const sent = await api.retry(args);
    await done;
    return sent;
  }, (ids) => ({ chatId: ids.chatId }));
add('chats.stop', 'Stop a chat reply', obj({ messageId: I }, ['messageId']), N, false,
  async (ctx, args) => apiOf(ctx).stop(args), (ids) => ({ messageId: ids.messageId || 1 }));

add('providers.list', 'List providers', nil, obj({ providers: arr(any), problems: arr(S) }), false,
  async (ctx) => apiOf(ctx).listProviders(), () => ({}));
add('models.find', 'Find models at an address', obj({ provider: S, baseUrl: S, key: S }, ['provider']), any, true,
  async (ctx, args) => apiOf(ctx).findModels(args), () => ({ provider: 'local', baseUrl: 'http://127.0.0.1:9/v1' }));
add('models.list', 'List saved models', nil, arr(obj({ id: I, provider: S, model: S, baseUrl: S, hasKey: B, isDefault: B })), false,
  async (ctx) => apiOf(ctx).listModels(), () => ({}));
add('models.save', 'Save a model', obj({ id: I, provider: S, model: S, baseUrl: S, key: S }, ['provider', 'model']), I, true,
  async (ctx, args) => apiOf(ctx).saveModel(args), () => ({ provider: 'local', model: 'm2', baseUrl: 'http://127.0.0.1:9/v1' }));
add('models.delete', 'Delete a model', obj({ id: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).deleteModel(args), (ids) => ({ id: ids.spareModelId }));
add('models.setDefault', 'Set the default model', obj({ id: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).setDefaultModel(args), (ids) => ({ id: ids.modelId }));

add('projects.list', 'List projects', nil, arr(any), false,
  async (ctx) => (await apiOf(ctx).tree()).projects, () => ({}));
add('projects.get', 'Get one project', obj({ id: I }, ['id']), any, false,
  async (ctx, args) => apiOf(ctx).getProject(args), (ids) => ({ id: ids.projectId }));
add('projects.create', 'Create a project', obj({ name: S, folderId: I }, ['name']), I, false,
  async (ctx, args) => apiOf(ctx).createProject(args), () => ({ name: 'More' }));
add('projects.update', 'Update a project', obj({ id: I, name: S, instructions: S, folderId: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).updateProject(args), (ids) => ({ id: ids.projectId, name: 'Docs' }));
add('projects.delete', 'Delete a project', obj({ id: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).deleteProject(args), (ids) => ({ id: ids.spareProjectId }));
add('projects.removeFile', 'Remove a project file', obj({ id: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).removeProjectFile(args), (ids) => ({ id: ids.projectFileId }));
add('projects.addFiles', 'Add files to a project', obj({ id: I, paths: arr(S) }, ['id', 'paths']), arr(any), true,
  async (ctx, args) => {
    const files = await readAll(args.paths);
    if (files.some((f) => f.kind === 'image')) throw new Error('projects take text and PDF files only');
    for (const f of files) ctx.store.addProjectFile(args.id, { name: f.name, size: f.size, text: f.text });
    return ctx.store.projectFiles(args.id).map((f) => ({ id: f.id, name: f.name, size: f.size }));
  }, (ids) => ({ id: ids.projectId, paths: [ids.note] }));

add('folders.list', 'List folders', nil, obj({ chatFolders: arr(any), projectFolders: arr(any) }), false,
  async (ctx) => { const t = await apiOf(ctx).tree(); return { chatFolders: t.chatFolders, projectFolders: t.projectFolders }; }, () => ({}));
add('folders.create', 'Create a folder', obj({ kind: S, name: S }, ['kind', 'name']), I, false,
  async (ctx, args) => apiOf(ctx).createFolder(args), () => ({ kind: 'chat', name: 'More' }));
add('folders.rename', 'Rename a folder', obj({ id: I, name: S }, ['id', 'name']), N, false,
  async (ctx, args) => apiOf(ctx).renameFolder(args), (ids) => ({ id: ids.folderId, name: 'Notes' }));
add('folders.delete', 'Delete a folder', obj({ id: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).deleteFolder(args), (ids) => ({ id: ids.spareFolderId }));

add('files.add', 'Add a file to the object store', obj({ path: S }, ['path']), obj({ name: S, sha256: S, size: I }, ['name', 'sha256', 'size']), true,
  async (ctx, args) => {
    const [file] = await readAll([args.path]);
    const objects = openObjects(path.join(ctx.dataDir, 'ast'));
    const sha256 = objects.putBytes(file.bytes);
    return { name: file.name, sha256, size: file.size };
  }, (ids) => ({ path: ids.note }));

add('sources.inspectSkill', 'Inspect a skill folder', obj({ path: S }, ['path']), any, true,
  async (ctx, args) => {
    const install = require('../extensions/via.source.skill/install');
    return install.inspect(args.path);
  }, () => ({ path: path.join(__dirname, '..', '..', 'test', 'fixtures', 'skills', 'greet') }));
add('sources.inspectMcp', 'Inspect an MCP server', obj({ name: S, url: S, token: S }, ['name', 'url']), any, true,
  async (ctx, args) => apiOf(ctx).previewMcp(args), () => ({ name: 'everything', url: 'http://127.0.0.1:9/mcp', token: '' }));
add('sources.approve', 'Approve a source preview', obj({ previewId: I }, ['previewId']), I, true,
  async (ctx, args) => apiOf(ctx).approveSource(args), (ids) => ({ previewId: ids.previewId }));
add('sources.list', 'List sources', nil, arr(any), false,
  async (ctx) => apiOf(ctx).listSources(), () => ({}));
add('sources.remove', 'Remove a source', obj({ id: I }, ['id']), N, false,
  async (ctx, args) => apiOf(ctx).removeSource(args), (ids) => ({ id: ids.spareSourceId }));
add('sources.setEnabled', 'Switch a source or station', obj({ sourceId: I, stationId: I, enabled: B }, ['sourceId', 'enabled']), N, false,
  async (ctx, args) => apiOf(ctx).setEnabled(args), (ids) => ({ sourceId: ids.sourceId, enabled: true }));
add('sources.setBoxDistro', 'Set the WSL distro', obj({ distro: S }, ['distro']), S, true,
  async (ctx, args) => apiOf(ctx).setBoxDistro(args), () => ({ distro: 'Ubuntu' }));
add('stations.setPorts', 'Confirm station ports', obj({ stationId: I, ports: arr(any) }, ['stationId', 'ports']), N, false,
  async (ctx, args) => apiOf(ctx).setPorts(args), (ids) => ({ stationId: ids.stationId, ports: [] }));
add('stations.proposePorts', 'Propose names for unconfirmed ports', obj({ stationId: I }, ['stationId']), arr(any), false,
  async (ctx, args) => apiOf(ctx).proposePorts(args), (ids) => ({ stationId: ids.stationId }));
add('stations.try', 'Try a station once', obj({ stationId: I, inputs: any }, ['stationId']), any, false,
  async (ctx, args) => apiOf(ctx).tryStation(args), (ids) => ({ stationId: ids.stationId, inputs: { request: { value: 'Hi' } } }));

add('pipes.list', 'List pipes', nil, arr(any), false, async (ctx) => apiOf(ctx).listPipes(), () => ({}));
add('pipes.check', 'Check a pipe', obj({ pipe: any }, ['pipe']), any, false, async (ctx, args) => apiOf(ctx).checkPipe(args), () => ({
  pipe: { name: 'g', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
}));
add('pipes.save', 'Save a pipe', obj({ id: I, pipe: any }, ['pipe']), I, false, async (ctx, args) => apiOf(ctx).savePipe(args), () => ({
  pipe: { name: 'g2', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
}));
add('pipes.delete', 'Delete a pipe', obj({ id: I }, ['id']), N, false, async (ctx, args) => apiOf(ctx).deletePipe(args), (ids) => ({ id: ids.sparePipeId }));
add('pipes.run', 'Run a pipe and wait', obj({ id: I }, ['id']), obj({ runId: I }), false, async (ctx, args) => apiOf(ctx).runPipe(args), (ids) => ({ id: ids.pipeId }));
add('runs.get', 'Get a run', obj({ runId: I }, ['runId']), any, false, async (ctx, args) => apiOf(ctx).getRun(args), (ids) => ({ runId: ids.runId }));
add('runs.stop', 'Stop a run', obj({ runId: I }, ['runId']), N, false, async (ctx, args) => apiOf(ctx).stopRun(args), (ids) => ({ runId: ids.runId }));

add('telemetry.status', 'Read the telemetry setting', nil, obj({ on: B, file: S, includeText: B, lastError: any }), false,
  async (ctx) => telemetry.status(ctx.store), () => ({}));
add('telemetry.configure', 'Change the telemetry setting', obj({ on: B, file: S, includeText: B }), obj({ on: B, file: S, includeText: B, lastError: any }), false,
  async (ctx, args) => {
    if (ctx.runner) {
      if (Object.hasOwn(args, 'file')) throw new Error((ctx.caller || 'runner') + ' may not set file');
      if (Object.hasOwn(args, 'includeText')) throw new Error((ctx.caller || 'runner') + ' may not set includeText');
    }
    return telemetry.configure(ctx.store, args);
  }, () => ({ on: false }));
add('telemetry.read', 'Read telemetry events', obj({ since: I, limit: I }), arr(any), false,
  async (ctx, args) => telemetry.read(ctx.store, args), () => ({}));

add('db.schema', 'List database tables', nil, obj({ tables: any }), false, async (ctx) => {
  const db = new DatabaseSync(path.join(ctx.store.dataDir, 'via.db'));
  try {
    const tables = {};
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
      tables[name] = db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name).filter((c) => c !== 'key_blob' && c !== 'secret_blob');
    }
    return { tables };
  } finally { db.close(); }
}, () => ({}));
add('db.read', 'Read rows from one table', obj({ table: S, where: any, limit: I }, ['table']), arr(any), false, async (ctx, args) => {
  const db = new DatabaseSync(path.join(ctx.store.dataDir, 'via.db'));
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
    if (!tables.includes(args.table)) throw new Error('no table ' + args.table);
    const cols = db.prepare(`PRAGMA table_info(${args.table})`).all().map((c) => c.name);
    const where = args.where || {};
    for (const key of Object.keys(where)) {
      if (key === 'key_blob' || key === 'secret_blob') throw new Error('no column ' + key);
      if (!cols.includes(key)) throw new Error('no column ' + key);
    }
    const shown = cols.filter((c) => c !== 'key_blob' && c !== 'secret_blob');
    const limit = Math.min(Number.isSafeInteger(args.limit) ? args.limit : 500, 500);
    const clauses = Object.keys(where).map((k) => k + ' = ?');
    const sql = 'SELECT ' + shown.join(', ') + ' FROM ' + args.table + (clauses.length ? ' WHERE ' + clauses.join(' AND ') : '') + ' LIMIT ?';
    return db.prepare(sql).all(...Object.values(where), limit).map((row) => ({ ...row }));
  } finally { db.close(); }
}, () => ({ table: 'models' }));

add('via.describe', 'Describe Via', nil, any, false, async (ctx) => require('./describe').describe(ctx), () => ({}));

const WINDOW_ONLY = {
  pickFiles: 'dialog; files.add instead',
  copy: 'clipboard',
  getTheme: 'window only',
  setTheme: 'window only',
  listPanels: 'window only',
  panel: 'window only',
};

function open(ctx) {
  const state = { ...ctx };
  return {
    list() { return ENDPOINTS.map(({ name, what, input, output, owner_only }) => ({ name, what, input, output, owner_only })); },
    async call(name, args, opts = {}) {
      const ep = ENDPOINTS.find((e) => e.name === name);
      if (!ep) throw new Error('no endpoint ' + name);
      const clean = validate(ep.input, args || {});
      return ep.run({ ...state, runner: !!opts.runner, caller: opts.caller }, clean);
    },
  };
}

module.exports = { ENDPOINTS, WINDOW_ONLY, open };
