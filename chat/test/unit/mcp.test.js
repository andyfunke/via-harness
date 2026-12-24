const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');

const greetDir = path.join(__dirname, '..', 'fixtures', 'skills', 'greet');
const fakeKeys = () => ({
  seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
  open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
});

function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

async function startEverything() {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', '..', 'node_modules', '@modelcontextprotocol', 'server-everything', 'dist', 'index.js'), 'streamableHttp'], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server-everything did not start')), 15000);
    const onData = (buf) => {
      if (String(buf).toLowerCase().includes('listen')) { clearTimeout(t); resolve(); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { clearTimeout(t); reject(new Error('server exited ' + code)); });
  });
  const log = [];
  const keep = (buf) => { log.push(String(buf)); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  return {
    port, url: 'http://127.0.0.1:' + port + '/mcp', child, log,
    close: () => { child.kill('SIGKILL'); },
  };
}

function make(dir, dialogPaths) {
  const store = openStore(dir);
  const api = createApi({
    store, keys: fakeKeys(),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: dialogPaths || [greetDir] }) },
    clipboard: {}, emit: () => {},
    call: async () => ({ text: '{"text":"ok"}' }),
  });
  return { store, api };
}

test('M1 inspect lists get-sum and get-structured-content', { timeout: 30000 }, async () => {
  const server = await startEverything();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    const preview = await api.previewMcp({ name: 'everything', url: server.url, token: '' });
    const names = preview.manifest.stations.map((s) => s.key);
    assert.ok(names.some((n) => n.endsWith('/get-sum')));
    assert.ok(names.some((n) => n.endsWith('/get-structured-content')));
  } finally {
    store.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M2 get-sum output unknown before try and text proven after', { timeout: 30000 }, async () => {
  const server = await startEverything();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    const preview = await api.previewMcp({ name: 'everything', url: server.url, token: '' });
    const id = await api.approveSource({ previewId: preview.previewId });
    const listed = (await api.listSources()).find((s) => s.id === id);
    const station = listed.stations.find((s) => (s.key || s.name).endsWith('/get-sum'));
    const out = station.ports.find((p) => p.direction === 'out');
    assert.equal(out.type, 'unknown');
    const tried = await api.tryStation({ stationId: station.id, inputs: { a: { value: 2 }, b: { value: 3 } } });
    assert.equal(tried.status, 'settled');
    const after = (await api.listSources()).find((s) => s.id === id).stations.find((s) => s.id === station.id);
    const proven = after.ports.find((p) => p.direction === 'out');
    assert.equal(proven.type, 'text');
    assert.equal(proven.origin, 'proven');
  } finally {
    store.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M3 get-structured-content to greet pipe settles', { timeout: 30000 }, async () => {
  const server = await startEverything();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    const skill = await api.pickSkill({});
    await api.approveSource({ previewId: skill.previewId });
    const preview = await api.previewMcp({ name: 'everything', url: server.url, token: '' });
    await api.approveSource({ previewId: preview.previewId });
    const pipeId = await api.savePipe({
      pipe: {
        name: 'weather',
        steps: [
          { id: 's1', station: 'everything/get-structured-content', inputs: { location: { value: 'New York' } } },
          { id: 's2', station: 'greet/do', inputs: { request: { value: 'Summarise' }, material: { from: 's1.result' } } },
        ],
      },
    });
    const { runId } = await api.runPipe({ id: pipeId });
    const run = await api.getRun({ runId });
    assert.equal(run.status, 'done');
  } finally {
    store.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M4 switched-off station refuses a saved pipe', { timeout: 30000 }, async () => {
  const server = await startEverything();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    const skill = await api.pickSkill({});
    await api.approveSource({ previewId: skill.previewId });
    const preview = await api.previewMcp({ name: 'everything', url: server.url, token: '' });
    const id = await api.approveSource({ previewId: preview.previewId });
    const pipeId = await api.savePipe({
      pipe: {
        name: 'weather',
        steps: [
          { id: 's1', station: 'everything/get-structured-content', inputs: { location: { value: 'New York' } } },
          { id: 's2', station: 'greet/do', inputs: { request: { value: 'Summarise' }, material: { from: 's1.result' } } },
        ],
      },
    });
    const station = (await api.listSources()).find((s) => s.id === id).stations.find((s) => (s.key || '').endsWith('/get-structured-content'));
    await api.setEnabled({ sourceId: id, stationId: station.id, enabled: false });
    const before = server.log.join('');
    const { runId } = await api.runPipe({ id: pipeId });
    const run = await api.getRun({ runId });
    assert.equal(run.status, 'held');
    assert.match(String(run.reason), /is switched off/);
    await new Promise((r) => setTimeout(r, 100));
    const after = server.log.join('').slice(before.length);
    assert.equal(/tools\/call|get-structured-content/.test(after), false);
  } finally {
    store.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M5 killed server holds did not answer', { timeout: 30000 }, async () => {
  const server = await startEverything();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    const preview = await api.previewMcp({ name: 'everything', url: server.url, token: '' });
    const id = await api.approveSource({ previewId: preview.previewId });
    server.close();
    await new Promise((r) => setTimeout(r, 200));
    const station = (await api.listSources()).find((s) => s.id === id).stations.find((s) => (s.key || '').endsWith('/get-sum'));
    const tried = await api.tryStation({ stationId: station.id, inputs: { a: { value: 2 }, b: { value: 3 } } });
    assert.equal(tried.status, 'held');
    assert.match(String(tried.reason), /did not answer/);
  } finally {
    store.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M6 http example.com is refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    await assert.rejects(() => api.previewMcp({ name: 'remote', url: 'http://example.com', token: '' }), /https:\/\//);
  } finally {
    store.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M7 a redirecting address is refused and the token is not sent on', { timeout: 15000 }, async () => {
  let saw = false;
  const dest = http.createServer((req, res) => { if (req.headers.authorization) saw = true; res.end('no'); });
  await new Promise((ok) => dest.listen(0, '127.0.0.1', ok));
  const redirect = http.createServer((req, res) => {
    res.writeHead(302, { location: 'http://127.0.0.1:' + dest.address().port + '/mcp' });
    res.end();
  });
  await new Promise((ok) => redirect.listen(0, '127.0.0.1', ok));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    await assert.rejects(() => api.previewMcp({
      name: 'redir', url: 'http://127.0.0.1:' + redirect.address().port + '/mcp', token: 'SECRET-TOKEN-XYZ',
    }));
    assert.equal(saw, false);
  } finally {
    store.close(); redirect.close(); dest.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M8 the token appears in no command result, node or object file', { timeout: 30000 }, async () => {
  const server = await startEverything();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  const token = 'SECRET-TOKEN-XYZ';
  try {
    const preview = await api.previewMcp({ name: 'everything', url: server.url, token });
    assert.equal(JSON.stringify(preview).includes(token), false);
    const id = await api.approveSource({ previewId: preview.previewId });
    const listed = await api.listSources();
    assert.equal(JSON.stringify(listed).includes(token), false);
    const station = listed.find((s) => s.id === id).stations.find((s) => (s.key || '').endsWith('/get-sum'));
    await api.tryStation({ stationId: station.id, inputs: { a: { value: 1 }, b: { value: 2 } } });
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const file of walk(dir)) {
      assert.equal(fs.readFileSync(file).includes(Buffer.from(token)), false, file);
    }
  } finally {
    store.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M9 a changed stored station revision switches the station off', { timeout: 30000 }, async () => {
  const server = await startEverything();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-mcp-'));
  const { store, api } = make(dir);
  try {
    const preview = await api.previewMcp({ name: 'everything', url: server.url, token: '' });
    const id = await api.approveSource({ previewId: preview.previewId });
    const station = (await api.listSources()).find((s) => s.id === id).stations.find((s) => (s.key || '').endsWith('/get-sum'));
    const row = store.getStation(station.id);
    const manifest = JSON.parse(row.manifest);
    manifest.revision = '0'.repeat(64);
    store.setStationManifest(station.id, JSON.stringify(manifest));
    const tried = await api.tryStation({ stationId: station.id, inputs: { a: { value: 1 }, b: { value: 1 } } });
    assert.notEqual(tried.status, 'settled');
    const after = store.getStation(station.id);
    assert.equal(after.enabled, 0);
  } finally {
    store.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
