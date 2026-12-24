const test = require('node:test');
const assert = require('node:assert/strict');
const { mint, revision } = require('../../src/core/keys');

test('K1 key and revision test vectors', () => {
  assert.equal(mint('demo', 'obligation', 'export/expired').key, 'demo:a3496f998d659bf8fd3e');
  assert.equal(revision({ b: 1, a: 'é\u2028\u007f' }), '605e7598d31df76340b3b9e1306d0f31af0b20f0ca00b26d59dae023589da284');
});
test('K2 the registry matches the code', () => {
  assert.deepEqual(require('../../scripts/keys').current(), require('../../src/core/registry.json'));
});
test('K3 every key names one part', () => {
  const keys = require('../../src/core/registry.json').entries.map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length);
});
