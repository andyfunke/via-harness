// A local OpenAI-style server that streams thinking apart from the reply, and usage in a last chunk with no choices.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { openStore } = require('../../src/main/store');
const { createSender } = require('../../src/main/send');
const providers = require('../../src/main/providers');
const format = require('../../src/ui/format');

function startStub() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      requests.push({ url: req.url, body: JSON.parse(raw) });
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const send = (o) => res.write(`data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`);
      const delta = (d) => send({ choices: [{ index: 0, delta: d, finish_reason: null }] });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      delta({ role: 'assistant', reasoning_content: 'Adding ' });
      await wait(300);
      delta({ reasoning_content: 'the numbers.' });
      await wait(100);
      delta({ content: '4' });
      await wait(100);
      delta({ content: '2' });
      send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      send({ choices: [], usage: { prompt_tokens: 23, completion_tokens: 9, total_tokens: 32 } });
      send('[DONE]');
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close(),
  })));
}

test('L1 thinking stays out of the reply, usage is read, and the rate covers the thinking time', { timeout: 30000 }, async () => {
  const stub = await startStub();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-think-'));
  const store = openStore(dir);
  try {
    let done;
    const finished = new Promise((resolve) => { done = resolve; });
    let shown = '';
    const emit = (event) => { if (event.type === 'delta') shown += event.text; else done(); };
    const sender = createSender({ store, stream: providers.stream, keys: {}, emit, filesDir: path.join(dir, 'files') });
    store.saveModel({ provider: 'local', model: 'm-think', baseUrl: stub.url + '/v1' });
    const chatId = store.createChat({});
    await sender.send({ chatId, text: '17 plus 25' });
    await finished;

    assert.equal(stub.requests[0].url, '/v1/chat/completions');
    assert.deepEqual(stub.requests[0].body.stream_options, { include_usage: true });
    const reply = store.getChat(chatId).messages[1];
    assert.equal(reply.status, 'done');
    assert.equal(reply.text, '42');
    assert.equal(shown, '42');
    assert.equal(reply.input_tokens, 23);
    assert.equal(reply.output_tokens, 9);
    assert.equal(reply.reasoning_tokens, null);
    assert.ok(reply.gen_ms >= 450, 'gen_ms ' + reply.gen_ms);
    assert.ok(format.tps(reply) > 0);
  } finally {
    store.close();
    stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
