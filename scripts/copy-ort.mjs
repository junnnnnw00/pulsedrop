// onnxruntime's WebAssembly binary is fetched at run time (it is 15 MB, too big to inline).
// Copy it next to the models so the web build, GitHub Pages and the desktop app all find it.
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/ort', { recursive: true });
copyFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'public/ort/ort-wasm-simd-threaded.wasm');
