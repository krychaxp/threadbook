# ThreadBook — Agent Guidelines

## Project Overview

ThreadBook is a Polish-language, **local-first PDF and EPUB reader** built with Next.js (App Router), React 19, TypeScript (strict), and Tailwind CSS v4.

### How It Works

- **Storage & Sync:** Guest libraries, source files, reading progress, bookmarks, notes, and streaks live locally in IndexedDB (`src/db/guestStore.ts`, `src/db/database.ts`). Optional Google sign-in via Supabase (`src/lib/supabase/`, `src/lib/cloudSync.ts`, `src/lib/progressSync.ts`) syncs library data and private files across devices.
- **Reading Modes:**
  - **PDF:** Original page layout rendered with `pdfjs-dist` (`src/components/OriginalPagesView.tsx`, `src/components/OriginalPageCard.tsx`) with client-side compression (`pdf-lib`).
  - **EPUB:** Split into short, feed-style posts (`src/lib/epubParser.ts`, `src/lib/postSplitter.ts`, `src/workers/textPipeline.worker.ts`) displayed in `src/components/FeedView.tsx`.
- **Offline Audiobook:** Runs fully in-browser using the Polish **Wilga** TTS model (`lion-ai/wilga`, CC BY-NC 4.0) via `onnxruntime-web` (1-thread WASM) and `wilga_pl.wasm` in `src/workers/wilga.worker.ts` (`src/lib/wilgaAssets.ts`, `src/components/LocalAudiobook.tsx`). Assets are cached in `Cache Storage` (`threadbook-wilga-v1`).
- **Optional Integrations:** Server-side AI page quizzes (`src/app/actions/quiz.ts` via Vercel AI Gateway with Supabase quotas) and Web Push reading reminders (`web-push`, `public/push-sw.js`, `supabase/cron_setup.sql`).
- **Build Assets:** `pnpm run copy:reader-assets` copies the PDF.js worker and ONNX Runtime WASM into `public/` before `dev` and `build`.

## Git Workflow

- **Never commit directly to `main`.** Always create a dedicated branch (`git switch -c <type>/<short-name>`) before committing and merge changes through a **Pull Request**.
- Keep local `main` clean so it always fast-forwards cleanly from `origin/main` after PRs are squash-merged.
- Write commit messages in English following Conventional Commits (e.g., `feat(audiobook): ...`, `fix(reader): ...`, `chore(deps): ...`).

## Verification Workflow

After making code changes, run:

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm run test
```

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
