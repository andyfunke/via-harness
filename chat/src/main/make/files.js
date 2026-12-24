// Reply format and safe writes. The model only returns text in these blocks; code writes the files.
//   === FILE <relative path> ===  ...text...  === END ===
//   === CHOICE ===  <one word>  === END ===
const fs = require('fs');
const path = require('path');

const MAX_FILES = 6;
const MAX_BYTES = 24 * 1024;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function badPath(p) {
  if (typeof p !== 'string' || !p || p.length > 120) return true;
  if (p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p) || p.includes('\\')) return true;
  const parts = p.split('/');
  return parts.some((s) => !s || s === '.' || s === '..' || RESERVED.test(s));
}

// -> { ok, files: [{path, text}], choice, notes } or { ok: false, reason }
function parseReply(text, { kind = 'files', allowedPaths = [], openEnd = false } = {}) {
  text = String(text).replace(/\r\n/g, '\n');
  if (kind === 'choice') {
    const m = /=== CHOICE ===\n([\s\S]*?)\n?=== END ===/.exec(text);
    if (!m) return { ok: false, reason: /=== CHOICE ===/.test(text) ? 'cut' : 'no choice block' };
    const word = m[1].trim();
    if (!/^\S+$/.test(word)) return { ok: false, reason: 'the choice must be one word' };
    return { ok: true, choice: word, notes: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim() };
  }
  const re = /=== FILE (.*?) ===\n/g;
  const files = [];
  let notes = '', last = 0, m;
  while ((m = re.exec(text))) {
    const start = re.lastIndex;
    let endAt = text.indexOf('=== END ===', start);
    // A model often forgets the END line. When the call itself finished, the file runs to the end of the reply.
    const open = endAt < 0 && openEnd;
    if (endAt < 0 && !open) return { ok: false, reason: 'cut' };
    if (open) endAt = text.length;
    let body = text.slice(start, endAt).replace(/\n$/, '');
    if (open || /^```/.test(body)) body = body.replace(/^```[a-z]*\n/, '').replace(/\n?```\s*$/, '');
    notes += text.slice(last, m.index);
    const p = m[1].trim();
    if (badPath(p)) return { ok: false, reason: `bad path: ${p}` };
    if (allowedPaths.length && !allowedPaths.some((r) => r.test(p))) return { ok: false, reason: `not an allowed path: ${p}` };
    if (Buffer.byteLength(body) > MAX_BYTES) return { ok: false, reason: `file over 24 KB: ${p}` };
    files.push({ path: p, text: body.endsWith('\n') ? body : body + '\n' });
    last = open ? endAt : endAt + '=== END ==='.length;
    re.lastIndex = last;
  }
  notes += text.slice(last);
  if (!files.length) return { ok: false, reason: /=== FILE /.test(text) ? 'cut' : 'no file block' };
  if (files.length > MAX_FILES) return { ok: false, reason: `more than ${MAX_FILES} files` };
  return { ok: true, files, notes: notes.trim() };
}

// Write text to root/rel and nowhere else. No symlink is followed on the way.
function writeInside(root, rel, text) {
  if (badPath(rel)) throw new Error('refused: bad path ' + rel);
  const base = fs.realpathSync(root);
  let dir = base;
  const parts = rel.split('/');
  for (const part of parts.slice(0, -1)) {
    dir = path.join(dir, part);
    if (fs.existsSync(dir)) {
      if (fs.lstatSync(dir).isSymbolicLink() || !fs.lstatSync(dir).isDirectory()) throw new Error('refused: ' + rel + ' crosses a link');
    } else fs.mkdirSync(dir);
  }
  const file = path.join(dir, parts[parts.length - 1]);
  if (path.relative(base, file).startsWith('..')) throw new Error('refused: outside the folder');
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('refused: ' + rel + ' is a link');
  fs.writeFileSync(file, text);
  return file;
}

// C:\a\b -> /mnt/c/a/b
function toWsl(p) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(p);
  if (!m) throw new Error('not a drive path: ' + p);
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
}

module.exports = { parseReply, writeInside, toWsl };
