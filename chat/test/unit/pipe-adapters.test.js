const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openObjects } = require('../../src/core/pipe/objects');
const adapters = require('../../src/core/pipe/adapters');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-pipe-'));

function store() {
  const dir = tmp();
  return { dir, objects: openObjects(dir) };
}

function fileOf(objects, name, text) {
  const sha256 = objects.putBytes(Buffer.from(text, 'utf8'));
  return { type: 'file:' + path.extname(name).slice(1) || 'any', value: { name, sha256, size: Buffer.byteLength(text) } };
}

test('A1 each of A01..A12 on a sample gives the stated result', () => {
  const { objects } = store();
  const txt = fileOf(objects, 'a.txt', 'hello');
  txt.type = 'file:txt';
  const jsonFile = fileOf(objects, 'a.json', '{"n":1}');
  jsonFile.type = 'file:json';

  const a01 = adapters.apply('A01', { type: 'number', value: 3 }, objects);
  assert.deepEqual(a01, { type: 'text', value: '3' });

  const a02 = adapters.apply('A02', { type: 'json', value: { a: 1 } }, objects);
  assert.deepEqual(a02, { type: 'text', value: '{\n  "a": 1\n}' });

  const a03 = adapters.apply('A03', { type: 'text', value: '{"a":1}' }, objects);
  assert.deepEqual(a03, { type: 'json', value: { a: 1 } });

  const a04 = adapters.apply('A04', { type: 'text', value: '-2.5' }, objects);
  assert.deepEqual(a04, { type: 'number', value: -2.5 });

  const a05 = adapters.apply('A05', txt, objects);
  assert.deepEqual(a05, { type: 'text', value: 'hello' });

  const a06 = adapters.apply('A06', jsonFile, objects);
  assert.deepEqual(a06, { type: 'json', value: { n: 1 } });

  const a07 = adapters.apply('A07', { type: 'text', value: 'hi' }, objects);
  assert.equal(a07.type, 'file:txt');
  assert.equal(objects.getBytes(a07.value.sha256).toString('utf8'), 'hi');

  const a08 = adapters.apply('A08', { type: 'json', value: { a: 1 } }, objects);
  assert.equal(a08.type, 'file:json');
  assert.equal(objects.getBytes(a08.value.sha256).toString('utf8'), '{\n  "a": 1\n}');

  const table = { type: 'table', value: { columns: ['a', 'b'], rows: [['x,y', 'z"q'], ['p\nq', 'r']] } };
  const a09 = adapters.apply('A09', table, objects);
  assert.equal(a09.type, 'text');
  assert.equal(a09.value, 'a,b\n"x,y","z""q"\n"p\nq",r');

  const a10 = adapters.apply('A10', { type: 'table', value: { columns: ['n'], rows: [['1'], ['2']] } }, objects);
  assert.deepEqual(a10, { type: 'json', value: [{ n: '1' }, { n: '2' }] });

  const a11 = adapters.apply('A11', { type: 'json', value: [{ n: 1, m: 2 }, { n: 3, m: 4 }] }, objects);
  assert.deepEqual(a11, { type: 'table', value: { columns: ['n', 'm'], rows: [[1, 2], [3, 4]] } });

  const a12 = adapters.apply('A12', { type: 'text', value: 'one' }, objects);
  assert.deepEqual(a12, { type: 'list<text>', value: [{ type: 'text', value: 'one' }] });
});

test('A2 text to file:pdf refuses no adapter from text to file:pdf', () => {
  const found = adapters.find('text', 'file:pdf');
  assert.equal(found.refuse, 'no adapter from text to file:pdf');
});

test('A3 file:png to number is refused', () => {
  const found = adapters.find('file:png', 'number');
  assert.equal(found.refuse, 'no adapter from file:png to number');
});

test('A4 table to list<text> is refused (two hops)', () => {
  const found = adapters.find('table', 'list<text>');
  assert.equal(found.refuse, 'no adapter from table to list<text>');
});

test('A5 changed object file throws content changed under', () => {
  const { dir, objects } = store();
  const ref = objects.put('value', 'sample', { type: 'text', value: 'ok' });
  const sha = ref.split('@')[1];
  fs.writeFileSync(path.join(dir, 'objects', sha), '{"type":"text","value":"tampered"}');
  assert.throws(() => objects.get(ref), (err) => String(err.message).includes('content changed under ' + ref));
});
