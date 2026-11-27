import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { serveWorkbench } from './workbench.server.mjs';

export default defineConfig({
  base: './',
  plugins: [react(), { name: 'workbench-data', configureServer: serveWorkbench, configurePreviewServer: serveWorkbench }],
  server: { host: '127.0.0.1', port: 4173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
});
