require('http').createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
  const { text } = JSON.parse(b || '{}'); res.writeHead(200, { 'content-type': 'application/x-ndjson' });
  res.end(JSON.stringify({ text: 'echo: ' + text }) + '\n' + JSON.stringify({ done: true }) + '\n'); }); }).listen(Number(process.env.PORT || 8765), '127.0.0.1');
