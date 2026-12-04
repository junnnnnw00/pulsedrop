import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build` → dist/index.html: one self-contained file (double-click to run, works offline)
// onnxruntime refers to its 15 MB WebAssembly file with `new URL('…wasm', import.meta.url)`, which the
// single-file build would inline (twice). We hand the binary over ourselves (see src/audio/nn.ts), so
// that reference is rewritten into something the bundler leaves alone.
const keepOrtWasmOut: Plugin = {
  name: 'keep-ort-wasm-out',
  enforce: 'pre',
  transform(code, id) {
    if (!id.includes('onnxruntime-web')) return null;
    return code.replaceAll('new URL("ort-wasm-simd-threaded.wasm",import.meta.url)', 'new URL("ort-wasm-simd-threaded.wasm","http://unused.invalid/")');
  },
};

export default defineConfig(({ mode }) => ({
  plugins: [keepOrtWasmOut, viteSingleFile({ removeViteModuleLoader: true })],
  worker: { plugins: () => [keepOrtWasmOut] },
  build: {
    target: 'es2022',
    outDir: mode === 'profile' ? 'dist-profile' : 'dist',
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 100_000,
    rollupOptions: { input: mode === 'profile' ? 'profile.html' : 'index.html' },
  },
  assetsInclude: ['**/*.gz'],
}));
