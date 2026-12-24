const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');

const greetDir = path.join(__dirname, '..', 'fixtures', 'skills', 'greet');
const fakeKeys = () => ({
  seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
  open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
});

function make(dir, extra = {}) {
  const store = extra.store || openStore(dir);
  const calls = [];
  const api = createApi({
    store, keys: fakeKeys(), dialog: extra.dialog || { showOpenDialog: async () => ({ canceled: false, filePaths: [greetDir] }) },
    clipboard: {}, emit: () => {},
    call: extra.call || (async (req) => { calls.push(req); return { text: '{"text":"ok"}' }; }),
  });
  return { store, api, calls, dir };
}

async function addGreet(api) {
  const preview = await api.pickSkill({});
  return api.approveSource({ previewId: preview.previewId });
}

test('T1 switched-off skill: checkPipe says is switched off and call is never invoked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tog-'));
  const { store, api, calls } = make(dir);
  try {
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    const id = await addGreet(api);
    const listed = await api.listSources();
    const source = listed.find((s) => s.id === id);
    await api.setEnabled({ sourceId: id, enabled: false });
    const pipe = { name: 'g', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] };
    const checked = await api.checkPipe({ pipe });
    assert.equal(checked.ok, false);
    assert.ok(checked.problems.some((p) => p.includes('is switched off')));
    const saved = await api.savePipe({ pipe }).catch((e) => e);
    if (!(saved instanceof Error)) {
      await api.runPipe({ id: saved });
    }
    assert.equal(calls.length, 0);
    assert.ok(source);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T2 pipe saved first, station switched off after, runPipe held, nothing run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tog-'));
  const { store, api, calls } = make(dir);
  try {
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    await addGreet(api);
    const pipeId = await api.savePipe({
      pipe: { name: 'g', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
    });
    const listed = await api.listSources();
    const station = listed[0].stations.find((s) => s.key === 'greet/do' || s.name === 'greet/do');
    await api.setEnabled({ sourceId: listed[0].id, stationId: station.id, enabled: false });
    const runId = await api.runPipe({ id: pipeId });
    const run = await api.getRun({ runId: runId.runId || runId });
    assert.equal(run.status, 'held');
    assert.match(String(run.reason), /is switched off/);
    assert.equal(calls.length, 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T3 toggle state survives closing and reopening the store', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tog-'));
  let store = openStore(dir);
  try {
    let api = createApi({
      store, keys: fakeKeys(), dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [greetDir] }) },
      clipboard: {}, emit: () => {}, call: async () => ({ text: '{"text":"ok"}' }),
    });
    const id = await addGreet(api);
    await api.setEnabled({ sourceId: id, enabled: false });
    store.close();
    store = openStore(dir);
    api = createApi({
      store, keys: fakeKeys(), dialog: {}, clipboard: {}, emit: () => {},
      call: async () => ({ text: '{"text":"ok"}' }),
    });
    const listed = await api.listSources();
    assert.equal(listed.find((s) => s.id === id).enabled, false);
  } finally {
    try { store.close(); } catch { /* closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('G6 a tried unconfirmed port becomes proven and a saved pipe accepts it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-tog-'));
  const skillDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sk-')), 'bare');
  fs.mkdirSync(path.join(skillDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: bare\ndescription: Bare argv.\n---\nRun it.\n');
  fs.writeFileSync(path.join(skillDir, 'scripts', 'echo.py'), 'import sys\nprint(sys.argv[1])\n');
  const { store, api } = make(dir, {
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [skillDir] }) },
  });
  const prev = process.env.VIA_BOX;
  process.env.VIA_BOX = 'none';
  try {
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    await addGreet(api);
    const listed = await api.listSources();
    const station = listed[0].stations.find((s) => s.actor === 'script');
    const port = station.ports.find((p) => p.name === 'arg1');
    assert.equal(port.origin, 'unconfirmed');
    const tried = await api.tryStation({ stationId: station.id, inputs: { arg1: { value: 'hi' } } });
    assert.equal(tried.status, 'settled');
    const after = (await api.listSources())[0].stations.find((s) => s.id === station.id);
    assert.equal(after.ports.find((p) => p.name === 'arg1').origin, 'proven');
    const pipeId = await api.savePipe({
      pipe: { name: 'ok', steps: [{ id: 's1', station: station.key || station.name, inputs: { arg1: { value: 'hi' } } }] },
    });
    assert.ok(pipeId);
  } finally {
    if (prev === undefined) delete process.env.VIA_BOX; else process.env.VIA_BOX = prev;
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
