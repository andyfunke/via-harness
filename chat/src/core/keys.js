const crypto = require('crypto');
const SCHEME = 'ecta:v1';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
function canonical(v) {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') { if (!Number.isSafeInteger(v)) throw new Error('use integers or strings'); return String(v); }
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => {
    if (!/^[\x20-\x7e]*$/.test(k)) throw new Error('keys must be plain ASCII');
    return JSON.stringify(k) + ':' + canonical(v[k]);
  }).join(',') + '}';
  throw new Error('not JSON');
}
const revision = (value) => sha256(Buffer.from(canonical(value), 'utf8'));
function mint(namespace, kind, slug) {
  if (![namespace, kind].every((t) => /^[a-z][a-z0-9_-]*$/.test(t))) throw new Error('invalid namespace or kind');
  if (!slug.split('/').every((p) => /^[a-z0-9][a-z0-9_.-]*$/.test(p))) throw new Error('invalid slug ' + slug);
  const identity = sha256([SCHEME, namespace, kind, slug].join('|'));
  return { key: namespace + ':' + identity.slice(0, 20), identity };
}
const fileSha = (text) => sha256(Buffer.from(String(text).replace(/\r\n/g, '\n'), 'utf8'));
module.exports = { canonical, revision, mint, sha256, fileSha };
