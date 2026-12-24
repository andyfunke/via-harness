const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const install = require('../../src/extensions/via.source.skill/install');

const greetDir = path.join(__dirname, '..', 'fixtures', 'skills', 'greet');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-skill-'));

function writeSkill(dir, name, body, extra = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${extra.description ?? 'A skill.'}\n---\n${body}\n`);
}

test('S1 greet adds, manifest has one station and reference choices', () => {
  const preview = install.inspect(greetDir);
  assert.equal(preview.name, 'greet');
  assert.equal(preview.manifest.stations.length, 1);
  const ref = preview.manifest.stations[0].ports.find((p) => p.name === 'reference');
  assert.deepEqual(ref.choices, ['references/formal.md']);
  const dataDir = tmp();
  const added = install.add(preview, dataDir);
  assert.ok(added.revision);
  const loaded = install.load({ name: 'greet', revision: added.revision }, dataDir);
  assert.ok(loaded.files['SKILL.md']);
  assert.ok(loaded.files['references/formal.md']);
});

test('S2 each refusal in 5.7', () => {
  const root = tmp();
  assert.throws(() => install.inspect(root), /no SKILL.md in that folder/);

  const badName = path.join(root, 'Bad_Name');
  writeSkill(badName, 'Bad_Name', 'Hi');
  assert.throws(() => install.inspect(badName), /lowercase letters, digits and single hyphens/);

  const mismatch = path.join(root, 'folder');
  writeSkill(mismatch, 'other', 'Hi');
  assert.throws(() => install.inspect(mismatch), /match the folder/);

  const long = path.join(root, 'a'.repeat(41));
  writeSkill(long, 'a'.repeat(41), 'Hi');
  assert.throws(() => install.inspect(long), /that name is not allowed/);

  const nodesc = path.join(root, 'nodesc');
  fs.mkdirSync(nodesc);
  fs.writeFileSync(path.join(nodesc, 'SKILL.md'), '---\nname: nodesc\n---\nHi\n');
  assert.throws(() => install.inspect(nodesc), /description is missing or over 1024/);

  const over = path.join(root, 'overdesc');
  writeSkill(over, 'overdesc', 'Hi', { description: 'x'.repeat(1025) });
  assert.throws(() => install.inspect(over), /description is missing or over 1024/);

  const linked = path.join(root, 'linked');
  writeSkill(linked, 'linked', 'Hi');
  fs.symlinkSync('/tmp', path.join(linked, 'out'));
  assert.throws(() => install.inspect(linked), /folder holds a link/);

  const many = path.join(root, 'many');
  writeSkill(many, 'many', 'Hi');
  for (let i = 0; i < 501; i++) fs.writeFileSync(path.join(many, 'f' + i + '.txt'), 'x');
  assert.throws(() => install.inspect(many), /over 500 files or 20 MB/);

  const big = path.join(root, 'bigmd');
  fs.mkdirSync(big);
  fs.writeFileSync(path.join(big, 'SKILL.md'), '---\nname: bigmd\ndescription: Big.\n---\n' + 'x'.repeat(64 * 1024));
  assert.throws(() => install.inspect(big), /SKILL.md is over 64 KB/);
});

test('S3 editing the added copy throws changed since you added it', () => {
  const preview = install.inspect(greetDir);
  const dataDir = tmp();
  const added = install.add(preview, dataDir);
  const copy = path.join(dataDir, 'skills', 'greet', added.revision, 'SKILL.md');
  fs.appendFileSync(copy, '\nchanged\n');
  assert.throws(() => install.verify({ name: 'greet', revision: added.revision }, dataDir), /changed since you added it/);
});
