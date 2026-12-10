import { defineConfig } from 'vitest/config';

// GitHub Pages serves the site from https://<user>.github.io/FORE-MAN/ (the repository name)
// so every asset URL has to be prefixed with the repository name.
export default defineConfig({
  base: '/FORE-MAN/',
  build: {
    target: 'es2019',
    sourcemap: false,
  },
  server: {
    host: true,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/**/*.local.test.ts', 'node_modules/**'],
    environment: 'node',
    // Many tests run the physics and the caddie's search on whole houses: seconds each, and about
    // twice as long on a CI runner. A hung test still fails; a slow runner no longer does.
    testTimeout: 30_000,
  },
});
