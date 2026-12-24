import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Chrome refuses a module worker in a page without an origin, such as a game inside an arcade's sandbox.
  worker: {
    format: 'iife',
  },
  server: {
    port: 5196,
    strictPort: true,
  },
  build: {
    target: 'es2022',
  },
});
