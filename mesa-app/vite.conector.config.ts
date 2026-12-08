import { defineConfig } from 'vite';

// Conector: um script único (IIFE) que a ficha carrega em <script src="/mesa/conector.js">.
// Vai para a mesma pasta da mesa (dist/ ou ../mesa/ em produção), sem apagar o que o build da mesa gerou.
export default defineConfig(({ mode }) => ({
  build: {
    outDir: mode === 'producao' ? '../mesa' : 'dist',
    emptyOutDir: false,
    copyPublicDir: false,
    lib: { entry: 'src/conector/main.ts', formats: ['iife'], name: 'MesaConector', fileName: () => 'conector.js' },
  },
}));
