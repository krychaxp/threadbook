import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const target = 'public/audiobook-runtime/v1';

function copyIfChanged(src, dest) {
  const srcStat = statSync(src);
  try {
    const destStat = statSync(dest);
    if (destStat.size === srcStat.size && destStat.mtimeMs >= srcStat.mtimeMs) {
      return;
    }
  } catch {
    // Destination missing — copy below.
  }
  copyFileSync(src, dest);
}

mkdirSync(target, { recursive: true });
copyIfChanged(
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  'public/pdf.worker.min.mjs'
);
copyIfChanged(
  require.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'),
  join(target, 'ort-wasm-simd-threaded.wasm')
);
