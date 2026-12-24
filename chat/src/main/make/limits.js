// Every limit in one place. See the plan, section A.4.
const LIMITS = {
  windowShare: 0.85,
  charsPerToken: 3,
  maxOutput: { tests: 3000, code: 4000, plan: 1500, choice: 300 },
  perCallMs: 600000,
  stallMs: 60000,
  retries: 3,
  calls: 60,
  runMs: 90 * 60 * 1000,
  failureTextChars: 1500,
  testRunMs: 60000,
};
module.exports = { LIMITS };
