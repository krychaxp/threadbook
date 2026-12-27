# ThreadBook — Agent Guidelines

## Project Overview

ThreadBook is a Polish-language, **local-first PDF and EPUB reader** built with Next.js (App Router), React 19, TypeScript (strict), and Tailwind CSS v4.

### How It Works

- **Storage & Sync:** Guest libraries, source files, reading progress, bookmarks, notes, and streaks live locally in IndexedDB (`src/db/guestStore.ts`, `src/db/database.ts`). Optional Google sign-in via Supabase (`src/lib/supabase/`, `src/lib/cloudSync.ts`) syncs library data and private files across devices.
- **Reading Modes:**
  - **PDF:** Original page layout rendered with `pdfjs-dist` (`src/components/OriginalPagesView.tsx`, `src/components/OriginalPageCard.tsx`) with client-side compression (`pdf-lib`).
  - **EPUB:** Split into short, feed-style posts (`src/lib/epubParser.ts`, `src/lib/postSplitter.ts`, `src/workers/textPipeline.worker.ts`) displayed in `src/components/FeedView.tsx`.
- **Offline Audiobook:** Runs fully in-browser using the Polish **Wilga** TTS model (`lion-ai/wilga`, CC BY-NC 4.0) via `onnxruntime-web` (1-thread WASM) and `wilga_pl.wasm` in `src/workers/wilga.worker.ts` (`src/lib/wilgaAssets.ts`, `src/components/LocalAudiobook.tsx`). Assets are cached in `Cache Storage` (`threadbook-wilga-v1`).
- **Optional Integrations:** Active-recall evaluator (`evaluatePageRecall` in `src/app/actions/quiz.ts` with `src/components/PageQuizModal.tsx` and `src/lib/useVoiceRecorder.ts`) that grades a reader's written answer and/or voice recording against the current page only (using adjacent pages as context without penalizing omissions from them) via Vercel AI Gateway (with Supabase quotas; up to 3 text models and 2 audio models), plus Web Push reading reminders (`web-push`, `public/push-sw.js`, `supabase/cron_setup.sql`).
- **Service Workers:** `public/sw.js` is a retirement worker that clears old caches while preserving `threadbook-wilga-v1`; `public/push-sw.js` handles Web Push notifications only.
- **Auth Proxy & Config:** `src/proxy.ts` refreshes Supabase auth cookies only when an `sb-*-auth-token` cookie is present and skips `/api/cron/reading-reminders`. `next.config.ts` sets `agentRules: false`, `serverActions.bodySizeLimit: '2mb'`, `images.unoptimized: true`, `tsconfig.visual.json` isolation, CSP/security headers (`src/lib/securityHeaders.ts`), `X-Robots-Tag: noindex, nofollow` on `/api/*` and `/auth/*`, and `Link: rel="license"` headers for WASM/PDF worker assets.
- **Routes & Database:** Notable routes include `/profile`, `/auth/callback`, `/api/push/{preferences,subscriptions,test}`, and `/api/cron/reading-reminders`. Database layer has 9 migrations in `supabase/migrations/` and 4 SQL tests in `supabase/tests/`.
- **Build Assets:** `pnpm run copy:reader-assets` copies the PDF.js worker and ONNX Runtime WASM into `public/` before `dev` and `build`. `dev`/`start` and Playwright use `NODE_OPTIONS='--max-http-header-size=65536'`.
- **Runtime & Deployment:** Node `>= 26.15.0`, `pnpm@12.30.1`, `oxlint`, `oxfmt`, `knip`, `vercel.json` (`regions: ["fra1"]`).

## Git Workflow

- **Never commit directly to `main`.** Always create a dedicated branch (`git switch -c <type>/<short-name>`) before committing and merge changes through a **Pull Request**.
- Keep local `main` clean so it always fast-forwards cleanly from `origin/main` after PRs are squash-merged.
- Write commit messages in English following Conventional Commits (e.g., `feat(audiobook): ...`, `fix(reader): ...`, `chore(deps): ...`).

## Verification Workflow

After making code changes, run:

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm run test && pnpm run knip
```

Additional scripts: `pnpm run lint:fix`, `pnpm run format`, `pnpm run test:watch`, `pnpm run st` (generates `src/types/database.types.ts`; reads `.env`, not `.env.local`, and requires `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_ACCESS_TOKEN` in `.env` or exported in the environment), and `pnpm run test:visual:report`.
Test runner env flags: `PLAYWRIGHT_SKIP_BUILD=1`, `PLAYWRIGHT_REUSE_SERVER=1`, `PLAYWRIGHT_WORKERS`, `VITEST_MAX_WORKERS`.
Em-dash guardrail: `src/tests/noEmDash.test.ts` fails `pnpm run test` if user-visible strings under `src/` or `public/` contain em dashes.

### Testing and Regression Prevention

- Add or update tests for changes in observable behavior and refactors that put existing behavior at risk. For a reproducible bug, where practical, show the regression test failing before the fix and passing afterward.
- Use Vitest for logic and integration tests and Playwright for critical user flows. Prefer observable results and isolate external services from browser tests.
- Change test expectations or visual references only when the intended behavior changes or the test itself is wrong. Review the diff before accepting a new reference.
- Run checks relevant to the change, including the build when it affects compilation or startup. Verify startup or navigation changes in a running app. Report failed and skipped checks.

Run `pnpm exec playwright install chromium` once and use `pnpm test:e2e` to run the browser flows. They use the same isolated Next.js build and desktop and mobile Chromium projects as the visual suite.

## Visual Regression Tests

Any change touching UI, CSS, layout, themes, modals, navigation, or reader rendering (`src/components/`, `src/app/`, `src/app/globals.css`) **must** be verified with Playwright visual regression tests:

```sh
pnpm run test:visual
```

### Rules for Visual Snapshots

- Baselines live in `e2e/visual/__snapshots__/{mobile,desktop}/` and are committed to git.
- Tests build an isolated Next.js output in `.next-visual` with empty Supabase/AI/VAPID env vars so they never touch production services or `.env`.
- **Never run `pnpm run test:visual:update` blindly** to silence a failure. When a visual test fails, inspect the generated diff images in `test-results/` first to confirm whether the change is an unintended regression or an intentional UI update.
- Only run `pnpm run test:visual:update` when the visual change is intentional and directly requested, then verify with a clean `pnpm run test:visual`.
