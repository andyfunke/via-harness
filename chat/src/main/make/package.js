// Builds the engine folder from two pinned lists: Chiron's own files (engine-lock.json) and the
// constellation lock inside them. Every file is checked by sha256 and size; a mismatch stops the run.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const HOST = 'raw.githubusercontent.com';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rawUrl = (repo, commit, p) => `https://${HOST}/${repo}/${commit}/${p}`;

function safeJoin(base, rel) {
  if (/^([A-Za-z]:|[\\/])/.test(rel) || rel.split(/[\\/]/).includes('..')) throw new Error('bad path ' + rel);
  return path.join(base, ...rel.split('/'));
}

async function defaultFetch(url) {
  if (new URL(url).host !== HOST) throw new Error('host not allowed: ' + url);
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function get(fetchBytes, url, want, label) {
  const bytes = await fetchBytes(url);
  if (bytes.length !== want.bytes || sha256(bytes) !== want.sha256) throw new Error(`hash or size differs for ${label}`);
  return bytes;
}

// -> { files, hosts }. dir/chiron holds Chiron's skill, dir/pkg the pinned Patron files.
async function materialize({ dir, engineLock, fetchBytes = defaultFetch, approve }) {
  const hosts = [HOST];
  if (!(await approve(hosts))) throw new Error('download not approved');
  const chironDir = path.join(dir, 'chiron', ...engineLock.root.split('/'));
  const pkgDir = path.join(dir, 'pkg');
  let files = 0;
  const write = (target, bytes) => { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes); files += 1; };

  for (const [rel, want] of Object.entries(engineLock.files)) {
    const target = safeJoin(chironDir, rel);
    write(target, await get(fetchBytes, rawUrl(engineLock.repo, engineLock.commit, `${engineLock.root}/${rel}`), want, rel));
  }
  const lock = JSON.parse(fs.readFileSync(path.join(chironDir, 'references', 'constellation-lock.json'), 'utf8'));
  const named = new Set(Object.values(lock.skills).map((s) => s.repo.toLowerCase()));
  for (const [name, skill] of Object.entries(lock.skills)) {
    for (const [rel, f] of Object.entries(skill.files)) {
      const repo = (f.repo || skill.repo).toLowerCase();
      if (!named.has(repo)) throw new Error(`repository ${repo} is not in the lock (${name}/${rel})`);
      const target = safeJoin(pkgDir, f.path);
      write(target, await get(fetchBytes, rawUrl(repo, f.commit || skill.commit, f.repository_path), f, `${name}/${rel}`));
    }
  }
  return { files, hosts, chironDir, pkgDir };
}

module.exports = { materialize, rawUrl, HOST };
