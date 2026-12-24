const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { checkTestsFit, stubSource, parseUnittest, judgeBornRed, mutate, MUTATION_KINDS } = require('../../src/main/make/gates');

const fx = (n) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'wordfreq', n), 'utf8');
const RULES = ['R1', 'R2', 'R3', 'R4', 'R5'];

test('good tests fit the spec', () => assert.equal(checkTestsFit(fx('good_tests.py'), RULES), null));

test('bad tests are refused with a reason', () => {
  const t = fx('good_tests.py');
  assert.match(checkTestsFit(t.replace(/test_r3_\w+/g, 'test_other'), RULES), /R3/);
  assert.match(checkTestsFit(t.replace(/self\.assertEqual\(/g, 'print('), RULES), /assert/);
  assert.match(checkTestsFit(t + '\n    @unittest.skip("x")\n    def test_r1_skipped(self):\n        self.assertTrue(True)\n', RULES), /skip/);
  assert.match(checkTestsFit(t + '\n    def test_r1_empty(self):\n        pass\n', RULES), /assert|pass/);
  assert.match(checkTestsFit(t + '\n    def test_r1_true(self):\n        self.assertTrue(True)\n', RULES), /always passes/);
  assert.match(checkTestsFit(t + '\nfrom unittest import mock\n', RULES), /mock/);
  assert.match(checkTestsFit(t + '\n# placeholder\n', RULES), /placeholder/);
  assert.match(checkTestsFit(t.replace('from wordfreq import top_words', ''), RULES), /import/);
});

test('stub returns None', () => {
  const s = stubSource('top_words', ['text', 'n=10']);
  assert.match(s, /def top_words\(text, n=10\):\n    return None/);
});

const OUT_RED = `test_r1_a (test_wf.T.test_r1_a) ... FAIL
test_r2_b (test_wf.T.test_r2_b) ... ERROR
======================================================================
FAIL: test_r1_a (test_wf.T.test_r1_a)
Traceback (most recent call last):
AssertionError: None != [('a', 1)]
======================================================================
ERROR: test_r2_b (test_wf.T.test_r2_b)
Traceback (most recent call last):
TypeError: 'NoneType' object is not iterable
----------------------------------------------------------------------
Ran 2 tests in 0.001s

FAILED (failures=1, errors=1)
`;
test('parseUnittest counts', () => {
  const r = parseUnittest(OUT_RED);
  assert.deepEqual([r.ran, r.failed, r.errors, r.skipped, r.passed], [2, 1, 1, 0, 0]);
  assert.deepEqual(parseUnittest('Ran 3 tests in 0.1s\n\nOK\n').passed, 3);
  assert.equal(parseUnittest("Ran 3 tests in 0.1s\n\nOK (skipped=2)\n").skipped, 2);
});

test('born red: all fail by assertion or type error is accepted', () => {
  assert.equal(judgeBornRed(parseUnittest(OUT_RED), OUT_RED, 2), null);
});
test('born red refusals', () => {
  const ok = 'Ran 5 tests in 0s\n\nOK\n';
  assert.match(judgeBornRed(parseUnittest(ok), ok, 5), /pass/);
  const imp = 'ERROR: test_r1_a\nTraceback\nModuleNotFoundError: No module named wordfreq\nRan 5 tests in 0s\n\nFAILED (errors=5)\n';
  assert.match(judgeBornRed(parseUnittest(imp), imp, 5), /do not import/);
  assert.match(judgeBornRed(parseUnittest(OUT_RED), OUT_RED, 6), /fewer tests/);
});

test('mutate: at most 30, in order of position, each differs, kinds are known', () => {
  const src = fx('wordfreq.py');
  const ms = mutate(src);
  assert.ok(ms.length >= 3 && ms.length <= 30, String(ms.length));
  for (const m of ms) { assert.notEqual(m.text, src); assert.ok(MUTATION_KINDS.includes(m.kind)); }
  const pos = ms.map((m) => m.at);
  assert.deepEqual(pos, [...pos].sort((a, b) => a - b));
  const kinds = new Set(ms.map((m) => m.kind));
  assert.ok(kinds.size >= 5, [...kinds].join());
});
