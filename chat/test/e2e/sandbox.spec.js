const { test, expect } = require('@playwright/test');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

test('X10 a sandboxed extension reaches no files, no network and no Node', async () => {
  let requests = 0;
  const server = http.createServer((req, res) => { requests++; res.writeHead(200, { 'access-control-allow-origin': '*' }); res.end('x'); });
  server.on('upgrade', (req, socket) => { requests++; socket.destroy(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const child = spawn(require('electron'), [path.join(__dirname, '..', 'fixtures', 'sandbox-main.js'), '--no-sandbox'],
    { env: { ...process.env, PROBE_URL: `http://127.0.0.1:${server.address().port}` }, windowsHide: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  await new Promise((r) => child.on('close', r));
  server.close();
  const found = JSON.parse(out.split('\n').find((l) => l.startsWith('PROBE ')).slice(6));
  expect(found).toEqual({ require: 'undefined', process: 'undefined', file: 'refused', http: 'refused', socket: 'refused', alert: 'returned', download: 'clicked' });
  expect(requests).toBe(0);
});
