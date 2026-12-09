import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The demo of the glscope chart. deploy-pages.yml builds it with VITE_BASE=/apps/glscope-demo, and
// the base defaults to '/' for `pnpm dev`.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Vite requires a trailing slash on the base.
  base: (process.env.VITE_BASE ?? '/').replace(/\/?$/, '/'),
  // Two pages: the demo, and the benchmark in benchmark.html.
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        benchmark: fileURLToPath(new URL('./benchmark.html', import.meta.url)),
      },
    },
  },
});
