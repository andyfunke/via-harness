const test = require('node:test');
const assert = require('node:assert/strict');

test('S0 the core has not gained or lost anything', () => {
  assert.deepStrictEqual(require('../../scripts/surface').current(), require('../../src/core/surface.json'));
});
