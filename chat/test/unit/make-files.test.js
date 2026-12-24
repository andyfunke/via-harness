const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseReply, writeInside, toWsl } = require('../../src/main/make/files');

const block = (p, body) => `=== FILE ${p} ===\n${body}\n=== END ===`;
const allowed = [/^tests\/test_[a-z_]+\.py$/, /^src\/[a-z_]+\.py$/];

test('one file block is parsed', () => {
  const r = parseReply(block('src/wf.py', 'x = 1'), { allowedPaths: allowed });
  assert.equal(r.ok, true);
  assert.deepEqual(r.files, [{ path: 'src/wf.py', text: 'x = 1\n' }]);
});

test('two files and notes outside the blocks', () => {
  const text = 'Here you go.\n' + block('src/a.py', 'a') + '\nand\n' + block('tests/test_a.py', 'b') + '\nbye';
  const r = parseReply(text, { allowedPaths: allowed });
  assert.equal(r.ok, true);
  assert.equal(r.files.length, 2);
  assert.match(r.notes, /Here you go/);
  assert.match(r.notes, /bye/);
});

test('a missing END is a cut reply', () => {
  const r = parseReply('=== FILE src/a.py ===\nx = 1\n', { allowedPaths: allowed });
  assert.deepEqual([r.ok, r.reason], [false, 'cut']);
});

test('refusals have distinct reasons', () => {
  const bad = (p) => parseReply(block(p, 'x'), { allowedPaths: allowed });
  assert.match(bad('../x.py').reason, /path/);
  assert.match(bad('/etc/x.py').reason, /path/);
  assert.match(bad('C:\\x.py').reason, /path/);
  assert.match(bad('src/../../x.py').reason, /path/);
  assert.match(bad('src/other.txt').reason, /not an allowed path/);
  const many = Array.from({ length: 7 }, (_, i) => block(`src/f${'abcdefg'[i]}.py`, 'x')).join('\n');
  assert.match(parseReply(many, { allowedPaths: allowed }).reason, /more than 6/);
  assert.match(parseReply(block('src/a.py', 'x'.repeat(25 * 1024)), { allowedPaths: allowed }).reason, /over 24 KB/);
  assert.match(parseReply('no blocks here', { allowedPaths: allowed }).reason, /no file block/);
});

test('a choice block', () => {
  const r = parseReply('=== CHOICE ===\nPASS\n=== END ===', { kind: 'choice' });
  assert.deepEqual([r.ok, r.choice], [true, 'PASS']);
  assert.equal(parseReply('=== CHOICE ===\n\n=== END ===', { kind: 'choice' }).ok, false);
});

test('writeInside stays inside the folder', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'via-wi-'));
  writeInside(root, 'src/a.py', 'ok');
  assert.equal(fs.readFileSync(path.join(root, 'src', 'a.py'), 'utf8'), 'ok');
  for (const bad of ['../x', '/abs/x', 'C:\\x', 'src/../../x', 'CON', 'src/NUL.py', 'a/aux.txt']) {
    assert.throws(() => writeInside(root, bad, 'x'), /refused/, bad);
  }
});

test('writeInside refuses a symlinked parent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'via-wi-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'via-out-'));
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction'); // a junction needs no privilege on Windows
  assert.throws(() => writeInside(root, 'link/x.py', 'x'), /refused/);
  assert.equal(fs.readdirSync(outside).length, 0);
});

test('toWsl', () => {
  assert.equal(toWsl('C:\\Users\\a b\\x'), '/mnt/c/Users/a b/x');
  assert.equal(toWsl('d:/x/y'), '/mnt/d/x/y');
  assert.throws(() => toWsl('\\\\server\\share\\x'), /not a drive path/);
});

test('a reply that ends without the END line is read to its end when the call itself was not cut', () => {
  const text = '=== FILE tests/test_a.py ===\nimport unittest\nx = 1\n';
  assert.deepEqual(parseReply(text, { openEnd: true }), { ok: true, files: [{ path: 'tests/test_a.py', text: 'import unittest\nx = 1\n' }], notes: '' });
  assert.equal(parseReply(text).reason, 'cut');
});

test('a closing code fence left by the model is dropped from the file', () => {
  const text = '=== FILE a.py ===\n```python\nx = 1\n```\n';
  assert.equal(parseReply(text, { openEnd: true }).files[0].text, 'x = 1\n');
});
