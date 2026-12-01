import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { GoogleTagManager } from '@next/third-parties/google';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { ThreadBookProvider } from '@/components/ThreadBookProvider';
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister';
import { getConfiguredSiteOrigin } from '@/lib/siteOrigin';
import { env } from '@/utils/env';
import './globals.css';

const SITE_URL = getConfiguredSiteOrigin() ?? 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'ThreadBook — Czytnik ebooków PDF i EPUB w formie feedu',
  description:
    'ThreadBook — czytnik ebooków PDF i EPUB w formie feedu postów (styl Threads / X). Czytaj bez logowania z lokalnym zapisem postępu lub zaloguj się, aby korzystać z chmury.',
  applicationName: 'ThreadBook',
  robots: {
    index: true,
    follow: true,
  },
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: [
      { url: '/icons/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ThreadBook',
  },
  openGraph: {
    type: 'website',
    locale: 'pl_PL',
    siteName: 'ThreadBook',
    url: `${SITE_URL}/`,
    title: 'ThreadBook — Czytnik ebooków PDF i EPUB w formie feedu',
    description:
      'Zamień książki PDF i EPUB w lekki feed postów w stylu Threads i X. Czytaj lokalnie bez logowania lub na swoim koncie w chmurze.',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        type: 'image/png',
        alt: 'ThreadBook — czytnik książek PDF i EPUB w formie feedu postów',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ThreadBook — Czytnik ebooków PDF i EPUB w formie feedu',
    description:
      'Zamień książki PDF i EPUB w lekki feed postów w stylu Threads i X. Czytaj lokalnie bez logowania lub na swoim koncie w chmurze.',
    images: [
      {
        url: '/og-image.png',
        alt: 'ThreadBook — czytnik książek PDF i EPUB w formie feedu postów',
      },
    ],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#09090b',
};

const structuredData = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'ThreadBook',
  url: `${SITE_URL}/`,
  description:
    'Czytnik ebooków PDF i EPUB w formie feedu postów (styl Threads / X). Zapisuje książki i postęp lokalnie bez logowania lub na koncie w chmurze.',
  applicationCategory: 'UtilitiesApplication',
  operatingSystem: 'Any',
  inLanguage: 'pl',
  browserRequirements:
    'Requires JavaScript and IndexedDB; cloud sync requires an internet connection',
  image: `${SITE_URL}/og-image.png`,
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'PLN',
  },
};

const themeBootstrapScript = `(function(){try{var raw=localStorage.getItem('threadbook:resume-meta:v1');var parsed=raw?JSON.parse(raw):null;var theme=parsed&&parsed.settings&&parsed.settings.theme;var isDark=theme!=='light';document.documentElement.classList.toggle('dark',isDark);var meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute('content',isDark?'#09090b':'#fafafa');}catch(e){document.documentElement.classList.add('dark');}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  const gtmId = env.NEXT_PUBLIC_GTM_ID;
  const isVercel = process.env.VERCEL === '1';

  return (
    <html lang="pl" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body className="antialiased">
        <script
          // eslint-disable-next-line react/no-danger -- synchronous pre-paint theme restoration
          dangerouslySetInnerHTML={{ __html: themeBootstrapScript }}
        />
        <script
          type="application/ld+json"
          // eslint-disable-next-line react/no-danger -- static JSON-LD metadata
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        <ThreadBookProvider>{children}</ThreadBookProvider>
        <ServiceWorkerRegister />
        {gtmId ? <GoogleTagManager gtmId={gtmId} /> : null}
        {isVercel && <Analytics />}
        {isVercel && <SpeedInsights />}
      </body>
    </html>
  );
}
