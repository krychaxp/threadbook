import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  agentRules: false,
  distDir: process.env.NEXT_DIST_DIR || '.next',
  logging: { serverFunctions: false },
  typescript: {
    tsconfigPath:
      process.env.NEXT_DIST_DIR === '.next-visual'
        ? 'tsconfig.visual.json'
        : 'tsconfig.json',
  },
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: '/piper-runtime/v1/piper_phonemize.:extension(wasm|data)',
        headers: [
          {
            key: 'Link',
            value:
              '</third-party/piper-runtime.txt>; rel="describedby", </third-party/GPL-3.0.txt>; rel="license"',
          },
        ],
      },
      {
        source: '/piper-runtime/v1/ort-wasm-simd-threaded.wasm',
        headers: [
          {
            key: 'Link',
            value: '</third-party/ONNX-Runtime-LICENSE.txt>; rel="license"',
          },
        ],
      },
      {
        source: '/pdf.worker.min.mjs',
        headers: [
          {
            key: 'Link',
            value: '</third-party/PDF.js-LICENSE.txt>; rel="license"',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
