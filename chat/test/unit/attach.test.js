const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readAttachment, readAll } = require('../../src/main/attach');
const { PDF_B64 } = require('../pdf-fixture');

// A 1x1 PNG. Kind is decided by the extension, so only the bytes matter here.
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// U11
test('U11 attachments: text, image and PDF kinds, size and text limits, and the 10-file limit', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-attach-'));
  try {
    const n = path.join(dir, 'n.txt');
    fs.writeFileSync(n, 'hi');
    const big = path.join(dir, 'big.txt');
    fs.writeFileSync(big, Buffer.alloc(1048577, 0x61));
    const bin = path.join(dir, 'b.bin');
    fs.writeFileSync(bin, Buffer.from([0xff, 0xfe, 0x00]));
    const png = path.join(dir, 'p.png');
    fs.writeFileSync(png, Buffer.from(PNG_B64, 'base64'));
    const pdf = path.join(dir, 'z.pdf');
    fs.writeFileSync(pdf, Buffer.from(PDF_B64, 'base64'));

    const text = await readAttachment(n);
    assert.equal(text.kind, 'text');
    assert.equal(text.text, 'hi');

    await assert.rejects(readAttachment(big), /too large \(limit 1 MB\)/);
    await assert.rejects(readAttachment(bin), /is not a text file/);

    const image = await readAttachment(png);
    assert.equal(image.kind, 'image');
    assert.equal(image.mime, 'image/png');

    const doc = await readAttachment(pdf);
    assert.equal(doc.kind, 'pdf');
    assert.match(doc.text, /ZEBRA-42/);

    const many = [];
    for (let i = 0; i < 11; i++) {
      const p = path.join(dir, `f${i}.txt`);
      fs.writeFileSync(p, 'x');
      many.push(p);
    }
    await assert.rejects(readAll(many), /at most 10 files/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
