// The theme.
const THEMES = ['system', 'light', 'dark'];

module.exports = ({ store, applyTheme }) => ({
  async getTheme() { return store.getSetting('theme') || 'system'; },
  async setTheme({ theme }) {
    if (!THEMES.includes(theme)) throw new Error('unknown theme ' + theme);
    store.setSetting('theme', theme);
    applyTheme(theme);
    return theme;
  },
});
