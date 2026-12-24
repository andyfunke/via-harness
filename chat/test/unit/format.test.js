const test = require('node:test');
const assert = require('node:assert/strict');
const format = require('../../src/ui/format');

const base = {
  role: 'assistant',
  created_ms: 1798020422204,
  ttft_ms: 400,
  input_tokens: 12,
  output_tokens: 40,
  reasoning_tokens: null,
  gen_ms: 2000,
};

// U5
test('U5 meta line, total line and timestamp text', { timeout: 20000 }, () => {
  const line = format.metaLine(base);
  assert.ok(line.endsWith('· first token 400 ms · 20.0 t/s · in 12 out 40'), line);

  const noOutput = format.metaLine({ ...base, output_tokens: null });
  assert.ok(noOutput.endsWith('· — t/s · in 12 out —'), noOutput);

  const tooFast = format.metaLine({ ...base, gen_ms: 199 });
  assert.ok(tooFast.includes('· — t/s ·'), tooFast);
  assert.ok(tooFast.endsWith('in 12 out 40'), tooFast);

  assert.equal(format.totalLine({ tokens: 52, uncounted: 1 }), 'Total tokens: 52 (+1 uncounted)');

  assert.match(format.formatStamp(1798020422204), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.204 [+-]\d\d:\d\d$/);
});
