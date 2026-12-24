// Encrypts API keys with Electron's safeStorage (DPAPI on Windows, Keychain on Mac).
// There is no plain-text fallback: if the computer cannot encrypt, saving fails.
const UNAVAILABLE = 'This computer cannot encrypt keys, so the key was not saved';

function makeKeys(safeStorage) {
  async function available() {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error(UNAVAILABLE);
  }
  return {
    async seal(text) {
      await available();
      return safeStorage.encryptStringAsync(text);
    },
    async open(buffer) {
      await available();
      const out = await safeStorage.decryptStringAsync(buffer);
      return out.result;
    },
  };
}

module.exports = { makeKeys };
