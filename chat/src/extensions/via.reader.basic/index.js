// The readers Via ships with: images, PDF text and plain text.
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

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

const image = {
  extensions: Object.keys(IMAGE_MIME), kind: 'image', mime: (ext) => IMAGE_MIME[ext], maxMB: 5,
  read: async () => null,
};

const pdf = {
  extensions: ['.pdf'], kind: 'pdf', mime: () => 'application/pdf', maxMB: 10,
  async read(buffer, name) {
    const text = await extractPdfText(buffer);
    if (text.trim() === '') throw new Error(`${name} has no readable text. Run OCR locally and attach a searchable PDF`);
    return text;
  },
};

const text = {
  extensions: '*', kind: 'text', mime: () => 'text/plain', maxMB: 1,
  async read(buffer, name) {
    let out;
    try {
      out = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw new Error(`${name} is not a text file`);
    }
    if (out.includes('\u0000')) throw new Error(`${name} is not a text file`);
    return out;
  },
};

module.exports = { image, pdf, office: require('./office'), text };
