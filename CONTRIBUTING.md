# Contributing

Use the Node.js and pnpm versions in [package.json](package.json). Run `pnpm install --frozen-lockfile` and `pnpm dev` to start the guest reader.

Before opening a pull request, run:

```sh
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm run test
```

For UI changes, install Chromium with `pnpm exec playwright install chromium` and run `pnpm run test:visual`. Inspect the desktop and mobile diff images in `test-results/` when a comparison fails. Update baselines with `pnpm run test:visual:update` only for intentional visual changes and follow it with a clean visual run.

### Database changes

Use an isolated Supabase project or a local Docker stack. To start a new local stack from the repository root, run `pnpm exec supabase init` once and then `pnpm exec supabase start`. The start command applies the migrations on a new stack. Run the scripts in `supabase/tests/` against that test database with `psql -v ON_ERROR_STOP=1`.

Each SQL test uses disposable fixtures inside a transaction. Keep production credentials and data out of tests, screenshots and pull requests.

Use a descriptive commit subject, for example `fix(reader): restore reading position after reload`. Explain what changed and how you checked it in your pull request.

### Public repository settings

Protect `main` with pull requests and the CI quality check. Enable private vulnerability reporting, secret scanning with push protection, and Dependabot alerts. Keep Vercel Git Fork Protection enabled when using Vercel and use test-only credentials for preview deployments.
