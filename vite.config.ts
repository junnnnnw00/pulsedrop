import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build` → dist/index.html: one self-contained file (double-click to run, works offline)
export default defineConfig(({ mode }) => ({
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    target: 'es2022',
    outDir: mode === 'profile' ? 'dist-profile' : 'dist',
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 100_000,
    rollupOptions: { input: mode === 'profile' ? 'profile.html' : 'index.html' },
  },
  assetsInclude: ['**/*.gz'],
}));
