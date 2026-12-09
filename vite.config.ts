import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// GitHub Pages のサブパスでも動くよう相対パスで出力する
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // Three.js は 3D 用チャンクに分離済み（約570KB）。それ以上は分割しない
  build: { chunkSizeWarningLimit: 700 },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60000,
  },
});
