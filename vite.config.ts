import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { offlineServiceWorker } from './scripts/vite-plugin-sw.ts';

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineServiceWorker()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
  optimizeDeps: {
    exclude: ['cubing'],
  },
  server: { port: 5173, host: true },
  preview: { port: 4173, host: true },
});
