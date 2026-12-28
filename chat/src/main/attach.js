// Reads files the user attaches. Text and PDF text are pulled out here, on this computer.
// Which reader takes a file is decided by the reader port; the size and count limits stay here.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const registry = require('../core/registry');

for (const [name, impl] of Object.entries(require('../extensions/via.reader.basic'))) {
  registry.register('reader', 'via.reader.basic', name, impl);
}

const MB = 1024 * 1024;
const MAX_FILES = 10;
const MAX_TOTAL = 20971520;

// The reader that names this extension, otherwise the one that takes anything.
function classify(name) {
  const ext = path.extname(name).toLowerCase();
  const readers = registry.list('reader').map((r) => r.impl);
  const reader = readers.find((r) => r.extensions !== '*' && r.extensions.includes(ext))
    || readers.find((r) => r.extensions === '*');
  if (!reader) throw new Error(`no reader for ${name}`);
  return { reader, kind: reader.kind, mime: reader.mime(ext) };
}

async function readAttachment(filePath, review) {
  const name = path.basename(filePath);
  const { reader, kind, mime } = classify(name);
  const size = fs.statSync(filePath).size;
  if (size > reader.maxMB * MB) throw new Error(`${name} is too large (limit ${reader.maxMB} MB)`);
  const buffer = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const text = await reader.read(buffer, name, review);

  return { name, kind, mime, size, sha256, text, bytes: buffer };
}

async function readAll(paths, review) {
  if (paths.length > MAX_FILES) throw new Error('at most 10 files');
  const total = paths.reduce((sum, p) => sum + fs.statSync(p).size, 0);
  if (total > MAX_TOTAL) throw new Error('attachments are over 20 MB together');
  const out = [];
  for (const p of paths) out.push(await readAttachment(p, review));
  return out;
}

module.exports = { readAttachment, readAll };
