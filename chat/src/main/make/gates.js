// Plain-code checks on model output. No model is used here.

const MUTATIONS = [
  ['lt_le', /(?<![<=!>])<(?![<=])/g, '<='],
  ['le_lt', /<=/g, '<'],
  ['gt_ge', /(?<![-=>])>(?![>=])/g, '>='],
  ['ge_gt', />=/g, '>'],
  ['eq_ne', /==/g, '!='],
  ['ne_eq', /!=/g, '=='],
  ['plus1', /\+ 1\b/g, '+ 2'],
  ['minus1', /- 1\b/g, '- 2'],
  ['rev_true', /reverse=True/g, 'reverse=False'],
  ['rev_false', /reverse=False/g, 'reverse=True'],
  ['lower_drop', /\.lower\(\)/g, ''],
  ['sorted_list', /\bsorted\(/g, 'list('],
  ['slice_n', /\[:n\]/g, '[:n+1]'],
  ['true_false', /\bTrue\b/g, 'False'],
  ['false_true', /\bFalse\b/g, 'True'],
  ['and_or', /\band\b/g, 'or'],
  ['or_and', /\bor\b/g, 'and'],
];
const MUTATION_KINDS = MUTATIONS.map((m) => m[0]);
const MAX_MUTANTS = 30;

// One text change at a time, at most 30, in order of position. Comment lines are left alone.
function mutate(source) {
  const lines = source.split('\n');
  const starts = [];
  let at = 0;
  for (const line of lines) { starts.push(at); at += line.length + 1; }
  const found = [];
  lines.forEach((line, i) => {
    if (/^\s*#/.test(line)) return;
    for (const [kind, re, to] of MUTATIONS) {
      for (const m of line.matchAll(new RegExp(re.source, 'g'))) {
        const pos = starts[i] + m.index;
        found.push({ kind, at: pos, line: i + 1, text: source.slice(0, pos) + to + source.slice(pos + m[0].length) });
      }
    }
  });
  return found.sort((a, b) => a.at - b.at).slice(0, MAX_MUTANTS);
}

// Tests must fit the spec. ruleIds like ['R1','R2']. Returns null or a reason sent back to the model.
function checkTestsFit(text, ruleIds) {
  if (!/^\s*(from|import)\s+\w+/m.test(text) || !/^\s*from\s+\w+\s+import\s+\w+/m.test(text)) {
    return 'the tests must import the function with "from <module> import <function>"';
  }
  if (/\bskip(If|Unless)?\b|unittest\.skip|\bxfail\b/.test(text)) return 'a test uses skip';
  if (/unittest\.mock|\bfrom\s+unittest\s+import\s+mock|\bMagicMock\b|\bmock\b/i.test(text)) return 'the tests use a mock';
  if (/placeholder|simulated|TODO: implement/i.test(text)) return 'the tests contain the word placeholder or simulated';
  const defs = [...text.matchAll(/^( *)def (test_\w+)\(self[^)]*\):\n((?:\1 {4}.*\n|\s*\n)*)/gm)];
  if (!defs.length) return 'no test functions were found';
  for (const [, , name, body] of defs) {
    if (!/\bassert\w*\(|\bself\.fail\(|\bassert\b/.test(body) && !/assertRaises/.test(body)) return `test ${name} has no assert`;
    if (/assertTrue\(\s*True\s*\)|assert\s+True\b|assertEqual\(\s*(\d+)\s*,\s*\1\s*\)/.test(body)) return `test ${name} always passes`;
  }
  for (const id of ruleIds) {
    const n = id.replace(/^R/i, '');
    if (!defs.some((d) => new RegExp(`^test_r${n}_`, 'i').test(d[2]))) return `no test for rule ${id}: name one test_r${n}_<what>`;
  }
  return null;
}

// The born-red stub: the public function exists and returns None.
function stubSource(fn, params) {
  return `def ${fn}(${params.join(', ')}):\n    return None\n`;
}

// unittest -v output -> counts
function parseUnittest(out) {
  const ran = Number(/^Ran (\d+) tests?/m.exec(out)?.[1] ?? 0);
  const num = (k) => Number(new RegExp(`\\b${k}=(\\d+)`).exec(out)?.[1] ?? 0);
  const failed = num('failures'), errors = num('errors'), skipped = num('skipped');
  const ok = /^OK\b/m.test(out);
  return { ran, failed, errors, skipped, passed: ok ? ran - skipped : ran - failed - errors - skipped, ok };
}

// Born red: every test must fail against the stub, by assertion or by a type error on the empty result.
function judgeBornRed(r, out, ruleCount) {
  if (r.ran < ruleCount) return `fewer tests ran (${r.ran}) than the spec has rules (${ruleCount})`;
  if (/(ModuleNotFoundError|ImportError|SyntaxError|NameError|IndentationError)/.test(out)) return 'the tests do not import or run: fix the import or the syntax';
  if (r.passed > 0 || r.ok) return `${r.passed} test(s) pass against an empty implementation: each test must fail when the function returns nothing`;
  return null;
}

module.exports = { checkTestsFit, stubSource, parseUnittest, judgeBornRed, mutate, MUTATION_KINDS, MAX_MUTANTS };
