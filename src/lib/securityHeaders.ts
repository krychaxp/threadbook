const isVercelProduction = process.env.VERCEL === '1';
const isDevelopment = process.env.NODE_ENV === 'development';

function getConfiguredSupabaseOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export interface CspOptions {
  upgradeInsecureRequests?: boolean;
  allowLocalConnect?: boolean;
  allowUnsafeEval?: boolean;
  supabaseOrigin?: string | null;
}

export function buildContentSecurityPolicy(options?: CspOptions): string {
  const upgradeInsecureRequests =
    options?.upgradeInsecureRequests ?? isVercelProduction;
  const allowLocalConnect = options?.allowLocalConnect ?? !isVercelProduction;
  const allowUnsafeEval = options?.allowUnsafeEval ?? isDevelopment;
  const supabaseOrigin =
    options?.supabaseOrigin !== undefined
      ? options.supabaseOrigin
      : getConfiguredSupabaseOrigin();

  const connectSources = [
    "'self'",
    'blob:',
    'data:',
    'https://*.supabase.co',
    'wss://*.supabase.co',
    ...(supabaseOrigin && !supabaseOrigin.endsWith('.supabase.co')
      ? [supabaseOrigin]
      : []),
    'https://huggingface.co',
    'https://*.huggingface.co',
    'https://*.hf.co',
    'https://www.googletagmanager.com',
    'https://www.google-analytics.com',
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://vitals.vercel-insights.com',
    ...(allowLocalConnect ? ['http://127.0.0.1:*', 'http://localhost:*'] : []),
  ];

  const scriptSources = [
    "'self'",
    "'unsafe-inline'",
    // 'wasm-unsafe-eval' is required by the offline Wilga TTS / ONNX Runtime WebAssembly worker (never enables JS eval).
    "'wasm-unsafe-eval'",
    ...(allowUnsafeEval ? ["'unsafe-eval'"] : []),
    'https://www.googletagmanager.com',
    'https://va.vercel-scripts.com',
  ];

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.googleusercontent.com https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com",
    "font-src 'self' data: blob:",
    "media-src 'self' blob: data:",
    `connect-src ${connectSources.join(' ')}`,
    "frame-src 'none'",
    "worker-src 'self' blob:",
  ];

  if (upgradeInsecureRequests) {
    directives.push('upgrade-insecure-requests');
  }

  return directives.join('; ');
}

export const PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=(self)',
  'geolocation=()',
  'browsing-topics=()',
  'interest-cohort=()',
  'payment=()',
  'usb=()',
  'magnetometer=()',
  'gyroscope=()',
  'accelerometer=()',
].join(', ');

export const SECURITY_HEADERS = [
  {
    key: 'Content-Security-Policy',
    value: buildContentSecurityPolicy(),
  },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'Permissions-Policy',
    value: PERMISSIONS_POLICY,
  },
];
