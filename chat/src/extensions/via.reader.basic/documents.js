const { parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');
const { ArchiveReader, libarchiveWasm } = require('libarchive-wasm');
const { SaxesParser } = require('saxes');
const { pdf, text } = require('./index');
const MB = 1024 * 1024;
let wasm;

async function unpack(bytes, ext, visit) {
  const magic = ext === '.7z' ? '377abcaf271c' : '504b0304';
  if (!bytes.toString('hex', 0, magic.length / 2).startsWith(magic))
    throw Error('Invalid or protected ' + ext + ' file');
  wasm ||= await libarchiveWasm();
  const reader = new ArchiveReader(wasm, new Int8Array(bytes));
  let count = 0, total = 0;
  const names = new Set();
  try {
    for (const entry of reader.entries()) {
      const name = entry.getPathname().replaceAll('\\', '/');
      const size = entry.getSize();
      if (++count > 512 || !Number.isSafeInteger(size) || size < 0 || size > 10 * MB || (total += size) > 32 * MB)
        throw Error('Archive exceeds 512 entries, 10 MB per file or 32 MB expanded');
      if (entry.isEncrypted()) throw Error('Unlock the archive locally before attaching it');
      if (entry.getFiletype() === 'Directory') continue;
      if (entry.getFiletype() !== 'File' || entry.getSymlinkTarget() || entry.getHardlinkTarget() ||
          /(^\/|:|[\x00-\x1f\u202a-\u202e\u2066-\u2069])/.test(name) || name.split('/').includes('..') ||
          !name || name.length > 300 || names.has(name)) throw Error('Unsafe or duplicate archive entry');
      names.add(name);
      await visit(name, () => {
        const data = Buffer.from(entry.readData() || []);
        if (data.length !== size) throw Error('Incomplete archive member ' + name);
        return data;
      });
    }
    if (!count || reader.hasEncryptedData()) throw Error('Empty, encrypted or unreadable archive');
  } finally { reader.free(); }
}

async function word(bytes) {
  let body = '';
  await unpack(bytes, '.docx', (name, read) => {
    if (name !== 'word/document.xml') return;
    const p = new SaxesParser({ xmlns: true });
    let writing = false;
    p.on('doctype', () => { throw Error('Unexpected document type'); });
    p.on('opentag', t => {
      writing = t.local === 't';
      if (['tab','tc'].includes(t.local)) body += '\t';
      if (t.local === 'br') body += '\n';
    });
    p.on('text', s => { if (writing) body += s; });
    p.on('closetag', t => { writing = false; if (t.local === 'p') body += '\n'; });
    p.write(new TextDecoder('utf-8', { fatal: true }).decode(read())).close();
  });
  return body;
}

function workbook(bytes) {
  if (bytes.toString('hex',0,8) !== 'd0cf11e0a1b11ae1') throw Error('Expected a binary Excel workbook (.xls)');
  const XLSX = require('@e965/xlsx');
  const book = XLSX.read(bytes, { type: 'buffer', cellHTML: false, cellFormula: false });
  const lines = [];
  let cells = 0;
  for (const [i,name] of book.SheetNames.entries()) {
    if (book.Workbook?.Sheets?.[i]?.Hidden) continue;
    const sheet = book.Sheets[name];
    lines.push('Sheet ' + JSON.stringify(name));
    for (const [key,cell] of Object.entries(sheet)) {
      if (key.startsWith('!') || cell.v == null) continue;
      if (++cells > 30000) throw Error('Select a smaller workbook');
      lines.push(key + ' ' + JSON.stringify(XLSX.utils.format_cell(cell)));
    }
  }
  if (!cells) throw Error('No visible cached cell values');
  return lines.join('\n');
}

async function documentText(bytes, name) {
  const ext = path.extname(name).toLowerCase();
  const value = ext === '.docx' ? await word(bytes) : ext === '.xls' ? workbook(bytes)
    : await (ext === '.pdf' ? pdf : text).read(bytes, name);
  if (!value.trim()) throw Error(name + ' has no readable text');
  if (Buffer.byteLength(value) > MB) throw Error('Extracted text exceeds 1 MB. Select a smaller document.');
  return value;
}

async function run() {
  const { name, data } = workerData;
  const bytes = Buffer.from(data);
  const ext = path.extname(name).toLowerCase();
  if (!['.zip','.7z'].includes(ext)) return { text: await documentText(bytes,name) };
  const parts = [], skipped = [];
  let total = 0;
  await unpack(bytes, ext, async (file, read) => {
    if (!/\.(md|txt|csv|tsv|json|pdf|docx|xls)$/i.test(file) || /(^|\/)(\.|__MACOSX\/)/.test(file)) {
      skipped.push(file);
      return;
    }
    const value = await documentText(read(),file);
    if ((total += Buffer.byteLength(value)) > MB || parts.length >= 32)
      throw Error('Choose a smaller archive (32 readable files, 1 MB of text)');
    parts.push({ file, value });
  });
  if (!parts.length) throw Error('No supported documents in this archive. Attach individual readable files.');
  return { parts, skipped };
}
run().then(result => parentPort.postMessage(result), e => parentPort.postMessage({ error: e.message }));
