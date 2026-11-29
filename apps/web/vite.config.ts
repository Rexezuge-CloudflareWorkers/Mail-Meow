import { defineWebViteConfig } from '@rexezuge/tooling/vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * The SPA build. The plugin list, dev proxy and shell-embedding step come from
 * `@rexezuge/tooling`. `root` and `distIndex` are URL objects so the factory
 * resolves them against this file rather than the package's cwd.
 */
const config = defineWebViteConfig({
  plugins: [react(), tailwindcss()],
  proxy: {
    '/api': { target: 'http://localhost:8787', changeOrigin: true },
    '/user': { target: 'http://localhost:8787', changeOrigin: true },
  },
  spaShell: {
    path: 'apps/api/src/generated/spa-shell.ts',
    root: new URL('../../', import.meta.url),
    distIndex: new URL('dist/index.html', import.meta.url),
  },
});

/**
 * The worker rejects a `/user` mutation whose Origin is not its own, and the dev server's Origin
 * (localhost:5173) is not, so the dev proxy presents the worker's origin instead. Development only: a build
 * has no proxy.
 *
 * TODO(sdk): `defineWebViteConfig`'s `ProxyEntry` has no `headers`, so the entry is widened here after the
 * fact. Proposed fix: accept `headers` (or a `rewriteOrigin` flag) on `ProxyEntry` and pass it through.
 */
const devProxy = config.server?.proxy as Record<string, object> | undefined;
const server = {
  ...config.server,
  proxy: { ...devProxy, '/user': { ...devProxy?.['/user'], headers: { Origin: 'http://localhost:8787' } } },
};

export default {
  ...config,
  server,
  build: {
    ...config.build,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
  },
};
