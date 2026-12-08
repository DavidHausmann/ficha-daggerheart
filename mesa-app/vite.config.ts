import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// A mesa é servida em /mesa/ (mesma origem da ficha: um login só).
// `--mode producao` usa .env.producao (projeto Supabase `mesa`) e grava em ../mesa/, a pasta que o GitHub Pages serve.
// O build comum (projeto mesa-teste, .env.local) vai para dist/ e só é usado na cópia de teste da ficha.
export default defineConfig(({ mode }) => ({
  base: '/mesa/',
  plugins: [react()],
  build: { outDir: mode === 'producao' ? '../mesa' : 'dist', emptyOutDir: true, copyPublicDir: mode !== 'producao' },
}));
