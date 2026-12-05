import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const target = 'public/audiobook-runtime/v1';

mkdirSync(target, { recursive: true });
copyFileSync(
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  'public/pdf.worker.min.mjs'
);
copyFileSync(
  require.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'),
  join(target, 'ort-wasm-simd-threaded.wasm')
);
