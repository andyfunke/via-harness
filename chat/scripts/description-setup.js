const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { openStore } = require('../src/main/store');
const { createApi } = require('../src/main/api');
const { describe, markdown } = require('../src/core/describe');

const greetDir = path.join(__dirname, '..', 'test', 'fixtures', 'skills', 'greet');
const outDir = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'via-description-'));

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

async function startMcp() {
  const port = await freePort();
  const child = spawn(process.execPath, [require.resolve('@modelcontextprotocol/server-everything/dist/index.js'), 'streamableHttp'], {
    env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('mcp did not start')), 15000);
    const onData = (buf) => { if (String(buf).toLowerCase().includes('listen')) { clearTimeout(t); resolve(); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
  return { url: 'http://127.0.0.1:' + port + '/mcp', close: () => child.kill('SIGKILL') };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const home = path.join(outDir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const mcp = await startMcp();
  const store = openStore(home);
  try {
    const api = createApi({
      store,
      keys: { seal: async (s) => Buffer.from(s), open: async (b) => String(b) },
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [greetDir] }) },
      clipboard: {}, emit: () => {},
    });
    const skill = await api.pickSkill({});
    await api.approveSource({ previewId: skill.previewId });
    const server = await api.previewMcp({ name: 'everything', url: mcp.url, token: '' });
    await api.approveSource({ previewId: server.previewId });
    const doc = await describe({ store, dataDir: home });
    fs.writeFileSync(path.join(outDir, 'describe.json'), JSON.stringify(doc, null, 2) + '\n');
    fs.writeFileSync(path.join(outDir, 'DESCRIBE.md'), markdown(doc));
    fs.writeFileSync(path.join(outDir, 'calls.json'), JSON.stringify({
      calls: [{ name: 'sources.list', args: {} }],
    }, null, 2) + '\n');
    process.stdout.write(outDir + '\n');
  } finally {
    store.close();
    mcp.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
