// The end of a build: join the product, snapshot it, deliver the files. All plain code; it judges nothing.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildDir, srcFiles } = require('./files');

const all = (ctx) => Object.fromEntries(ctx.cards.map((c) => [c, srcFiles(buildDir(ctx, c))]));
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const rootJoin = { kind: 'code', run: (f, ctx) => {
  const v = all(ctx);
  const n = Object.values(v).flat().length;
  const out = { value: v, evidence: `${n} src files`, coverage: 'files' };
  if (!n) out.counterexample = 'no source files';
  return out;
} };

const reduce = { kind: 'code', run: (f, ctx) => {
  const files = ctx.cards.flatMap((c) => srcFiles(buildDir(ctx, c)).map((n) => ({ path: `${c}/${n}`, sha256: sha(path.join(buildDir(ctx, c), 'src', n)) })));
  return { value: { files }, evidence: `${files.length} files hashed` };
} };

const deliver = { kind: 'code', run: (f, ctx) => {
  const dest = path.join(ctx.work, 'deliver');
  const copied = [];
  for (const c of ctx.cards) {
    for (const n of srcFiles(buildDir(ctx, c))) {
      const to = path.join(dest, n);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(buildDir(ctx, c), 'src', n), to);
      copied.push(n);
    }
  }
  if (!copied.length) throw new Error('nothing to deliver: no source files');
  return { value: { delivered: dest, files: copied }, evidence: `${copied.length} files delivered`,
    recipient_effect: ctx.store('effect', { kind: 'effect', ticket: f.ticket, revision: f.revision, verdict: 'PASS', actor: 'recipient', files: copied, to: dest }), records: true };
} };

// Where a run is held, the engine ships what it accepted with the list of what is left. This copies whatever the
// build folder holds (tests and source) into <work>/partial and writes the frame it was given beside it. Nothing is made up.
const partial = { kind: 'code', run: (f, ctx) => {
  const dest = path.join(ctx.work, 'partial');
  const root = path.join(ctx.work, 'build');
  const copied = [];
  const walk = (dir, rel) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const from = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(from, r);
      else { const to = path.join(dest, r); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); copied.push(r); }
    }
  };
  walk(root, '');
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'residuals.json'), JSON.stringify({ frame: f, files: copied }, null, 2));
  return { value: { partial: dest, files: copied }, evidence: `${copied.length} files kept in the partial package; the run is held and resumable` };
} };

module.exports = { rootJoin, reduce, deliver, partial };
