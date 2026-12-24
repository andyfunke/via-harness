const fs = require('fs');
const path = require('path');
const keys = require('../../core/keys');
const { parse } = require('./frontmatter');
const args = require('./args');
const { lower } = require('../../core/pipe/lower');

const NAME_OK = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SOURCE_NAME = /^[a-z0-9-]{1,40}$/;

function walk(dir, base = dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) throw new Error('the folder holds a link');
    if (st.isDirectory()) walk(full, base, acc);
    else if (st.isFile()) acc.push({ rel: path.relative(base, full).split(path.sep).join('/'), full, size: st.size });
    else throw new Error('the folder holds a link');
  }
  return acc;
}

function readFiles(dir) {
  const list = walk(dir);
  const files = {};
  const raw = {};
  let bytes = 0;
  for (const f of list) {
    bytes += f.size;
    const buf = fs.readFileSync(f.full);
    raw[f.rel] = buf;
    files[f.rel] = buf.toString('utf8').replace(/\r\n/g, '\n');
  }
  return { list, files, raw, bytes };
}

function pin(name, raw) {
  const files = Object.keys(raw).sort().map((rel) => [rel, keys.sha256(raw[rel])]);
  return keys.revision({ name, files });
}

function referencesOf(files) {
  const skill = files['SKILL.md'] || '';
  return Object.keys(files).filter((rel) => {
    if (rel === 'SKILL.md') return false;
    if (!rel.endsWith('.md')) return false;
    const base = path.posix.basename(rel);
    if (base.startsWith('LICENSE')) return false;
    const dir = path.posix.dirname(rel);
    if (skill.includes(rel)) return true;
    if (dir !== '.' && skill.includes(dir + '/')) return true;
    return false;
  }).sort();
}

function inspect(dir) {
  const folder = path.basename(dir);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new Error('no SKILL.md in that folder');
  const skillStat = fs.lstatSync(path.join(dir, 'SKILL.md'));
  if (skillStat.isSymbolicLink()) throw new Error('the folder holds a link');
  if (skillStat.size > 64 * 1024) throw new Error('SKILL.md is over 64 KB');
  const { list, files, raw, bytes } = readFiles(dir);
  if (list.length > 500 || bytes > 20 * 1024 * 1024) throw new Error('over 500 files or 20 MB');
  const { data, body } = parse(files['SKILL.md']);
  const name = String(data.name || '');
  if (name.length > 40) throw new Error('that name is not allowed');
  if (!SOURCE_NAME.test(name) || !NAME_OK.test(name) || name !== folder) {
    throw new Error('the name must be lowercase letters, digits and single hyphens, and match the folder');
  }
  const description = String(data.description || '');
  if (!description || description.length > 1024) throw new Error('the description is missing or over 1024 characters');
  const scripts = list.filter((f) => f.rel.startsWith('scripts/') && f.rel.endsWith('.py')).map((f) => path.posix.basename(f.rel));
  const references = referencesOf(files);
  const revision = pin(name, raw);
  const lowering = lower(files);
  const stations = [];
  const doPorts = [
    { id: 'S01.I01', direction: 'in', name: 'request', type: 'text', required: true, origin: 'default' },
    { id: 'S01.I02', direction: 'in', name: 'material', type: 'text', required: false, origin: 'default' },
  ];
  if (references.length) {
    doPorts.push({ id: 'S01.I03', direction: 'in', name: 'reference', type: 'text', required: false, origin: 'read', choices: references });
  }
  doPorts.push({ id: 'S01.O01', direction: 'out', name: 'text', type: 'text', origin: 'default' });
  stations.push({
    id: 'S01', key: name + '/do', actor: 'model', procedure: 'SKILL.md', example: null, enabled: true,
    ports: doPorts, lowering: { method: lowering.method, reason: lowering.reason, omitted: lowering.omitted },
  });
  scripts.forEach((file, idx) => {
    const n = idx + 2;
    const sid = 'S' + String(n).padStart(2, '0');
    const parsed = args.read({ dir, script: file });
    const ports = [];
    parsed.inputs.forEach((p, i) => ports.push({
      id: sid + '.I' + String(i + 1).padStart(2, '0'), direction: 'in', name: p.name, type: p.type,
      required: p.required, origin: p.origin, choices: p.choices,
    }));
    parsed.outputs.forEach((p, i) => ports.push({
      id: sid + '.O' + String(i + 1).padStart(2, '0'), direction: 'out', name: p.name, type: p.type,
      required: false, origin: p.origin || 'read',
    }));
    stations.push({
      id: sid, key: name + '/' + file.replace(/\.py$/, ''), actor: 'script', procedure: 'scripts/' + file,
      example: null, enabled: true, ports, argv: parsed.argv,
    });
  });
  const manifest = { schema: 'via.io-manifest/v1', source: name, kind: 'skill', revision, stations };
  return {
    name, description, files: list.map((f) => f.rel), bytes, scripts, references, manifest,
    words: scripts.length ? ['run:scripts'] : [], dir, revision,
  };
}

function add(preview, dataDir) {
  const dest = path.join(dataDir, 'skills', preview.name, preview.revision);
  fs.mkdirSync(dest, { recursive: true });
  for (const rel of preview.files) {
    const from = path.join(preview.dir, rel);
    const to = path.join(dest, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  const { raw } = readFiles(dest);
  if (pin(preview.name, raw) !== preview.revision) throw new Error('the folder changed while it was being added');
  return { revision: preview.revision, path: dest };
}

function sourceDir(source, dataDir) {
  const revision = source.revision || (source.config && JSON.parse(source.config).revision);
  return path.join(dataDir, 'skills', source.name, revision);
}

function verify(source, dataDir) {
  const dir = sourceDir(source, dataDir || source.dataDir);
  if (!fs.existsSync(dir)) throw new Error(source.name + ' changed since you added it');
  const { raw } = readFiles(dir);
  const revision = pin(source.name, raw);
  const expected = source.revision || (source.config && JSON.parse(source.config).revision);
  if (revision !== expected) throw new Error(source.name + ' changed since you added it');
  return revision;
}

function load(source, dataDir) {
  verify(source, dataDir);
  const dir = sourceDir(source, dataDir);
  const { files } = readFiles(dir);
  return { files, dir };
}

module.exports = { inspect, pin, add, verify, load, referencesOf };
