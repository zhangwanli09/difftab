import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { preactJsx } from './vite.config.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  test: {
    projects: [
      {
        test: {
          name: 'server',
          root,
          include: ['test/unit/server/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        ...preactJsx,
        test: {
          name: 'web',
          root,
          include: ['test/unit/web/**/*.test.{ts,tsx}'],
          environment: 'happy-dom',
        },
      },
    ],
  },
});
