// Picking files, sending, stopping and retrying.
const path = require('path');
const { readAll } = require('../../main/attach');

module.exports = ({ sender, picked, choose, review, none }) => ({

  async pickFiles() {
    return (await choose()).map((p) => {
      picked.add(p);
      return { path: p, name: path.basename(p) };
    });
  },
  async send({ chatId, text, paths = [] }) {
    if (paths.some((p) => !picked.has(p))) throw new Error('file was not picked');
    return sender.send({ chatId, text, files: await readAll(paths, review) });
  },
  async stop({ messageId }) { return none(await sender.stop(messageId)); },
  async retry({ chatId }) { return sender.retry(chatId); },
});
