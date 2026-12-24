const test = require('node:test');
const assert = require('node:assert/strict');
const { lower } = require('../../src/core/pipe/lower');

test('W1 a path list gives a choose with those files', () => {
  const files = {
    'SKILL.md': '---\nname: pick\ndescription: Pick one.\n---\n# Pick\n- `examples/a.md` - Alpha\n- `examples/b.md` - Beta\n',
    'examples/a.md': '# A\nAlpha body.\n',
    'examples/b.md': '# B\nBeta body.\n',
  };
  const got = lower(files);
  assert.equal(got.method, 'code');
  assert.ok(got.choose);
  assert.deepEqual(got.choose.choices.map((c) => c.file), ['examples/a.md', 'examples/b.md']);
});

test('W2 a bold-name list matching files gives a choose', () => {
  const files = {
    'SKILL.md': '---\nname: theme\ndescription: Theme.\n---\n# Themes\n- **Ocean Depths** - calm\n- **Sunset Boulevard** - warm\n',
    'themes/ocean-depths.md': '# Ocean Depths\nBlue.\n',
    'themes/sunset-boulevard.md': '# Sunset Boulevard\nOrange.\n',
  };
  const got = lower(files);
  assert.ok(got.choose);
  assert.deepEqual(got.choose.choices.map((c) => c.file), ['themes/ocean-depths.md', 'themes/sunset-boulevard.md']);
});

test('W3 chosen file with three-item Workflow and Format gives three steps and format on steps 2 and 3', () => {
  const files = {
    'SKILL.md': '---\nname: write\ndescription: Write.\n---\n# Choose\n- `refs/one.md` - One\n- `refs/two.md` - Two\n',
    'refs/one.md': '# One\n## Workflow\n1. Read the notes\n2. Draft the update\n3. Check the facts\n## Format\nUse short lines.\n',
    'refs/two.md': '# Two\nOther.\n',
  };
  const got = lower(files);
  const steps = got.steps('refs/one.md');
  assert.equal(steps.length, 3);
  assert.match(steps[1].instruction, /Draft/);
  assert.match(steps[1].instruction, /Use short lines/);
  assert.match(steps[2].instruction, /Use short lines/);
  assert.equal(steps[0].instruction.includes('Use short lines'), false);
});

test('W7 a SKILL.md section no step needs is in omitted', () => {
  const files = {
    'SKILL.md': '---\nname: write\ndescription: Write.\n---\n# Choose\n- `refs/one.md` - One\n- `refs/two.md` - Two\n## Background\nThis history is unused.\n',
    'refs/one.md': '# One\n## Workflow\n1. Read the notes\n2. Draft the update\n3. Check the facts\n',
    'refs/two.md': '# Two\nOther.\n',
  };
  const got = lower(files);
  assert.ok(got.omitted.some((o) => o.file === 'SKILL.md' && /Background/.test(o.what) && o.why === 'not needed by any step'));
});

test('W4 a Tools section and an ask the user item are absent and listed in omitted', () => {
  const files = {
    'SKILL.md': '---\nname: solo\ndescription: Solo.\n---\n# How to\n1. Read the notes\n2. Ask the user for a title\n3. Draft the text\n## Tools\nUse a search tool.\n',
  };
  const got = lower(files);
  const steps = got.steps(null);
  const joined = steps.map((s) => s.instruction).join('\n');
  assert.equal(/Tools/.test(joined), false);
  assert.equal(/Ask the user/.test(joined), false);
  assert.ok(got.omitted.some((o) => /Tools/.test(o.what)));
  assert.ok(got.omitted.some((o) => /Ask the user/.test(o.what) && o.why === 'needs a person'));
});

test('W5 two procedure sections give one node', () => {
  const files = {
    'SKILL.md': '---\nname: two\ndescription: Two.\n---\n# Workflow\n1. One\n2. Two\n# Steps\n1. Three\n2. Four\n',
  };
  const got = lower(files);
  assert.equal(got.steps(null).length, 1);
});

test('W6 no list and no procedure gives method none with its reason', () => {
  const files = {
    'SKILL.md': '---\nname: plain\ndescription: Plain.\n---\nJust do the work.\n',
  };
  const got = lower(files);
  assert.equal(got.method, 'none');
  assert.equal(got.reason, 'no single plain procedure');
});
