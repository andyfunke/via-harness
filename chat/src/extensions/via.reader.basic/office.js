const { Worker } = require('node:worker_threads');

function parse(data, name) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(require.resolve('./documents'), {
      workerData: { data, name }, resourceLimits: { maxOldGenerationSizeMb: 160 }
    });
    const timer = setTimeout(() => {
      reject(Error(name + ' took too long to read'));
      worker.terminate();
    }, 20000);
    worker.once('message', result => {
      clearTimeout(timer);
      worker.terminate();
      if (result.error) reject(Error(result.error));
      else resolve(result);
    });
    worker.once('error', reject);
    worker.once('exit', () => { clearTimeout(timer); reject(Error('Document reader stopped')); });
  });
}

module.exports = {
  extensions: ['.docx','.xls','.zip','.7z'], kind: 'text', maxMB: 10,
  mime: ext => ({ '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel', '.zip': 'application/zip', '.7z': 'application/x-7z-compressed' })[ext],
  async read(buffer,name,review) {
    const { text, parts, skipped } = await parse(buffer,name);
    if (!parts) return text;
    if (!review) throw Error('Archive review required');
    const selected = await review(name, parts.map(p => p.file), skipped);
    const chosen = parts.filter(p => selected.includes(p.file));
    if (!chosen.length) throw Error('Archive attachment cancelled');
    return chosen.map(p => 'Archive member ' + JSON.stringify(p.file) + '\n' + p.value).join('\n\n');
  }
};
