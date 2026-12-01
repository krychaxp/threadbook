import { env } from '@/utils/env';

export function getConfiguredSiteOrigin(): string | undefined {
  const siteUrl =
    process.env.NODE_ENV === 'test'
      ? process.env.NEXT_PUBLIC_SITE_URL
      : env.NEXT_PUBLIC_SITE_URL;
  if (siteUrl) return new URL(siteUrl).origin;

  const vercelHost =
    process.env.VERCEL_ENV === 'production'
      ? process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
      : process.env.VERCEL_URL;
  return vercelHost ? new URL(`https://${vercelHost}`).origin : undefined;
}
