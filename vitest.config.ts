import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const srcAlias = fileURLToPath(new URL('./src', import.meta.url));
const parsedMaxWorkers = Number(process.env.VITEST_MAX_WORKERS);
const maxWorkers =
  Number.isInteger(parsedMaxWorkers) && parsedMaxWorkers > 0
    ? parsedMaxWorkers
    : Math.min(8, Math.max(2, Math.floor(os.cpus().length / 2)));

const domOnlyTestFiles = [
  'src/tests/**/*.test.tsx',
  'src/tests/cloudSync.test.ts',
  'src/tests/epubAndSync.test.ts',
  'src/tests/guestStore.test.ts',
  'src/tests/legacyStorage.test.ts',
];

export default defineConfig({
  resolve: {
    alias: {
      '@': srcAlias,
    },
  },
  test: {
    maxWorkers,
    projects: [
      {
        resolve: { alias: { '@': srcAlias } },
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/tests/**/*.test.ts'],
          exclude: domOnlyTestFiles,
        },
      },
      {
        resolve: { alias: { '@': srcAlias } },
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: domOnlyTestFiles,
        },
      },
    ],
  },
});
