// Totals the per-call records of any number of runs: node scripts/telemetry-total.js <calls.jsonl>...
// A line that is not a record is counted in bad_lines, never skipped silently.
const fs = require('fs');
const { parseLines, totalRecords } = require('../src/main/make/telemetry');

function totalFiles(files) {
  let bad = 0;
  const runs = files.map((f) => { const p = parseLines(fs.readFileSync(f, 'utf8')); bad += p.bad; return p.records; });
  return { ...totalRecords(runs), runs: files.length, bad_lines: bad };
}

if (require.main === module) console.log(JSON.stringify(totalFiles(process.argv.slice(2)), null, 2));
module.exports = { totalFiles };
