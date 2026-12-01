import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const phonemizer = dirname(
  require.resolve('@diffusionstudio/piper-wasm/build/piper_phonemize.js')
);
const target = 'public/piper-runtime/v1';

mkdirSync(target, { recursive: true });
copyFileSync(
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  'public/pdf.worker.min.mjs'
);
for (const file of ['piper_phonemize.wasm', 'piper_phonemize.data']) {
  copyFileSync(join(phonemizer, file), join(target, file));
}
copyFileSync(
  require.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'),
  join(target, 'ort-wasm-simd-threaded.wasm')
);
