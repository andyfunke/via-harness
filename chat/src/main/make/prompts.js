// Fixed prompt text. The spec and files are put in; nothing is paraphrased.
const TESTS_SYSTEM = 'You write only the test file for the spec below. Reply with exactly one block: `=== FILE tests/test_<module>.py ===`, the file, `=== END ===`. Use unittest. Import with `from <module> import <function>`. Write at least one test per rule, named `test_r<N>_<what>`. Every test must assert something that fails for a wrong result. Use the spec\'s examples. No implementation, no skips, no mocks, no placeholders.';
const CODE_SYSTEM = 'You write only the implementation. Reply with exactly one block `=== FILE src/<module>.py ===`, the file, `=== END ===`. Standard library only. The tests below are frozen and must all pass.';

const fill = (s, m) => s.replace(/<module>/g, m.module).replace(/<function>/g, m.fn);

function testsPrompt(spec, meta, { refused = null, previousTests = null, survivors = null } = {}) {
  let user = 'SPEC:\n' + spec;
  if (previousTests) user += '\n\nYOUR PREVIOUS TEST FILE:\n' + previousTests;
  if (survivors) user += '\n\nSURVIVORS (small wrong changes to a correct implementation that your tests did not catch). Write a stronger test file that fails for each of them:\n' + survivors;
  if (refused) user += '\n\nREFUSED: ' + refused;
  return { system: fill(TESTS_SYSTEM, meta), user };
}

function codePrompt(spec, tests, meta, { refused = null, lastResult = null, previousCode = null } = {}, limit = 1500) {
  let user = 'SPEC:\n' + spec + '\n\nTESTS:\n' + tests;
  if (previousCode) user += '\n\nYOUR PREVIOUS CODE:\n' + previousCode;
  if (lastResult) user += '\n\nLAST RESULT:\n' + lastResult.slice(-limit);
  if (refused) user += '\n\nREFUSED: ' + refused;
  return { system: fill(CODE_SYSTEM, meta), user };
}

module.exports = { testsPrompt, codePrompt, TESTS_SYSTEM, CODE_SYSTEM };
