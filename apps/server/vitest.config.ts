import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // files run one after the other: they start servers, spawn Python and some export/import data, and under
    // parallel load a slow Python call outlives the server's 5 s keep-alive, which then drops the socket
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
