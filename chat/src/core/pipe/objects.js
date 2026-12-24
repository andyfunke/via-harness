const fs = require('fs');
const path = require('path');
const keys = require('../keys');

const HEX = /^[0-9a-f]{64}$/;

function openObjects(dir) {
  const objectsDir = path.join(dir, 'objects');
  fs.mkdirSync(objectsDir, { recursive: true });

  function fileOf(sha) {
    if (!HEX.test(sha)) throw new Error('bad object id');
    return path.join(objectsDir, sha);
  }

  function putBytes(buf) {
    const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    const sha = keys.sha256(bytes);
    const dest = path.join(objectsDir, sha);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, bytes);
    return sha;
  }

  function getBytes(sha) {
    const dest = fileOf(sha);
    const buf = fs.readFileSync(dest);
    if (keys.sha256(buf) !== sha) throw new Error('content changed under ' + sha);
    return buf;
  }

  function readHashed(sha, label) {
    const dest = fileOf(sha);
    const buf = fs.readFileSync(dest);
    if (keys.sha256(buf) !== sha) throw new Error('content changed under ' + label);
    return buf;
  }

  function encode(kind, obj) {
    if (kind === 'node') return Buffer.from(keys.canonical(obj), 'utf8');
    return Buffer.from(JSON.stringify(obj), 'utf8');
  }

  function put(kind, slug, obj) {
    const bytes = encode(kind, obj);
    const revision = putBytes(bytes);
    const { key } = keys.mint('via', kind, slug);
    return key + '@' + revision;
  }

  function get(ref) {
    const at = String(ref).lastIndexOf('@');
    if (at < 0) throw new Error('bad ref');
    const sha = ref.slice(at + 1);
    const buf = readHashed(sha, ref);
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      throw new Error('content changed under ' + ref);
    }
  }

  return { putBytes, getBytes, put, get, dir };
}

module.exports = { openObjects };
