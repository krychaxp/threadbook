# ThreadBook — Agent Guidelines

## Verification Workflow

After making code changes, run:

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm run test
```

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
