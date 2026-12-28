import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const root = path.resolve(import.meta.dirname, '../..');
const env = loadEnv('development', root, ['API_', 'WEB_']);
// The API refuses a Host it does not know, so changeOrigin stays off and the
// API sees the address the browser used.
const api = {
  target: `http://127.0.0.1:${env.API_PORT ?? '3001'}`,
  changeOrigin: false,
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: Number(new URL(env.WEB_ORIGIN ?? 'http://127.0.0.1:5173').port),
    strictPort: true,
    // Vite serves any file of the repo by default, to any page on localhost.
    // That includes the database, the CV and the browser profile.
    cors: false,
    fs: {
      allow: ['apps/web', 'packages/shared', 'node_modules'].map((folder) =>
        path.join(root, folder),
      ),
    },
    // Another site must not lay this page under its own, to steal the click on
    // "Approve & submit".
    headers: { 'content-security-policy': "frame-ancestors 'none'" },
    proxy: { '/boot': api, '/health': api, '/api': api },
  },
});
