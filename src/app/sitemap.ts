import type { MetadataRoute } from 'next';
import { getConfiguredSiteOrigin } from '@/lib/siteOrigin';

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getConfiguredSiteOrigin();
  return origin ? [{ url: `${origin}/` }] : [];
}
