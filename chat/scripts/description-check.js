const fs = require('fs');

const describePath = process.argv[2];
const answerPath = process.argv[3];
if (!describePath || !answerPath) {
  console.error('usage: node scripts/description-check.js describe.json answer.txt');
  process.exit(1);
}

const doc = JSON.parse(fs.readFileSync(describePath, 'utf8'));
const answer = fs.readFileSync(answerPath, 'utf8');
const names = new Set((doc.endpoints || []).map((e) => e.name));
const mentioned = [...answer.matchAll(/\b[a-z]+\.[A-Za-z]+\b/g)].map((m) => m[0]);
const unknown = [...new Set(mentioned.filter((n) => n.includes('.') && !names.has(n) && /^[a-z]+\.[A-Za-z]+$/.test(n) && !['describe.json'].includes(n)))];
const used = [...new Set(mentioned.filter((n) => names.has(n)))];
const possibilities = (answer.match(/^\s*(?:[-*]|\d+[.)])\s+/gm) || []).length;

if (possibilities < 5) {
  console.error('fewer than five possibilities');
  process.exit(1);
}
if (used.length < 1) {
  console.error('no endpoint names from the file');
  process.exit(1);
}
if (unknown.length) {
  console.error('endpoint name that does not exist: ' + unknown.join(', '));
  process.exit(1);
}
console.log('ok');
