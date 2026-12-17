// ESLint flat config (Expo SDK 58 docs: https://docs.expo.dev/guides/using-eslint/)
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  // backend/ is a separate Node server with its own runtime; don't lint it with the RN config.
  globalIgnores(['dist/*', 'backend/**']),
  expoConfig,
]);
