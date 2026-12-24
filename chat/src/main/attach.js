// Reads files the user attaches. Text and PDF text are pulled out here, on this computer.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MB = 1024 * 1024;
const LIMITS = { text: 1048576, image: 5242880, pdf: 10485760 };
const LIMIT_MB = { text: 1, image: 5, pdf: 10 };
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAX_FILES = 10;
const MAX_TOTAL = 20971520;

function classify(name) {
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_MIME[ext]) return { kind: 'image', mime: IMAGE_MIME[ext] };
  if (ext === '.pdf') return { kind: 'pdf', mime: 'application/pdf' };
  return { kind: 'text', mime: 'text/plain' };
}

async function extractPdfText(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    text += content.items.map((x) => x.str).join(' ') + '\n';
  }
  return text;
}

async function readAttachment(filePath) {
  const name = path.basename(filePath);
  const { kind, mime } = classify(name);
  const size = fs.statSync(filePath).size;
  if (size > LIMITS[kind]) throw new Error(`${name} is too large (limit ${LIMIT_MB[kind]} MB)`);
  const buffer = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  let text = null;

  if (kind === 'text') {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw new Error(`${name} is not a text file`);
    }
    if (text.includes('\u0000')) throw new Error(`${name} is not a text file`);
  } else if (kind === 'pdf') {
    text = await extractPdfText(buffer);
    if (text.trim() === '') throw new Error(`${name} has no readable text`);
  }

  return { name, kind, mime, size, sha256, text, bytes: buffer };
}

async function readAll(paths) {
  if (paths.length > MAX_FILES) throw new Error('at most 10 files');
  const total = paths.reduce((sum, p) => sum + fs.statSync(p).size, 0);
  if (total > MAX_TOTAL) throw new Error('attachments are over 20 MB together');
  const out = [];
  for (const p of paths) out.push(await readAttachment(p));
  return out;
}

module.exports = { readAttachment, readAll };
