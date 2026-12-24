const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../src/main/store');
const { describe, markdown } = require('../src/core/describe');

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-describe-'));
  const store = openStore(dir);
  try {
    const doc = await describe({ store, dataDir: dir });
    const docs = path.join(__dirname, '..', '..', 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const json = JSON.stringify(doc, null, 2) + '\n';
    fs.writeFileSync(path.join(docs, 'describe.json'), json);
    fs.writeFileSync(path.join(docs, 'DESCRIBE.md'), markdown(doc));
    process.stdout.write(json);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
