import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/server/main.ts'],
  outDir: 'dist/server',
  format: 'esm',
  platform: 'node',
  target: 'node22',
  minify: false,
  dts: false,
  sourcemap: false,
  clean: true,
  fixedExtension: false,
  hash: false,
});
