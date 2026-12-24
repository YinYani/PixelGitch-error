import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/PixelGitch-error/',
  plugins: [react()],
  worker: { format: 'es' },
  // These load their own .wasm files and workers by relative address.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/core', '@jsquash/avif', 'onnxruntime-web'], include: ['utif2'] },
});
