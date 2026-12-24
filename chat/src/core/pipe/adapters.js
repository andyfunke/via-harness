const { parseType } = require('./values');

const TEXT_FILES = new Set(['file:txt', 'file:md', 'file:json', 'file:csv', 'file:any']);
const JSON_FILES = new Set(['file:json', 'file:any']);
const WRITE_TEXT = new Set(['file:txt', 'file:md', 'file:any']);
const WRITE_JSON = new Set(['file:json', 'file:any']);
const LIMIT_TEXT = 200 * 1024;

function same(a, b) {
  return a === b;
}

function find(fromType, toType, station) {
  if (fromType === 'unknown') {
    return { refuse: 'the output of ' + (station || 'the station') + ' is not known yet: try the station once' };
  }
  try { parseType(fromType); parseType(toType); } catch (e) { return { refuse: e.message }; }
  if (same(fromType, toType) || (fromType.startsWith('file:') && toType === 'file:any')) {
    return { id: 'identity', name: 'identity' };
  }
  if (fromType === 'number' && toType === 'text') return { id: 'A01', name: 'A01' };
  if (fromType === 'json' && toType === 'text') return { id: 'A02', name: 'A02' };
  if (fromType === 'text' && toType === 'json') return { id: 'A03', name: 'A03' };
  if (fromType === 'text' && toType === 'number') return { id: 'A04', name: 'A04' };
  if (TEXT_FILES.has(fromType) && toType === 'text') return { id: 'A05', name: 'A05' };
  if (JSON_FILES.has(fromType) && toType === 'json') return { id: 'A06', name: 'A06' };
  if (fromType === 'text' && WRITE_TEXT.has(toType)) return { id: 'A07', name: 'A07' };
  if (fromType === 'json' && WRITE_JSON.has(toType)) return { id: 'A08', name: 'A08' };
  if (fromType === 'table' && toType === 'text') return { id: 'A09', name: 'A09' };
  if (fromType === 'table' && toType === 'json') return { id: 'A10', name: 'A10' };
  if (fromType === 'json' && toType === 'table') return { id: 'A11', name: 'A11' };
  if (toType === 'list<' + fromType + '>') return { id: 'A12', name: 'A12' };
  return { refuse: 'no adapter from ' + fromType + ' to ' + toType };
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function toCsv(table) {
  const lines = [table.columns.map(csvCell).join(',')];
  for (const row of table.rows) lines.push(row.map(csvCell).join(','));
  return lines.join('\n');
}

function readUtf8(objects, value) {
  const buf = objects.getBytes(value.sha256);
  if (buf.length > LIMIT_TEXT) throw new Error('the file is over 200 KB');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new Error('the file is not UTF-8 text');
  }
}

function writeFile(objects, name, text) {
  const buf = Buffer.from(text, 'utf8');
  const sha256 = objects.putBytes(buf);
  return { name, sha256, size: buf.length };
}

function apply(id, value, objects, toType) {
  const v = value.value;
  if (id === 'identity') return { type: toType || value.type, value: v };
  if (id === 'A01') return { type: 'text', value: String(v) };
  if (id === 'A02') return { type: 'text', value: JSON.stringify(v, null, 2) };
  if (id === 'A03') {
    try { return { type: 'json', value: JSON.parse(v) }; }
    catch { throw new Error('the text is not JSON'); }
  }
  if (id === 'A04') {
    if (typeof v !== 'string' || !/^-?\d+(\.\d+)?$/.test(v)) throw new Error('the text is not a number');
    return { type: 'number', value: Number(v) };
  }
  if (id === 'A05') return { type: 'text', value: readUtf8(objects, v) };
  if (id === 'A06') {
    const text = readUtf8(objects, v);
    try { return { type: 'json', value: JSON.parse(text) }; }
    catch { throw new Error('the text is not JSON'); }
  }
  if (id === 'A07') {
    const media = toType === 'file:md' ? 'md' : toType === 'file:any' ? 'any' : 'txt';
    const name = media === 'md' ? 'value.md' : 'value.txt';
    return { type: toType || 'file:txt', value: writeFile(objects, name, v) };
  }
  if (id === 'A08') {
    const text = JSON.stringify(v, null, 2);
    return { type: toType || 'file:json', value: writeFile(objects, 'value.json', text) };
  }
  if (id === 'A09') return { type: 'text', value: toCsv(v) };
  if (id === 'A10') {
    return { type: 'json', value: v.rows.map((row) => Object.fromEntries(v.columns.map((c, i) => [c, row[i]]))) };
  }
  if (id === 'A11') {
    if (!Array.isArray(v) || v.length === 0) {
      if (Array.isArray(v) && v.length === 0) return { type: 'table', value: { columns: [], rows: [] } };
      throw new Error('not a table');
    }
    if (!v.every((row) => row && typeof row === 'object' && !Array.isArray(row))) throw new Error('not a table');
    const columns = Object.keys(v[0]);
    for (const row of v) {
      const keys = Object.keys(row);
      if (keys.length !== columns.length || !columns.every((c, i) => keys[i] === c)) throw new Error('not a table');
      if (!columns.every((c) => row[c] === null || ['string', 'number', 'boolean'].includes(typeof row[c]))) throw new Error('not a table');
    }
    return { type: 'table', value: { columns, rows: v.map((row) => columns.map((c) => row[c])) } };
  }
  if (id === 'A12') {
    const item = { type: value.type, value: v };
    return { type: 'list<' + value.type + '>', value: [item] };
  }
  throw new Error('unknown adapter ' + id);
}

function gather(items, ofType) {
  return { type: 'list<' + ofType + '>', value: items };
}

module.exports = { find, apply, gather };
