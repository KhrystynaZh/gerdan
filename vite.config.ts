import { defineConfig } from 'vite';

// Відносний base: збірка працює і в корені домену, і на GitHub Pages (/gerdan/).
export default defineConfig({
  base: './',
  server: { port: 5173, host: '127.0.0.1' },
  preview: { port: 4173, host: '127.0.0.1' },
  build: { target: 'es2022', sourcemap: true },
});
