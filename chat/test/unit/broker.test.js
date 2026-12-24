const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { brokerProvider } = require('../../src/core/broker');

async function server(handler) {
  const s = http.createServer(handler);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { s, base: `http://127.0.0.1:${s.address().port}` };
}
// Stands in for the sandbox: build() returns `spec`, parse() reads one JSON event per line.
const box = (spec) => ({
  seen: [],
  async call(method, args) {
    this.seen.push([method, args]);
    if (method === 'build') return spec;
    return { state: null, events: args[0].map((l) => JSON.parse(l)) };
  },
});
async function run(base, spec, extra = {}) {
  const b = box({ url: base + '/c', headers: { authorization: 'Bearer $KEY' }, body: {}, framing: 'ndjson', ...spec });
  const p = brokerProvider({ id: 'sample.p', defaultBaseUrl: base, label: 'P' }, b, ['net:' + base]);
  let text = '';
  const result = await p.stream({ provider: 'sample.p', model: '', baseUrl: base, key: 'sekret', ...extra }, { system: '', messages: [] }, new AbortController().signal, (t) => { text += t; });
  return { result, text, b };
}

test('B1 the key goes in a header and is never shown to the extension', async () => {
  let header = null;
  const { s, base } = await server((req, res) => { header = req.headers.authorization; res.end('{"t":"text","v":"you sent sekret"}\n{"t":"usage","input":1,"output":2}\n{"t":"done"}'); });
  const { result, text, b } = await run(base, {});
  s.close();
  assert.equal(header, 'Bearer sekret');
  assert.equal(text, 'you sent ***');
  assert.deepEqual(result.usage, { input: 1, output: 2, reasoning: null });
  assert.ok(!JSON.stringify(b.seen).includes('sekret'));
});
test('B2 another origin is refused', async () => {
  const { s, base } = await server((req, res) => res.end());
  await assert.rejects(run(base, { url: 'http://127.0.0.1:1/c' }), /may not send to/);
  s.close();
});
test('B3 a redirect is not followed', async () => {
  let hits = 0;
  const { s, base } = await server((req, res) => { hits++; res.writeHead(307, { location: '/other' }); res.end(); });
  await assert.rejects(run(base, {}), /Could not reach/);
  s.close();
  assert.equal(hits, 1);
});
test('B4 an error body holding the key is scrubbed, and no done is an early end', async () => {
  const { s, base } = await server((req, res) => { res.writeHead(400); res.end('{"error":{"message":"bad key sekret"}}'); });
  await assert.rejects(run(base, {}), /400: bad key \*\*\*/);
  s.close();
  const two = await server((req, res) => res.end('{"t":"text","v":"a"}\n'));
  await assert.rejects(run(two.base, {}), /stream ended early/);
  two.s.close();
});
