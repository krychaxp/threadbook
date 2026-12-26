import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const parsedWorkers = Number(process.env.PLAYWRIGHT_WORKERS);
const defaultWorkers =
  Number.isInteger(parsedWorkers) && parsedWorkers > 0 ? parsedWorkers : 2;
const skipBuild =
  process.env.PLAYWRIGHT_SKIP_BUILD === '1' &&
  existsSync('.next-visual/BUILD_ID');
const reuseExistingServer = process.env.PLAYWRIGHT_REUSE_SERVER === '1';

export default defineConfig({
  testDir: './e2e',
  snapshotPathTemplate:
    '{testDir}/{testFileDir}/__snapshots__/{projectName}/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: defaultWorkers,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixelRatio: 0.001,
    },
  },
  projects: [
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
        isMobile: false,
        hasTouch: false,
      },
    },
  ],
  webServer: {
    command: skipBuild
      ? `pnpm exec next start -H 127.0.0.1 -p ${PORT}`
      : `pnpm run copy:reader-assets && pnpm exec next build && pnpm exec next start -H 127.0.0.1 -p ${PORT}`,
    url: BASE_URL,
    reuseExistingServer,
    timeout: 180_000,
    env: {
      ...process.env,
      NEXT_DIST_DIR: '.next-visual',
      NODE_OPTIONS: '--max-http-header-size=65536',
      // Isolate visual tests from local Supabase, AI, Push and GTM configuration.
      NEXT_PUBLIC_SITE_URL: '',
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: '',
      AI_GATEWAY_API_KEY: '',
      SUPABASE_ACCESS_TOKEN: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      VAPID_PRIVATE_KEY: '',
      VAPID_SUBJECT: '',
      CRON_SECRET: '',
      NEXT_PUBLIC_GTM_ID: '',
      VERCEL: '',
      VERCEL_ENV: '',
      VERCEL_URL: '',
      VERCEL_PROJECT_PRODUCTION_URL: '',
    },
  },
});
