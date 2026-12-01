import type { MetadataRoute } from 'next';
import { getConfiguredSiteOrigin } from '@/lib/siteOrigin';

export default function robots(): MetadataRoute.Robots {
  const origin = getConfiguredSiteOrigin();
  return {
    rules: { userAgent: '*', allow: '/' },
    sitemap: origin ? `${origin}/sitemap.xml` : undefined,
  };
}
