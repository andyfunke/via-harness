const test = require('node:test');
const assert = require('node:assert/strict');
const { sseData } = require('../../src/main/providers');

// U1
test('U1 sseData joins chunks split across lines and yields each data value', { timeout: 20000 }, async () => {
  const chunks = [Buffer.from('data: {"a"'), Buffer.from(':1}\n\ndata: [DO'), Buffer.from('NE]\n')];
  async function* body() {
    for (const chunk of chunks) yield chunk;
  }
  const out = [];
  for await (const value of sseData(body())) out.push(value);
  assert.deepEqual(out, ['{"a":1}', '[DONE]']);
});
