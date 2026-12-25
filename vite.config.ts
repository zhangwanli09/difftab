import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type UserConfig } from 'vite';
import { readRegistry } from './src/server/cli/registry.ts';
import { BIND_HOST, cookieName } from './src/server/http/security.ts';

const webRoot = fileURLToPath(new URL('./src/web', import.meta.url));
const outDir = fileURLToPath(new URL('./dist/web', import.meta.url));

export const preactJsx = {
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: 'preact',
    },
  },
  resolve: {
    alias: {
      'react/jsx-runtime': 'preact/jsx-runtime',
      'react/jsx-dev-runtime': 'preact/jsx-dev-runtime',
    },
  },
} as const;

export default defineConfig(({ command }) => ({
  root: webRoot,
  base: './',
  plugins: [tailwindcss()],

  ...preactJsx,

  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        entryFileNames: 'app.js',
        chunkFileNames: '[name].js',
        assetFileNames: (info) =>
          info.names?.some((n) => n.endsWith('.css')) ? 'app.css' : '[name][extname]',
      },
    },
  },

  server: {
    port: 5173,
    strictPort: true,
    ...(command === 'serve' ? devProxy() : {}),
  },
}));

function devProxy(): UserConfig['server'] {
  const backend = readRegistry(process.cwd());
  if (!backend) {
    console.warn(
      '[difftab] 没找到运行中的后端(os.tmpdir() 下无注册表项),/api 代理未启用。\n' +
        '            先在另一个终端跑 `node bin/difftab.js --no-open`，再重启 dev server。',
    );
    return {};
  }

  const target = `http://${BIND_HOST}:${backend.port}`;
  return {
    proxy: {
      '/api': {
        target,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('Origin', target);
            proxyReq.setHeader('Cookie', `${cookieName(backend.port)}=${backend.token}`);
          });
        },
      },
    },
  };
}
