// Stand-in for all four provider APIs. Behaviour is chosen by words in the model name.
const http = require('http');
function startFake() {
  const requests = [];
  const listed = ['m', 'm-code', 'm-slow', 'm-nousage', 'm-error401', 'newer'];
  const server = http.createServer((req, res) => {
    // The model list. Not counted in requests, which holds chat requests only.
    if (req.method === 'GET') {
      if (req.url !== '/v1/models') { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: listed.map((id) => ({ id })) }));
    }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      const body = JSON.parse(raw);
      requests.push({ url: req.url, headers: req.headers, body });
      const model = body.model || req.url.split('/models/')[1]?.split(':')[0] || '';
      if (model.includes('error401')) { res.writeHead(401); return res.end('{"error":{"message":"bad key"}}'); }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (o) => res.write(`data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`);
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const usage = !model.includes('nousage');
      const pieces = model.includes('json') ? ['{"text":"ok"}'] : model.includes('code') ? ['```\n', 'x = 1\n', '```'] : ['Hello ', 'from ', 'fake.'];
      const gap = model.includes('slow') ? 1000 : 150;
      const anth = req.url.endsWith('/v1/messages');
      const gem = req.url.includes(':streamGenerateContent');
      if (anth) send({ type: 'message_start', message: { usage: usage ? { input_tokens: 12, output_tokens: 1 } : {} } });
      await wait(100);
      for (const [i, text] of pieces.entries()) {
        if (i) await wait(gap);
        if (res.destroyed) return;
        if (anth) send({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
        else if (gem) send({ candidates: [{ content: { parts: [{ text }] } }] });
        else send({ choices: [{ delta: { content: text } }] });
      }
      if (model.includes('early')) return res.end();
      if (anth) {
        send({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: usage ? { output_tokens: 3 } : undefined });
        send({ type: 'message_stop' });
      } else if (gem) {
        send({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }], usageMetadata: usage ? { promptTokenCount: 12, candidatesTokenCount: 3 } : undefined });
      } else {
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        if (usage) send({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } });
        send('[DONE]');
      }
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, requests,
    close: () => { server.closeAllConnections(); server.close(); },
  })));
}
module.exports = { startFake };
