const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');
const endpoints = require('../../src/core/endpoints');
const { stepRunner } = require('../../src/core/step-runner');
const { loadHarness } = require('../../src/core/load');
const { extensionRevision } = require('../../scripts/keys');

const greetDir = path.join(__dirname, '..', 'fixtures', 'skills', 'greet');
const fakeKeys = () => ({
  seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
  open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
});

function fakeStream() {
  return async (conn, request, signal, onText) => {
    onText('hello');
    return { usage: { input: 1, output: 1, reasoning: null } };
  };
}

function check(schema, value, at = 'result') {
  if (!schema || typeof schema !== 'object') return;
  if (schema.type === 'object') {
    assert.equal(value !== null && typeof value === 'object' && !Array.isArray(value), true, at);
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) assert.ok(schema.properties && Object.hasOwn(schema.properties, key), at + ' extra ' + key);
    }
    for (const key of schema.required || []) assert.ok(Object.hasOwn(value, key), at + ' missing ' + key);
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (Object.hasOwn(value, key)) check(sub, value[key], at + '.' + key);
    }
  } else if (schema.type === 'array') {
    assert.equal(Array.isArray(value), true, at);
    for (const [i, item] of value.entries()) check(schema.items, item, at + '[' + i + ']');
  } else if (schema.type === 'string') assert.equal(typeof value, 'string', at);
  else if (schema.type === 'number' || schema.type === 'integer') assert.equal(typeof value, 'number', at);
  else if (schema.type === 'boolean') assert.equal(typeof value, 'boolean', at);
  else if (schema.type === 'null') assert.equal(value, null, at);
}

async function seed(dir) {
  const store = openStore(dir);
  const keys = fakeKeys();
  const api = createApi({
    store, keys, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [greetDir] }) },
    clipboard: {}, emit: () => {}, stream: fakeStream(),
    call: async () => ({ text: '{"text":"ok"}' }),
  });
  const folderId = await api.createFolder({ kind: 'chat', name: 'Notes' });
  const projectId = await api.createProject({ name: 'Docs' });
  const note = path.join(dir, 'note.txt');
  fs.writeFileSync(note, 'hello');
  const chatId = await api.createChat({});
  const spareChatId = await api.createChat({});
  const modelId = await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
  const spareModelId = await api.saveModel({ provider: 'local', model: 'spare', baseUrl: 'http://127.0.0.1:9/v1' });
  const spareProjectId = await api.createProject({ name: 'Spare' });
  const spareFolderId = await api.createFolder({ kind: 'chat', name: 'Spare' });
  const preview = await api.pickSkill({});
  const sourceId = await api.approveSource({ previewId: preview.previewId });
  const listed = await api.listSources();
  const stationId = listed.find((s) => s.id === sourceId).stations[0].id;
  const shoutApi = createApi({
    store, keys, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [path.join(__dirname, '..', 'fixtures', 'skills', 'shout')] }) },
    clipboard: {}, emit: () => {}, stream: fakeStream(), call: async () => ({ text: '{"text":"ok"}' }),
  });
  const again = await shoutApi.pickSkill({});
  const pipeId = await api.savePipe({
    pipe: {
      name: 'gg',
      steps: [
        { id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } },
        { id: 's2', station: 'greet/do', inputs: { request: { value: 'Again' }, material: { from: 's1.text' } } },
      ],
    },
  });
  const sparePipeId = await api.savePipe({
    pipe: { name: 'spare', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
  });
  const { runId } = await api.runPipe({ id: pipeId });
  store.addProjectFile(projectId, { name: 'note.txt', size: 5, text: 'hello' });
  const projectFileId = store.projectFiles(projectId)[0].id;
  return {
    store, keys, api,
    ids: {
      folderId, projectId, chatId, pipeId, runId, note, modelId, stationId, sourceId,
      spareChatId, spareModelId, spareProjectId, spareFolderId, sparePipeId, projectFileId,
      previewId: again.previewId, messageId: 1, spareSourceId: sourceId,
    },
  };
}

test('E1 every window command has an endpoint or a WINDOW_ONLY entry', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-ep-'));
  const store = openStore(dir);
  try {
    const api = createApi({ store, keys: fakeKeys(), dialog: {}, clipboard: {}, emit: () => {} });
    const names = new Set(endpoints.ENDPOINTS.map((e) => e.name));
    const windowOnly = endpoints.WINDOW_ONLY;
    for (const command of Object.keys(api)) {
      const covered = [...names].some((n) => n.endsWith('.' + command) || n === command) || Object.hasOwn(windowOnly, command)
        || ['tree', 'getChat', 'createChat', 'updateChat', 'deleteChat', 'search', 'send', 'retry', 'stop',
          'listProviders', 'findModels', 'listModels', 'saveModel', 'deleteModel', 'setDefaultModel',
          'getProject', 'createProject', 'updateProject', 'deleteProject', 'removeProjectFile', 'addProjectFiles',
          'createFolder', 'renameFolder', 'deleteFolder', 'pickSkill', 'previewMcp', 'approveSource', 'listSources',
          'removeSource', 'setEnabled', 'setBoxDistro', 'setPorts', 'proposePorts', 'tryStation', 'listPipes',
          'checkPipe', 'savePipe', 'deletePipe', 'runPipe', 'getRun', 'stopRun'].includes(command);
      assert.ok(covered || Object.hasOwn(windowOnly, command), command);
    }
    for (const command of Object.keys(api)) {
      if (Object.hasOwn(windowOnly, command)) continue;
      assert.ok(coveredCommand(command, names), command);
    }
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function coveredCommand(command, names) {
  const map = {
    tree: ['chats.list', 'projects.list', 'folders.list'],
    getChat: ['chats.get'], createChat: ['chats.create'], updateChat: ['chats.update'], deleteChat: ['chats.delete'], search: ['chats.search'],
    send: ['chats.send'], retry: ['chats.retry'], stop: ['chats.stop'],
    listProviders: ['providers.list'], findModels: ['models.find'], listModels: ['models.list'], saveModel: ['models.save'],
    deleteModel: ['models.delete'], setDefaultModel: ['models.setDefault'],
    getProject: ['projects.get'], createProject: ['projects.create'], updateProject: ['projects.update'], deleteProject: ['projects.delete'],
    removeProjectFile: ['projects.removeFile'], addProjectFiles: ['projects.addFiles'],
    createFolder: ['folders.create'], renameFolder: ['folders.rename'], deleteFolder: ['folders.delete'],
    pickSkill: ['sources.inspectSkill'], previewMcp: ['sources.inspectMcp'], approveSource: ['sources.approve'],
    listSources: ['sources.list'], removeSource: ['sources.remove'], setEnabled: ['sources.setEnabled'], setBoxDistro: ['sources.setBoxDistro'],
    setPorts: ['stations.setPorts'], proposePorts: ['stations.proposePorts'], tryStation: ['stations.try'],
    listPipes: ['pipes.list'], checkPipe: ['pipes.check'], savePipe: ['pipes.save'], deletePipe: ['pipes.delete'],
    runPipe: ['pipes.run'], getRun: ['runs.get'], stopRun: ['runs.stop'],
  };
  return (map[command] || []).every((n) => names.has(n));
}

test('E2 each endpoint example runs and matches its output schema', { timeout: 30000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-ep-'));
  const http = require('http');
  const { spawn } = require('child_process');
  const models = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'm' }] }));
  });
  await new Promise((ok) => models.listen(0, '127.0.0.1', ok));
  process.env.VIA_TEST_MODELS = 'http://127.0.0.1:' + models.address().port + '/v1';
  const mcpPort = await new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
  const child = spawn(process.execPath, [require.resolve('@modelcontextprotocol/server-everything/dist/index.js'), 'streamableHttp'], {
    env: { ...process.env, PORT: String(mcpPort) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('mcp did not start')), 15000);
    const onData = (buf) => { if (String(buf).toLowerCase().includes('listen')) { clearTimeout(t); resolve(); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { clearTimeout(t); reject(new Error('mcp exited ' + code)); });
  });
  process.env.VIA_TEST_MCP = 'http://127.0.0.1:' + mcpPort + '/mcp';
  const { store, keys, ids } = await seed(dir);
  try {
    const opened = endpoints.open({
      store, keys, dataDir: dir, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [greetDir] }) },
      call: async () => ({ text: '{"text":"ok"}' }), stream: fakeStream(),
    });
    const later = new Set(['sources.remove', 'sources.approve', 'chats.delete', 'models.delete', 'projects.delete', 'folders.delete', 'pipes.delete']);
    const order = [...endpoints.ENDPOINTS.filter((e) => !later.has(e.name)), ...endpoints.ENDPOINTS.filter((e) => later.has(e.name))];
    for (const ep of order) {
      const args = ep.name === 'models.find' ? { provider: 'local', baseUrl: process.env.VIA_TEST_MODELS }
        : ep.name === 'sources.inspectMcp' ? { name: 'everything', url: process.env.VIA_TEST_MCP, token: '' }
        : ep.example(ids);
      const result = await opened.call(ep.name, args);
      check(ep.output, result, ep.name);
    }
  } finally {
    child.kill('SIGKILL');
    models.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('E3 an extra argument is refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-ep-'));
  const store = openStore(dir);
  try {
    const opened = endpoints.open({ store, keys: fakeKeys(), dataDir: dir });
    await assert.rejects(() => opened.call('chats.list', { extra: 1 }), /unknown argument extra/);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('E4 a runner needs call:telemetry.configure to turn recording on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-ep-'));
  const store = openStore(dir);
  const keys = fakeKeys();
  try {
    const opened = endpoints.open({ store, keys, dataDir: dir });
    const specPath = path.join(dir, 'spec.md');
    fs.writeFileSync(specPath, 'spec');
    const job = { specPath, jobDir: path.join(dir, 'j'), box: 'none' };
    const box = (ops) => ({ async call(method, [state]) { const i = state || 0; return { state: i + 1, op: ops[i] || { do: 'done', result: null } }; } });
    await assert.rejects(
      () => stepRunner({ id: 'sample.rails.t' }, box([{ do: 'call', name: 'telemetry.configure', args: { on: true } }, { do: 'done', result: 1 }]), [])(job, { endpoints: opened }),
      /was not granted call:telemetry.configure/,
    );
    await stepRunner({ id: 'sample.rails.t' }, box([{ do: 'call', name: 'telemetry.configure', args: { on: true } }, { do: 'done', result: 1 }]), ['call:telemetry.configure'])(job, { endpoints: opened });
    assert.equal(require('../../src/core/telemetry').status(store).on, true);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('E5 a grant naming an owner_only endpoint fails to load', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-ep-'));
  fs.mkdirSync(path.join(dir, 'x'));
  const manifest = {
    id: 'sample.runner.r1', version: '1.0.0', title: 'R', port: 'runner', portMajor: 1, main: 'main.js',
    permissions: ['call:sources.inspectMcp'],
  };
  fs.writeFileSync(path.join(dir, 'x', 'via-extension.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, 'x', 'main.js'), 'viaExtension({});');
  let pinned = 'none';
  try { pinned = extensionRevision(path.join(dir, 'x')); } catch { /* refused */ }
  const file = path.join(dir, 'harness.json');
  fs.writeFileSync(file, JSON.stringify({ harness: 1, extensions: [{ dir: 'x', revision: pinned, grant: manifest.permissions }] }));
  const problems = [];
  await loadHarness(file, { problems, openSandbox: async () => ({ call: async () => null }) });
  assert.equal(problems.length, 1);
});

test('E6 db.read of models has no key_blob', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-ep-'));
  const store = openStore(dir);
  const keys = fakeKeys();
  try {
    const api = createApi({ store, keys, dialog: {}, clipboard: {}, emit: () => {} });
    await api.saveModel({ provider: 'openai', model: 'm', key: 'SECRET' });
    const opened = endpoints.open({ store, keys, dataDir: dir });
    const rows = await opened.call('db.read', { table: 'models' });
    assert.equal(JSON.stringify(rows).includes('key_blob'), false);
    assert.equal(JSON.stringify(rows).includes('SECRET'), false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('E7 a call file writes response.json and opens no window', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-ep-'));
  const file = path.join(dir, 'call.json');
  fs.writeFileSync(file, JSON.stringify({ calls: [{ name: 'sources.list', args: {} }] }));
  const electron = require('electron');
  const r = spawnSync(electron, [path.join(__dirname, '..', '..'), '--no-sandbox'], {
    env: { ...process.env, VIA_HOME: dir, VIA_CALL: file }, timeout: 40000, windowsHide: true,
  });
  assert.equal(r.status, 0, String(r.stderr || r.stdout || ''));
  const response = JSON.parse(fs.readFileSync(path.join(dir, 'response.json'), 'utf8'));
  assert.equal(response[0].ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
