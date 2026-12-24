const fs = require('fs');
const path = require('path');

const MEDIA = new Set(['pdf', 'json', 'txt', 'md', 'csv', 'png', 'any']);
const EXT = { '.pdf': 'pdf', '.json': 'json', '.txt': 'txt', '.md': 'md', '.csv': 'csv', '.png': 'png' };
const LIMIT = 20 * 1024 * 1024;

function parseType(s) {
  if (s === 'text' || s === 'json' || s === 'number' || s === 'table' || s === 'unknown') {
    return { base: s, media: null, of: null };
  }
  const file = /^file:(pdf|json|txt|md|csv|png|any)$/.exec(s);
  if (file) return { base: 'file', media: file[1], of: null };
  const list = /^list<(.+)>$/.exec(s);
  if (list) {
    const inner = parseType(list[1]);
    if (inner.base === 'list' || inner.base === 'unknown') throw new Error('unknown type ' + s);
    return { base: 'list', media: null, of: list[1] };
  }
  throw new Error('unknown type ' + s);
}

function mediaOf(name) {
  return EXT[path.extname(String(name)).toLowerCase()] || 'any';
}

function isFileValue(v) {
  return v && typeof v === 'object' && typeof v.name === 'string' && /^[0-9a-f]{64}$/.test(v.sha256) && Number.isSafeInteger(v.size);
}

function validate(type, v) {
  let parsed;
  try { parsed = parseType(type); } catch (e) { return e.message; }
  if (parsed.base === 'unknown') return 'the output is not known yet';
  if (parsed.base === 'text') return typeof v === 'string' ? null : 'not text';
  if (parsed.base === 'number') return typeof v === 'number' && Number.isFinite(v) ? null : 'not a number';
  if (parsed.base === 'json') return v !== undefined ? null : 'not json';
  if (parsed.base === 'table') {
    if (!v || typeof v !== 'object' || !Array.isArray(v.columns) || !Array.isArray(v.rows)) return 'not a table';
    if (!v.columns.every((c) => typeof c === 'string')) return 'not a table';
    if (!v.rows.every((r) => Array.isArray(r) && r.length === v.columns.length)) return 'not a table';
    return null;
  }
  if (parsed.base === 'file') {
    if (!isFileValue(v)) return 'not a file';
    if (parsed.media !== 'any' && mediaOf(v.name) !== parsed.media && mediaOf(v.name) !== 'any') {
      if (mediaOf(v.name) !== parsed.media) return 'not a file:' + parsed.media;
    }
    return null;
  }
  if (parsed.base === 'list') {
    if (!Array.isArray(v)) return 'not a list';
    for (const item of v) {
      const inner = item && typeof item === 'object' && 'value' in item ? item.value : item;
      const reason = validate(parsed.of, inner);
      if (reason) return reason;
    }
    return null;
  }
  return 'unknown type ' + type;
}

function fromFile(objects, filePath) {
  const st = fs.lstatSync(filePath);
  if (st.isSymbolicLink()) throw new Error('that file is a link');
  if (!st.isFile()) throw new Error('that path is not a file');
  if (st.size > LIMIT) throw new Error('that file is over 20 MB');
  const buf = fs.readFileSync(filePath);
  if (buf.length > LIMIT) throw new Error('that file is over 20 MB');
  const sha256 = objects.putBytes(buf);
  const name = path.basename(filePath);
  return { type: 'file:' + mediaOf(name), value: { name, sha256, size: buf.length } };
}

function asText(value, objects) {
  const type = value.type;
  const v = value.value;
  if (type === 'text') return v;
  if (type === 'number') return String(v);
  if (type === 'json') return JSON.stringify(v, null, 2);
  if (type === 'table') {
    const adapters = require('./adapters');
    return adapters.apply('A09', value, objects).value;
  }
  if (type && type.startsWith('file:')) {
    const adapters = require('./adapters');
    return adapters.apply('A05', value, objects).value;
  }
  if (type && type.startsWith('list<')) return JSON.stringify(v, null, 2);
  return String(v);
}

module.exports = { parseType, validate, fromFile, mediaOf, asText, MEDIA };
