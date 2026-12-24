// Loads the third-party extensions named in a harness.json. Each one must match the revision pinned there,
// and runs only in a sandbox. Anything wrong is reported in `problems` and that extension is skipped.
const fs = require('fs');
const path = require('path');
const registry = require('./registry');
const { revision, fileSha } = require('./keys');
const ports = require('./ports.json');
const { brokerProvider } = require('./broker');

const MAX_MAIN_BYTES = 256 * 1024;
const ID = /^[a-z0-9]+(\.[a-z0-9-]+)+$/;

function allowedPermission(p) {
  if (p === 'read:chats' || p === 'job:exec') return true;
  if (!p.startsWith('net:')) return false;
  try { const u = new URL(p.slice(4)); return ['http:', 'https:'].includes(u.protocol) && p === 'net:' + u.origin; } catch { return false; }
}

// Reads the folder once; the bytes checked here are the bytes that run.
function readExtension(dir, entry) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'via-extension.json'), 'utf8'));
  const main = manifest.main;
  if (typeof main !== 'string' || main !== path.basename(main) || main.startsWith('.')) throw new Error('main must be a file in the folder');
  const bytes = fs.readFileSync(path.join(dir, main));
  if (bytes.length > MAX_MAIN_BYTES) throw new Error('main is larger than 256 KB');
  const source = bytes.toString('utf8');
  const id = manifest.id;
  if (typeof id !== 'string' || !ID.test(id) || id.startsWith('via.')) throw new Error('the id is not allowed');
  if (!Object.hasOwn(ports, manifest.port) || manifest.portMajor !== ports[manifest.port].major) throw new Error(`${id} needs a port this version does not have`);
  const grant = Array.isArray(entry.grant) ? entry.grant : [];
  const wanted = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  for (const p of wanted) {
    if (typeof p !== 'string' || !allowedPermission(p)) throw new Error(`${id} asks for an unknown permission`);
    if (!grant.includes(p)) throw new Error(`${id} was not granted ${p}`);
  }
  if (revision({ manifest, files: { [main]: fileSha(source) } }) !== entry.revision) throw new Error(`${id} changed since it was approved`);
  // Only what the manifest asks for counts, even if the file grants more.
  return { manifest, source, grant: wanted };
}

function checkProvider(manifest, grant) {
  if (manifest.modelRequired) throw new Error('third-party providers must have modelRequired false');
  let origin = null;
  try { origin = new URL(manifest.defaultBaseUrl).origin; } catch { /* reported below */ }
  if (!origin || !grant.includes('net:' + origin)) throw new Error(`${manifest.id} has a default address it did not ask for`);
}

// How each port's extension is checked, then registered once its sandbox is open.
const kinds = {
  provider: {
    check: checkProvider,
    add: (manifest, box, grant) => registry.register('provider', manifest.id, manifest.id, brokerProvider(manifest, box, grant)),
  },
};

async function loadHarness(file, { openSandbox, problems }) {
  const harness = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (harness.harness !== 1) throw new Error('"harness" must be 1');
  for (const id of harness.disable || []) registry.disable(id);
  const seen = new Set();
  for (const entry of harness.extensions || []) {
    try {
      const { manifest, source, grant } = readExtension(path.resolve(path.dirname(file), entry.dir), entry);
      if (seen.has(manifest.id)) throw new Error(`${manifest.id} is listed twice`);
      seen.add(manifest.id);
      const kind = kinds[manifest.port];
      if (!kind) throw new Error(`${manifest.id} fills a port that cannot be extended`);
      kind.check(manifest, grant);
      const box = await openSandbox(manifest.id, source);
      kind.add(manifest, box, grant);
    } catch (e) {
      problems.push(`Extension ${entry && entry.dir}: ${e.message}.`);
    }
  }
}

module.exports = { loadHarness, kinds };
