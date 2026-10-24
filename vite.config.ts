import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: { exclude: ['@mujoco/mujoco'] },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  server: { fs: { allow: ['.'] } },
});
