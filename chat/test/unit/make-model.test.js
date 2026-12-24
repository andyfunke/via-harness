const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { callModel, repeating } = require('../../src/main/make/model');

function stub(script) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      requests.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (o) => { if (res.destroyed) throw new Error('gone'); return res.write(`data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`); };
      const delta = (t) => send({ choices: [{ index: 0, delta: { content: t }, finish_reason: null }] });
      const finish = (reason = 'stop') => send({ choices: [{ index: 0, delta: {}, finish_reason: reason }] });
      const usage = (i, o) => send({ choices: [], usage: { prompt_tokens: i, completion_tokens: o } });
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      try { await script({ delta, finish, usage, wait, send, res }); } catch { /* client left */ }
      if (!res.destroyed) { send('[DONE]'); res.end(); }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    conn: { provider: 'local', model: 'm', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, key: '' },
    requests, close: () => { server.closeAllConnections(); server.close(); },
  })));
}

test('a normal call returns text, usage and speed', async () => {
  const s = await stub(async ({ delta, finish, usage, wait }) => { delta('hel'); await wait(30); delta('lo'); finish(); usage(10, 4); });
  const r = await callModel({ conn: s.conn, system: 'sys', user: 'hi', maxTokens: 300 });
  s.close();
  assert.equal(r.text, 'hello');
  assert.deepEqual(r.usage, { input: 10, output: 4, reasoning: null });
  assert.equal(r.stop, null);
  assert.ok(r.ms >= 30 && r.firstMs !== null);
  assert.equal(s.requests[0].max_tokens, 300);
});

test('a schema goes to the server as response_format', async () => {
  const s = await stub(async ({ delta, finish, usage }) => { delta('{"a":1}'); finish(); usage(1, 1); });
  await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50, schema: { type: 'object' } });
  s.close();
  assert.equal(s.requests[0].response_format.type, 'json_schema');
  assert.deepEqual(s.requests[0].response_format.json_schema.schema, { type: 'object' });
});

test('no usage from the server stays null, never a guess', async () => {
  const s = await stub(async ({ delta, finish }) => { delta('ok'); finish(); });
  const r = await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50 });
  s.close();
  assert.equal(r.usage, null);
});

test('a reply cut at the token limit is flagged', async () => {
  const s = await stub(async ({ delta, finish, usage }) => { delta('partial'); finish('length'); usage(5, 50); });
  const r = await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50 });
  s.close();
  assert.equal(r.cut, true);
});

test('silence longer than the stall limit stops the call', async () => {
  const s = await stub(async ({ delta, wait }) => { delta('a'); await wait(5000); });
  const r = await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50, stallMs: 300 });
  s.close();
  assert.equal(r.stop, 'stall');
});

test('the wall limit stops a call that keeps talking', async () => {
  const s = await stub(async ({ delta, wait }) => { for (;;) { delta('x '); await wait(50); } });
  const r = await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50, wallMs: 400, stallMs: 5000 });
  s.close();
  assert.equal(r.stop, 'wall');
});

test('a reply that loops is stopped', async () => {
  const s = await stub(async ({ delta, wait }) => { for (;;) { delta('the same line again and again and again '.repeat(8)); await wait(5); } });
  const r = await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 4000, wallMs: 8000, stallMs: 5000 });
  s.close();
  assert.equal(r.stop, 'repeat');
});

test('the caller can stop it', async () => {
  const s = await stub(async ({ delta, wait }) => { for (;;) { delta('y '); await wait(50); } });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 200);
  const r = await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50, signal: ac.signal, stallMs: 5000 });
  s.close();
  assert.equal(r.stop, 'user');
});

test('an abort that carries the reason engine is labelled engine, not user', async () => {
  const s = await stub(async ({ delta, wait }) => { for (;;) { delta('y '); await wait(50); } });
  const ac = new AbortController();
  setTimeout(() => ac.abort('engine'), 200);
  const r = await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50, signal: ac.signal, stallMs: 5000 });
  s.close();
  assert.equal(r.stop, 'engine');
});

test('an unreachable server is an error result, not a throw', async () => {
  const r = await callModel({ conn: { provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:1/v1' }, system: '', user: 'x', maxTokens: 10 });
  assert.match(r.error, /Could not reach/);
});

test('repeating(): varied text is fine, a looped tail is caught', () => {
  assert.equal(repeating('abcdefghij'.repeat(5) + 'xyz'), false);
  const varied = Array.from({ length: 80 }, (_, i) => 'line ' + i * 7919 + ' ok').join('\n');
  assert.equal(repeating(varied), false);
  assert.equal(repeating('some different intro. ' + 'loop loop loop loop. '.repeat(40)), true);
});

test('repeating(): test boilerplate that recurs is not a loop, a block written three times in a row is', () => {
  const method = (i) => `    def test_${i}(self):\n        result = top_words(text, 10)\n        self.assertEqual(result, expected)\n\n`;
  const file = 'class T(unittest.TestCase):\n' + Array.from({ length: 4 }, (_, i) => method(i)).join('') + '    def test';
  assert.equal(repeating(file), false);
  assert.equal(repeating('head\n' + 'self.assertEqual(result, expected)\n'.repeat(3)), true);
});

test('progress is reported as text arrives', async () => {
  const s = await stub(async ({ delta, finish, usage }) => { delta('ab'); delta('cde'); finish(); usage(1, 1); });
  const seen = [];
  await callModel({ conn: s.conn, system: '', user: 'x', maxTokens: 50, onProgress: (n) => seen.push(n) });
  s.close();
  assert.deepEqual(seen, [2, 5]);
});

test('timestamps cover first to last token and a telemetry record matches the known counts', async () => {
  const { makeRecord } = require('../../src/main/make/telemetry');
  const s = await stub(async ({ delta, finish, usage, wait }) => { await wait(120); delta('a'); await wait(300); delta('b'); finish(); usage(21, 33); });
  const r = await callModel({ conn: s.conn, system: 's', user: 'u', maxTokens: 50 });
  s.close();
  const rec = makeRecord({ call: 1, step: 'x', attempt: 1, model: 'm', endpoint: s.conn.baseUrl, startMs: r.startAt, firstMs: r.firstAt, lastMs: r.lastAt, endMs: r.endAt, usage: r.usage, ended: 'finished' });
  assert.equal(rec.input_tokens, 21);
  assert.equal(rec.output_tokens, 33);
  assert.equal(rec.total_tokens, 54);
  assert.ok(rec.first_token_ms >= 110 && rec.first_token_ms < 220, String(rec.first_token_ms));
  assert.ok(rec.duration_ms >= 410, String(rec.duration_ms));
  const span = r.lastAt - r.firstAt;
  assert.ok(span >= 290 && span < 380, String(span));
});

test('an endpoint that gives no usage shows not reported', async () => {
  const { makeRecord } = require('../../src/main/make/telemetry');
  const s = await stub(async ({ delta, finish }) => { delta('hi'); finish(); });
  const r = await callModel({ conn: s.conn, system: 's', user: 'u', maxTokens: 50 });
  s.close();
  const rec = makeRecord({ call: 1, step: 'x', attempt: 1, model: 'm', endpoint: 'e', startMs: r.startAt, firstMs: r.firstAt, lastMs: r.lastAt, endMs: r.endAt, usage: r.usage, ended: 'finished' });
  assert.equal(rec.total_tokens, 'not reported');
  assert.equal(rec.tokens_per_second, 'not reported');
});
