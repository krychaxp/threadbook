import type { NextConfig } from 'next';
import { SECURITY_HEADERS } from './src/lib/securityHeaders';

const nextConfig: NextConfig = {
  agentRules: false,
  distDir: process.env.NEXT_DIST_DIR || '.next',
  logging: { serverFunctions: false },
  experimental: {
    serverActions: {
      bodySizeLimit: '2mb',
    },
  },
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
        source: '/(.*)',
        headers: SECURITY_HEADERS,
      },
      {
        source: '/api/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      {
        source: '/auth/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      {
        source: '/audiobook-runtime/v1/ort-wasm-simd-threaded.wasm',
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
