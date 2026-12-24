const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startEngine, engineCommand } = require('../../src/main/make/line');

const fake = (mode) => ({ file: process.execPath, args: [path.join(__dirname, '../fixtures/fake-dispatch.js'), mode] });

test('tools question and frame are answered with the same id, noise is counted and ignored', async () => {
  const seen = [];
  const eng = startEngine({ ...fake('normal'), handler: async (m) => {
    seen.push(m.kind + ':' + m.code);
    return m.kind === 'tools' ? { tools: [] } : { reply: { value: 'v' }, records: { r1: { a: 1 } } };
  } });
  const r = await eng.finished;
  assert.deepEqual(seen, ['tools:horus.x', 'frame:horus.y']);
  assert.equal(r.ignored, 1);
  assert.deepEqual(r.result.admissions.map((m) => m.id), [1, 2]);
  assert.deepEqual(r.result.admissions[1], { id: 2, reply: { value: 'v' }, records: { r1: { a: 1 } } });
  assert.deepEqual(r.result.admissions[0], { id: 1, tools: [] });
});

test('a second request while one is running is answered busy and never started', async () => {
  let started = 0;
  const eng = startEngine({ ...fake('concurrent'), handler: async (m) => {
    if (m.kind === 'tools') return { tools: [] };
    started += 1;
    await new Promise((r) => setTimeout(r, 300));
    return { reply: { ok: true } };
  } });
  const r = await eng.finished;
  assert.equal(started, 1);
  assert.deepEqual(r.result.admissions.find((m) => m.id === 3), { id: 3, busy: true });
});

test('activity and a limit answer are sent as the protocol says', async () => {
  const eng = startEngine({ ...fake('normal'), handler: async (m) => {
    if (m.kind === 'tools') return { tools: [] };
    m.activity('token');
    return { limit: { retry_after: 5, sent: false } };
  } });
  const r = await eng.finished;
  const lines = r.result.admissions;
  assert.deepEqual(lines.find((x) => x.activity), { id: 2, activity: 'token' });
  assert.deepEqual(lines.find((x) => x.limit), { id: 2, limit: { retry_after: 5, sent: false } });
});

test('Stop ends the engine and aborts the open request', async () => {
  let aborted = false;
  const eng = startEngine({ ...fake('silent'), handler: async (m) => {
    if (m.kind === 'tools') return { tools: [] };
    m.signal.addEventListener('abort', () => { aborted = true; });
    await new Promise((r) => setTimeout(r, 5000));
    return { reply: {} };
  } });
  setTimeout(() => eng.stop(), 300);
  const r = await eng.finished;
  assert.equal(r.stopped, true);
  assert.equal(aborted, true);
});

test('a handler that throws ends the run and names the position', async () => {
  const eng = startEngine({ ...fake('normal'), handler: async (m) => { if (m.kind === 'tools') return { tools: [] }; throw new Error('nothing fills horus.y'); } });
  const r = await eng.finished;
  assert.match(r.error, /horus\.y/);
  assert.equal(r.stopped, true);
});

test('the engine command is exact', () => {
  const c = engineCommand({ python: 'python3', dispatch: '/c/dispatch.py', pkg: '/p', manifest: '/m.json', session: '/s', capacity: 1, stallSeconds: 60, toolDeadline: 600 });
  assert.deepEqual(c, ['python3', '-B', '/c/dispatch.py', '/p', '/m.json', '/s', '--capacity', '1', '--stall-seconds', '60', '--tool-deadline', '600']);
});
