const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../../src/main/store');
const { describe } = require('../../src/core/describe');
const endpoints = require('../../src/core/endpoints');
const telemetry = require('../../src/core/telemetry');

test('B1 describe output validates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-desc-'));
  const store = openStore(dir);
  try {
    const out = await describe({ store, dataDir: dir });
    assert.equal(out.schema, 'via.describe/v1');
    assert.equal(typeof out.read_me, 'string');
    assert.ok(Array.isArray(out.endpoints));
    assert.ok(Array.isArray(out.parts));
    assert.ok(Array.isArray(out.unconnected));
    assert.ok(Array.isArray(out.possibilities));
    assert.ok(out.records && out.records.telemetry);
    assert.ok(out.database && out.database.tables);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B2 every name in uses is an endpoint', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-desc-'));
  const store = openStore(dir);
  try {
    const out = await describe({ store, dataDir: dir });
    const names = new Set(endpoints.ENDPOINTS.map((e) => e.name));
    for (const item of out.possibilities) {
      for (const name of item.uses) assert.ok(names.has(name), name);
    }
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B3 an endpoint added to the array appears in the output', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-desc-'));
  const store = openStore(dir);
  const extra = { name: 'test.extra', what: 'extra', input: { type: 'object', additionalProperties: false, properties: {} }, output: { type: 'object', additionalProperties: false, properties: {} }, owner_only: false, run: async () => ({}), example: () => ({}) };
  endpoints.ENDPOINTS.push(extra);
  try {
    const out = await describe({ store, dataDir: dir });
    assert.ok(out.endpoints.some((e) => e.name === 'test.extra'));
  } finally {
    endpoints.ENDPOINTS.pop();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B4 docs/describe.json equals the generator output', () => {
  const generated = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'describe.json'), 'utf8'));
  const { execFileSync } = require('child_process');
  const fresh = execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'describe.js')], { encoding: 'utf8' });
  assert.deepEqual(generated, JSON.parse(fresh));
});

test('B5 every telemetry point has a capture call and every capture names a point', () => {
  const src = path.join(__dirname, '..', '..', 'src');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const text = walk(src).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  for (const point of Object.keys(telemetry.POINTS)) {
    assert.ok(text.includes("capture('" + point + "'") || text.includes('capture("' + point + '"'), point);
  }
  for (const match of text.matchAll(/capture\(['"]([^'"]+)['"]/g)) {
    assert.ok(Object.hasOwn(telemetry.POINTS, match[1]), match[1]);
  }
});
