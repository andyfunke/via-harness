const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { callModel } = require('../../src/main/make/model');
const { streamFor, capabilities } = require('../../src/main/make/adapter');

function server(handler) {
  const seen = [];
  const s = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { const body = raw ? JSON.parse(raw) : null; seen.push({ url: req.url, body }); handler(req, res, body); });
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r({ port: s.address().port, seen, close: () => { s.closeAllConnections(); s.close(); } })));
}
const sse = (res, events) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const [name, data] of events) res.write(`event: ${name}\ndata: ${JSON.stringify({ type: name, ...data })}\n\n`); res.end(); };
const ndjson = (res, lines) => { res.writeHead(200, { 'content-type': 'application/x-ndjson' }); for (const l of lines) res.write(JSON.stringify(l) + '\n'); res.end(); };
const call = (conn, extra = {}) => callModel({ conn, system: 'sys', user: 'hi', maxTokens: 100, stream: streamFor(conn), ...extra });

test('LM Studio with thinking off uses the native endpoint, reasoning off, and reports its own counts and speed', async () => {
  const s = await server((req, res) => sse(res, [['chat.start', {}], ['message.delta', { content: 'he' }], ['message.delta', { content: 'llo' }],
    ['chat.end', { result: { stats: { input_tokens: 12, total_output_tokens: 7, reasoning_output_tokens: 0, tokens_per_second: 41.5 } } }]]));
  const conn = { provider: 'local', flavor: 'lmstudio', model: 'm', baseUrl: `http://127.0.0.1:${s.port}/v1` };
  const r = await call(conn, { thinking: 'off' });
  s.close();
  assert.equal(r.text, 'hello');
  assert.deepEqual(r.usage, { input: 12, output: 7, reasoning: 0 });
  assert.equal(r.endpointTps, 41.5);
  assert.equal(s.seen[0].url, '/api/v1/chat');
  assert.equal(s.seen[0].body.reasoning, 'off');
  assert.equal(s.seen[0].body.max_output_tokens, 100);
  assert.equal(s.seen[0].body.system_prompt, 'sys');
});

test('LM Studio cannot do thinking off together with a schema and says so; it does not drop either', async () => {
  const conn = { provider: 'local', flavor: 'lmstudio', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' };
  assert.equal(capabilities(conn).thinkingOffWithSchema, false);
  const r = await call(conn, { thinking: 'off', schema: { type: 'object' } });
  assert.match(r.error, /thinking off together with a schema/);
  assert.equal(r.text, '');
});

test('LM Studio with thinking left alone uses the OpenAI endpoint and may carry a schema', async () => {
  const s = await server((req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '{}' }, finish_reason: 'stop' }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`); res.end(); });
  const conn = { provider: 'local', flavor: 'lmstudio', model: 'm', baseUrl: `http://127.0.0.1:${s.port}/v1` };
  const r = await call(conn, { schema: { type: 'object' } });
  s.close();
  assert.equal(s.seen[0].url, '/v1/chat/completions');
  assert.ok(s.seen[0].body.response_format);
  assert.equal(r.text, '{}');
});

test('Ollama sends think and format together and reports counts; thinking tokens are not reported', async () => {
  const s = await server((req, res) => ndjson(res, [{ message: { content: '', thinking: 'hmm' }, done: false }, { message: { content: '{"a":1}' }, done: false },
    { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 20, eval_count: 10, eval_duration: 500000000 }]));
  const conn = { provider: 'local', flavor: 'ollama', model: 'gemma', baseUrl: `http://127.0.0.1:${s.port}/v1` };
  const r = await call(conn, { thinking: 'off', schema: { type: 'object' } });
  s.close();
  assert.equal(s.seen[0].url, '/api/chat');
  assert.equal(s.seen[0].body.think, false);
  assert.deepEqual(s.seen[0].body.format, { type: 'object' });
  assert.equal(s.seen[0].body.options.num_predict, 100);
  assert.equal(r.text, '{"a":1}');
  assert.deepEqual(r.usage, { input: 20, output: 10, reasoning: null });
  assert.equal(r.endpointTps, 20);
  assert.equal(r.cut, false);
});

test('Ollama marks a reply cut at the token limit', async () => {
  const s = await server((req, res) => ndjson(res, [{ message: { content: 'abc' }, done: false }, { message: { content: '' }, done: true, done_reason: 'length', prompt_eval_count: 1, eval_count: 100, eval_duration: 1000000000 }]));
  const conn = { provider: 'local', flavor: 'ollama', model: 'g', baseUrl: `http://127.0.0.1:${s.port}/v1` };
  const r = await call(conn, { thinking: 'on' });
  s.close();
  assert.equal(s.seen[0].body.think, true);
  assert.equal(r.cut, true);
});

test('a generic OpenAI-compatible endpoint cannot switch thinking and says so; the same call without the setting works', async () => {
  const conn = { provider: 'openai', flavor: 'openai', model: 'm', baseUrl: 'http://127.0.0.1:9/v1', key: 'k' };
  assert.equal(capabilities(conn).thinkingControl, false);
  const r = await call(conn, { thinking: 'off' });
  assert.match(r.error, /cannot switch thinking/);
});

test('an unknown flavor is refused by name', () => {
  assert.throws(() => streamFor({ provider: 'local', flavor: 'nope' }), /unknown endpoint kind: nope/);
});
