import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Several tests start Chromium or Node. More at once runs out of memory on
    // an 8 GB computer, and starts and stops then take over 10 seconds.
    maxWorkers: 3,
    hookTimeout: 30_000,
  },
});
