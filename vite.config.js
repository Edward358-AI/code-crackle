import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 8000,
    allowedHosts: ['.ts.net', '.local'],
  },
});
